import os
from typing import Any

import boto3
from boto3.dynamodb.conditions import Key
from botocore.exceptions import ClientError


class ShelterUnverifiedError(Exception):
    """Raised when a shelter does not exist or its warden heartbeat is stale."""


class BedConflictError(Exception):
    """Raised when one or more target beds are no longer AVAILABLE."""


def _table_name() -> str:
    return os.environ.get("TABLE_NAME", "RaatBaseraTable")


def _get_table():
    return boto3.resource("dynamodb").Table(_table_name())


def _get_client():
    return boto3.client("dynamodb")


def list_shelter_metadata() -> list[dict[str, Any]]:
    """Query GSI1 for all shelter METADATA items (no table Scan)."""
    table = _get_table()
    items: list[dict[str, Any]] = []
    kwargs: dict[str, Any] = {
        "IndexName": "GSI1",
        "KeyConditionExpression": Key("GSI1PK").eq("STATUS#SHELTER"),
    }
    while True:
        resp = table.query(**kwargs)
        items.extend(resp.get("Items", []))
        last_key = resp.get("LastEvaluatedKey")
        if not last_key:
            break
        kwargs["ExclusiveStartKey"] = last_key
    return items


def get_shelter_partition(shelter_id: str) -> dict[str, Any]:
    """Fetch METADATA, BED#, and HOLD# items for one shelter in a single Query."""
    table = _get_table()
    pk = f"SHELTER#{shelter_id}"
    items: list[dict[str, Any]] = []
    kwargs: dict[str, Any] = {
        "KeyConditionExpression": Key("PK").eq(pk),
    }
    while True:
        resp = table.query(**kwargs)
        items.extend(resp.get("Items", []))
        last_key = resp.get("LastEvaluatedKey")
        if not last_key:
            break
        kwargs["ExclusiveStartKey"] = last_key

    metadata = None
    beds: list[dict[str, Any]] = []
    holds: list[dict[str, Any]] = []

    for item in items:
        sk = item.get("SK", "")
        if sk == "METADATA":
            metadata = item
        elif sk.startswith("BED#"):
            beds.append(item)
        elif sk.startswith("HOLD#"):
            holds.append(item)

    return {"metadata": metadata, "beds": beds, "holds": holds}


def get_shelter_beds_summary(shelter_id: str) -> list[dict[str, Any]]:
    """Query projected BED# rows for dynamic bed counts without reading HOLD# or METADATA."""
    table = _get_table()
    pk = f"SHELTER#{shelter_id}"
    items: list[dict[str, Any]] = []
    kwargs: dict[str, Any] = {
        "KeyConditionExpression": Key("PK").eq(pk) & Key("SK").begins_with("BED#"),
        "ProjectionExpression": "#s, #z, label",
        "ExpressionAttributeNames": {"#s": "status", "#z": "zone"},
    }
    while True:
        resp = table.query(**kwargs)
        items.extend(resp.get("Items", []))
        last_key = resp.get("LastEvaluatedKey")
        if not last_key:
            break
        kwargs["ExclusiveStartKey"] = last_key
    return items


def atomic_create_hold(
    shelter_id: str,
    bed_ids: list[str],
    hold_id: str,
    volunteer_id: str,
    pickup_code: str,
    now_epoch: int,
    expires_at: int,
    heartbeat_cutoff: int,
) -> None:
    """Atomically verify shelter freshness, lock 1-3 beds as HELD, and write HOLD# record."""
    table_name = _table_name()
    client = _get_client()

    transact_items: list[dict[str, Any]] = [
        {
            "ConditionCheck": {
                "TableName": table_name,
                "Key": {
                    "PK": {"S": f"SHELTER#{shelter_id}"},
                    "SK": {"S": "METADATA"},
                },
                "ConditionExpression": "attribute_exists(PK) AND last_verified_at >= :cutoff",
                "ExpressionAttributeValues": {
                    ":cutoff": {"N": str(int(heartbeat_cutoff))},
                },
            }
        }
    ]

    for bed_label in bed_ids:
        transact_items.append(
            {
                "Update": {
                    "TableName": table_name,
                    "Key": {
                        "PK": {"S": f"SHELTER#{shelter_id}"},
                        "SK": {"S": f"BED#{bed_label}"},
                    },
                    "UpdateExpression": "SET #s = :held, hold_id = :hid, hold_expires_at = :exp",
                    "ConditionExpression": "#s = :avail",
                    "ExpressionAttributeNames": {"#s": "status"},
                    "ExpressionAttributeValues": {
                        ":held": {"S": "HELD"},
                        ":hid": {"S": hold_id},
                        ":exp": {"N": str(int(expires_at))},
                        ":avail": {"S": "AVAILABLE"},
                    },
                }
            }
        )

    transact_items.append(
        {
            "Put": {
                "TableName": table_name,
                "Item": {
                    "PK": {"S": f"SHELTER#{shelter_id}"},
                    "SK": {"S": f"HOLD#{hold_id}"},
                    "hold_id": {"S": hold_id},
                    "shelter_id": {"S": shelter_id},
                    "bed_ids": {"L": [{"S": str(b)} for b in bed_ids]},
                    "volunteer_id": {"S": volunteer_id},
                    "pickup_code": {"S": pickup_code},
                    "status": {"S": "ACTIVE"},
                    "created_at": {"N": str(int(now_epoch))},
                    "expires_at": {"N": str(int(expires_at))},
                    "execution_arn": {"S": ""},
                    "ttl": {"N": str(int(now_epoch) + 86400)},
                },
                "ConditionExpression": "attribute_not_exists(PK)",
            }
        }
    )

    try:
        client.transact_write_items(TransactItems=transact_items)
    except ClientError as exc:
        if exc.response.get("Error", {}).get("Code") != "TransactionCanceledException":
            raise

        reasons = exc.response.get("CancellationReasons", [])
        if reasons and reasons[0].get("Code") == "ConditionalCheckFailed":
            raise ShelterUnverifiedError(
                f"Shelter {shelter_id} is missing or its heartbeat is older than cutoff {heartbeat_cutoff}"
            ) from exc

        for idx in range(1, 1 + len(bed_ids)):
            if idx < len(reasons) and reasons[idx].get("Code") == "ConditionalCheckFailed":
                raise BedConflictError(
                    f"One or more beds in {bed_ids} at {shelter_id} are unavailable"
                ) from exc

        raise
