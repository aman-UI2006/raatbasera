import os
import random
import time
from typing import Any

import boto3
from boto3.dynamodb.conditions import Attr, Key
from botocore.exceptions import ClientError


class ShelterUnverifiedError(Exception):
    """Raised when a shelter does not exist or its warden heartbeat is stale."""


class BedConflictError(Exception):
    """Raised when one or more target beds are no longer AVAILABLE."""


class ShelterNotFoundError(Exception):
    """Raised when a shelter METADATA row does not exist."""


class HoldStateConflictError(Exception):
    """Raised when a hold or its beds are no longer in the expected HELD/ACTIVE state."""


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
    volunteer_label: str = "",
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
                    "volunteer_label": {"S": str(volunteer_label or volunteer_id)[:48]},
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

    max_attempts = 4
    for attempt in range(1, max_attempts + 1):
        try:
            client.transact_write_items(TransactItems=transact_items)
            return
        except ClientError as exc:
            error_code = exc.response.get("Error", {}).get("Code")
            if error_code == "TransactionConflictException":
                if attempt < max_attempts:
                    time.sleep(random.uniform(0.02, 0.06) * attempt)
                    continue
                raise BedConflictError(
                    f"Concurrent transaction conflict locking {bed_ids} at {shelter_id}"
                ) from exc

            if error_code != "TransactionCanceledException":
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

            has_tx_conflict = any(r.get("Code") == "TransactionConflict" for r in reasons)
            if has_tx_conflict:
                if attempt < max_attempts:
                    time.sleep(random.uniform(0.02, 0.06) * attempt)
                    continue
                raise BedConflictError(
                    f"Concurrent transaction conflict locking {bed_ids} at {shelter_id}"
                ) from exc

            raise


def update_hold_execution_arn(shelter_id: str, hold_id: str, execution_arn: str) -> None:
    """Persist the Step Functions execution ARN onto an existing HOLD# record."""
    table = _get_table()
    table.update_item(
        Key={"PK": f"SHELTER#{shelter_id}", "SK": f"HOLD#{hold_id}"},
        UpdateExpression="SET execution_arn = :arn",
        ExpressionAttributeValues={":arn": str(execution_arn)},
    )


def get_hold(shelter_id: str, hold_id: str) -> dict[str, Any] | None:
    """Fetch a single HOLD# record by shelter_id and hold_id."""
    table = _get_table()
    resp = table.get_item(Key={"PK": f"SHELTER#{shelter_id}", "SK": f"HOLD#{hold_id}"})
    return resp.get("Item")


def list_active_holds(shelter_id: str) -> list[dict[str, Any]]:
    """Query all ACTIVE HOLD# items for a shelter, sorted ascending by expires_at."""
    table = _get_table()
    pk = f"SHELTER#{shelter_id}"
    items: list[dict[str, Any]] = []
    kwargs: dict[str, Any] = {
        "KeyConditionExpression": Key("PK").eq(pk) & Key("SK").begins_with("HOLD#"),
        "FilterExpression": Attr("status").eq("ACTIVE"),
    }
    while True:
        resp = table.query(**kwargs)
        items.extend(resp.get("Items", []))
        last_key = resp.get("LastEvaluatedKey")
        if not last_key:
            break
        kwargs["ExclusiveStartKey"] = last_key

    items.sort(key=lambda h: int(h.get("expires_at", 0)))
    return items


def update_shelter_heartbeat(shelter_id: str, now_epoch: int) -> None:
    """Update METADATA last_verified_at only if the shelter exists."""
    table = _get_table()
    try:
        table.update_item(
            Key={"PK": f"SHELTER#{shelter_id}", "SK": "METADATA"},
            UpdateExpression="SET last_verified_at = :now",
            ConditionExpression="attribute_exists(PK)",
            ExpressionAttributeValues={":now": int(now_epoch)},
        )
    except ClientError as exc:
        if exc.response.get("Error", {}).get("Code") == "ConditionalCheckFailedException":
            raise ShelterNotFoundError(f"Shelter {shelter_id} not found") from exc
        raise


def _build_hold_transition_tx(
    shelter_id: str,
    hold_id: str,
    bed_ids: list[str],
    now_epoch: int,
    target_hold_status: str,
    timestamp_attr: str,
    target_bed_status: str,
    clear_hold_id: bool,
) -> list[dict[str, Any]]:
    """Build atomic TransactWriteItems payload for HOLD# + BED# state transitions."""
    table_name = _table_name()
    bed_update_expr = (
        "SET #s = :bed_status REMOVE hold_id, hold_expires_at"
        if clear_hold_id
        else "SET #s = :bed_status REMOVE hold_expires_at"
    )
    tx_items: list[dict[str, Any]] = [
        {
            "Update": {
                "TableName": table_name,
                "Key": {
                    "PK": {"S": f"SHELTER#{shelter_id}"},
                    "SK": {"S": f"HOLD#{hold_id}"},
                },
                "UpdateExpression": f"SET #s = :target_status, {timestamp_attr} = :now",
                "ConditionExpression": "#s = :active",
                "ExpressionAttributeNames": {"#s": "status"},
                "ExpressionAttributeValues": {
                    ":target_status": {"S": target_hold_status},
                    ":now": {"N": str(int(now_epoch))},
                    ":active": {"S": "ACTIVE"},
                },
            }
        }
    ]

    for bed_label in bed_ids:
        tx_items.append(
            {
                "Update": {
                    "TableName": table_name,
                    "Key": {
                        "PK": {"S": f"SHELTER#{shelter_id}"},
                        "SK": {"S": f"BED#{bed_label}"},
                    },
                    "UpdateExpression": bed_update_expr,
                    "ConditionExpression": "#s = :held AND hold_id = :hid",
                    "ExpressionAttributeNames": {"#s": "status"},
                    "ExpressionAttributeValues": {
                        ":bed_status": {"S": target_bed_status},
                        ":held": {"S": "HELD"},
                        ":hid": {"S": hold_id},
                    },
                }
            }
        )
    return tx_items


def atomic_checkin_hold(
    shelter_id: str,
    hold_id: str,
    bed_ids: list[str],
    now_epoch: int,
) -> None:
    """Atomically transition HOLD# to CHECKED_IN and all its BED# rows to OCCUPIED."""
    tx_items = _build_hold_transition_tx(
        shelter_id=shelter_id,
        hold_id=hold_id,
        bed_ids=bed_ids,
        now_epoch=now_epoch,
        target_hold_status="CHECKED_IN",
        timestamp_attr="checked_in_at",
        target_bed_status="OCCUPIED",
        clear_hold_id=True,
    )
    try:
        _get_client().transact_write_items(TransactItems=tx_items)
    except ClientError as exc:
        if exc.response.get("Error", {}).get("Code") == "TransactionCanceledException":
            raise HoldStateConflictError(
                f"Hold {hold_id} at {shelter_id} could not be checked in atomically"
            ) from exc
        raise


def atomic_expire_hold(
    shelter_id: str,
    hold_id: str,
    bed_ids: list[str],
    now_epoch: int,
) -> bool:
    """Atomically expire an ACTIVE hold and restore its HELD beds to AVAILABLE."""
    tx_items = _build_hold_transition_tx(
        shelter_id=shelter_id,
        hold_id=hold_id,
        bed_ids=bed_ids,
        now_epoch=now_epoch,
        target_hold_status="EXPIRED",
        timestamp_attr="expired_at",
        target_bed_status="AVAILABLE",
        clear_hold_id=True,
    )
    try:
        _get_client().transact_write_items(TransactItems=tx_items)
        return True
    except ClientError as exc:
        if exc.response.get("Error", {}).get("Code") == "TransactionCanceledException":
            return False
        raise
