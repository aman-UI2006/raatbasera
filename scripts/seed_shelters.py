"""Idempotent DynamoDB seeder for RaatBasera v1 (6 Delhi-NCR shelters x 12 beds)."""

import os
import time
from decimal import Decimal

import boto3
from boto3.dynamodb.conditions import Key

REGION = os.environ.get("AWS_REGION", "ap-southeast-2")
TABLE_NAME = os.environ.get("TABLE_NAME", "RaatBaseraTable")

BED_TEMPLATES = (
    [("S-01", "Senior"), ("S-02", "Senior"), ("S-03", "Senior"), ("S-04", "Senior")]
    + [("F-01", "Family"), ("F-02", "Family"), ("F-03", "Family"), ("F-04", "Family")]
    + [("G-01", "General"), ("G-02", "General"), ("G-03", "General"), ("G-04", "General")]
)

SHELTERS = [
    {
        "shelter_id": "SH-01",
        "name": "Kashmiri Gate Rain Basera #14",
        "lat": Decimal("28.6675"),
        "lng": Decimal("77.2282"),
        "warden_id": "warden-sh01",
        "age_sec": 600,  # 10m ago (VERIFIED)
        "occupied_beds": {"S-02", "S-03", "F-01", "G-01", "G-02"},  # F-02 & S-01 guaranteed AVAILABLE
    },
    {
        "shelter_id": "SH-02",
        "name": "ISBT Sarai Kale Khan #08",
        "lat": Decimal("28.5892"),
        "lng": Decimal("77.2565"),
        "warden_id": "warden-sh02",
        "age_sec": 1080,  # 18m ago (VERIFIED)
        "occupied_beds": {"S-01", "F-01", "G-01", "G-02"},
    },
    {
        "shelter_id": "SH-03",
        "name": "Anand Vihar Terminal Shelter #05",
        "lat": Decimal("28.6469"),
        "lng": Decimal("77.3160"),
        "warden_id": "warden-sh03",
        "age_sec": 1500,  # 25m ago (VERIFIED)
        "occupied_beds": {"S-01", "F-01", "G-01"},
    },
    {
        "shelter_id": "SH-04",
        "name": "Old Delhi Tent #04",
        "lat": Decimal("28.6619"),
        "lng": Decimal("77.2274"),
        "warden_id": "warden-sh04",
        "age_sec": 12000,  # 3h 20m ago (UNVERIFIED)
        "occupied_beds": {"S-01", "S-02", "F-01", "F-02", "G-01", "G-02"},
    },
    {
        "shelter_id": "SH-05",
        "name": "Nizamuddin Night Shelter #09",
        "lat": Decimal("28.5912"),
        "lng": Decimal("77.2435"),
        "warden_id": "warden-sh05",
        "age_sec": 15000,  # 4h 10m ago (UNVERIFIED)
        "occupied_beds": {"S-01", "S-02", "S-03", "F-01", "F-02", "G-01", "G-02"},
    },
    {
        "shelter_id": "SH-06",
        "name": "Safdarjung Shelter #11",
        "lat": Decimal("28.5677"),
        "lng": Decimal("77.2090"),
        "warden_id": "warden-sh06",
        "age_sec": 2400,  # 40m ago (VERIFIED, FULL)
        "occupied_beds": {label for label, _ in BED_TEMPLATES},
    },
]


def clear_shelter_partition(table, shelter_id: str) -> int:
    """Delete all METADATA, BED#, and HOLD# items for a shelter partition."""
    pk = f"SHELTER#{shelter_id}"
    deleted = 0
    kwargs = {
        "KeyConditionExpression": Key("PK").eq(pk),
        "ProjectionExpression": "PK, SK",
    }
    to_delete = []
    while True:
        resp = table.query(**kwargs)
        to_delete.extend(resp.get("Items", []))
        last_key = resp.get("LastEvaluatedKey")
        if not last_key:
            break
        kwargs["ExclusiveStartKey"] = last_key

    if to_delete:
        with table.batch_writer() as batch:
            for item in to_delete:
                batch.delete_item(Key={"PK": item["PK"], "SK": item["SK"]})
                deleted += 1
    return deleted


def seed() -> None:
    """Clear SH-01..SH-06 partitions and write 6 shelters x 12 beds (72 beds total)."""
    dynamodb = boto3.resource("dynamodb", region_name=REGION)
    table = dynamodb.Table(TABLE_NAME)
    now = int(time.time())
    total_beds = 0

    for shelter in SHELTERS:
        sid = shelter["shelter_id"]
        cleared = clear_shelter_partition(table, sid)
        last_verified_at = now - shelter["age_sec"]

        with table.batch_writer() as batch:
            batch.put_item(
                Item={
                    "PK": f"SHELTER#{sid}",
                    "SK": "METADATA",
                    "GSI1PK": "STATUS#SHELTER",
                    "GSI1SK": f"SHELTER#{sid}",
                    "shelter_id": sid,
                    "name": shelter["name"],
                    "lat": shelter["lat"],
                    "lng": shelter["lng"],
                    "warden_id": shelter["warden_id"],
                    "last_verified_at": last_verified_at,
                }
            )

            available_count = 0
            for label, zone in BED_TEMPLATES:
                status = "OCCUPIED" if label in shelter["occupied_beds"] else "AVAILABLE"
                if status == "AVAILABLE":
                    available_count += 1
                batch.put_item(
                    Item={
                        "PK": f"SHELTER#{sid}",
                        "SK": f"BED#{label}",
                        "label": label,
                        "zone": zone,
                        "status": status,
                    }
                )
                total_beds += 1

        freshness = "UNVERIFIED" if shelter["age_sec"] > 7200 else "VERIFIED"
        print(
            f"[SEEDED] {sid} ({shelter['name']}) | {freshness} | "
            f"{available_count}/12 AVAILABLE | cleared={cleared}"
        )

    print(f"Done: {len(SHELTERS)} shelters, {total_beds} beds seeded into {TABLE_NAME} ({REGION}).")


if __name__ == "__main__":
    seed()
