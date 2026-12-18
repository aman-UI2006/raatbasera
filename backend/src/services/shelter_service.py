import json
import math
import os
import secrets
import time
import uuid
from typing import Any

import boto3

from repositories import shelter_repo
from repositories.shelter_repo import (
    BedConflictError,
    HoldStateConflictError,
    ShelterNotFoundError,
    ShelterUnverifiedError,
)

EARTH_RADIUS_KM = 6371.0
ZONE_ORDER = {"Senior": 0, "Family": 1, "General": 2}
PREFIX_TO_ZONE = {"S": "Senior", "F": "Family", "G": "General"}


def _heartbeat_max_sec() -> int:
    return int(os.environ.get("HEARTBEAT_MAX_SEC", "7200"))


def _max_beds_per_hold() -> int:
    return int(os.environ.get("MAX_BEDS_PER_HOLD", "3"))


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Calculate great-circle distance in km rounded to 2 decimal places."""
    lat1_r, lng1_r = math.radians(lat1), math.radians(lng1)
    lat2_r, lng2_r = math.radians(lat2), math.radians(lng2)
    dlat = lat2_r - lat1_r
    dlng = lng2_r - lng1_r
    a = math.sin(dlat / 2) ** 2 + math.cos(lat1_r) * math.cos(lat2_r) * math.sin(dlng / 2) ** 2
    c = 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))
    return round(EARTH_RADIUS_KM * c, 2)


def _shelter_id_from_meta(meta: dict[str, Any]) -> str:
    if meta.get("shelter_id"):
        return str(meta["shelter_id"])
    return str(meta["PK"]).split("#", 1)[1]


def _compute_bed_counts(beds: list[dict[str, Any]]) -> dict[str, Any]:
    available = 0
    held = 0
    occupied = 0
    available_by_zone = {"Senior": 0, "Family": 0, "General": 0}

    for bed in beds:
        status = bed.get("status")
        zone = bed.get("zone", "General")
        if status == "AVAILABLE":
            available += 1
            available_by_zone[zone] = available_by_zone.get(zone, 0) + 1
        elif status == "HELD":
            held += 1
        elif status == "OCCUPIED":
            occupied += 1

    return {
        "total_beds": len(beds),
        "available_beds": available,
        "held_beds": held,
        "occupied_beds": occupied,
        "available_by_zone": available_by_zone,
    }


def _compute_status(
    last_verified_at: int,
    available_beds: int,
    now_epoch: int,
    heartbeat_max_sec: int,
) -> tuple[str, str]:
    is_verified = (now_epoch - last_verified_at) <= heartbeat_max_sec
    verified_status = "VERIFIED" if is_verified else "UNVERIFIED"
    if not is_verified:
        display_status = "UNVERIFIED"
    elif available_beds == 0:
        display_status = "FULL"
    else:
        display_status = "VERIFIED"
    return verified_status, display_status


def _bed_sort_key(bed: dict[str, Any]) -> tuple[int, str]:
    return (ZONE_ORDER.get(str(bed.get("zone", "")), 99), str(bed.get("label", "")))


def list_shelters(lat: float | None = None, lng: float | None = None) -> list[dict[str, Any]]:
    """List all shelters with dynamic bed counts, freshness status, and optional Haversine distance."""
    now_epoch = int(time.time())
    heartbeat_max = _heartbeat_max_sec()
    metas = shelter_repo.list_shelter_metadata()

    shelters: list[dict[str, Any]] = []
    for meta in metas:
        shelter_id = _shelter_id_from_meta(meta)
        beds = shelter_repo.get_shelter_beds_summary(shelter_id)
        counts = _compute_bed_counts(beds)
        last_verified_at = int(meta.get("last_verified_at", 0))
        verified_status, display_status = _compute_status(
            last_verified_at, counts["available_beds"], now_epoch, heartbeat_max
        )

        s_lat = float(meta["lat"])
        s_lng = float(meta["lng"])
        distance_km = (
            haversine_km(lat, lng, s_lat, s_lng)
            if (lat is not None and lng is not None)
            else None
        )

        shelters.append(
            {
                "shelter_id": shelter_id,
                "name": meta.get("name", shelter_id),
                "lat": s_lat,
                "lng": s_lng,
                "warden_id": meta.get("warden_id", ""),
                "last_verified_at": last_verified_at,
                "verified_status": verified_status,
                "display_status": display_status,
                "distance_km": distance_km,
                **counts,
            }
        )

    shelters.sort(
        key=lambda s: (
            0 if (s["verified_status"] == "VERIFIED" and s["available_beds"] > 0) else 1,
            s["distance_km"] if s["distance_km"] is not None else float("inf"),
            s["shelter_id"],
        )
    )
    return shelters


def get_shelter_beds(shelter_id: str, caller: dict[str, Any]) -> tuple[int, dict[str, Any]]:
    """Fetch a shelter's 12-bed grid with privacy filtering for hold_id and pickup_code."""
    partition = shelter_repo.get_shelter_partition(shelter_id)
    meta = partition["metadata"]
    if not meta:
        return 404, {"error": f"Shelter '{shelter_id}' not found"}

    now_epoch = int(time.time())
    heartbeat_max = _heartbeat_max_sec()
    beds = sorted(partition["beds"], key=_bed_sort_key)
    counts = _compute_bed_counts(beds)
    last_verified_at = int(meta.get("last_verified_at", 0))
    verified_status, display_status = _compute_status(
        last_verified_at, counts["available_beds"], now_epoch, heartbeat_max
    )

    holds_by_id = {h["hold_id"]: h for h in partition["holds"] if h.get("hold_id")}
    is_warden = "Wardens" in caller.get("groups", [])
    caller_id = caller.get("user_id")

    formatted_beds: list[dict[str, Any]] = []
    for bed in beds:
        hold_id = bed.get("hold_id")
        hold = holds_by_id.get(hold_id) if hold_id else None
        is_mine = bool(hold and hold.get("volunteer_id") == caller_id)
        can_view_secret = bool(hold and (is_mine or is_warden))

        hold_expires_raw = bed.get("hold_expires_at")
        hold_expires_at = int(hold_expires_raw) if hold_expires_raw is not None else None

        formatted_beds.append(
            {
                "label": bed["label"],
                "zone": bed["zone"],
                "status": bed["status"],
                "hold_expires_at": hold_expires_at,
                "is_mine": is_mine,
                "hold_id": hold_id if can_view_secret else None,
                "pickup_code": hold.get("pickup_code") if can_view_secret else None,
            }
        )

    return 200, {
        "shelter": {
            "shelter_id": shelter_id,
            "name": meta.get("name", shelter_id),
            "lat": float(meta["lat"]),
            "lng": float(meta["lng"]),
            "last_verified_at": last_verified_at,
            "verified_status": verified_status,
            "display_status": display_status,
            **counts,
        },
        "beds": formatted_beds,
    }


def _find_nearest_verified_shelter(
    exclude_shelter_id: str,
    ref_lat: float | None,
    ref_lng: float | None,
) -> dict[str, Any] | None:
    candidates = list_shelters(lat=ref_lat, lng=ref_lng)
    for shelter in candidates:
        if (
            shelter["shelter_id"] != exclude_shelter_id
            and shelter["verified_status"] == "VERIFIED"
            and shelter["available_beds"] > 0
        ):
            return shelter
    return None


def _preferred_zone_for_beds(bed_ids: list[str], beds: list[dict[str, Any]]) -> str | None:
    beds_by_label = {b.get("label"): b for b in beds}
    first = bed_ids[0]
    if first in beds_by_label:
        return str(beds_by_label[first].get("zone", ""))
    prefix = first.split("-", 1)[0].upper()
    return PREFIX_TO_ZONE.get(prefix)


def _derive_volunteer_label(caller: dict[str, Any], requested_label: Any = None) -> str:
    """Return a clean, bounded display label for a volunteer hold without leaking secrets."""
    if isinstance(requested_label, str):
        printable = "".join(ch for ch in requested_label.strip() if 32 <= ord(ch) < 127)
        cleaned = " ".join(printable.split())
        if cleaned:
            return cleaned[:48]

    email = str(caller.get("email", "")).strip()
    if "@" in email:
        local = email.split("@", 1)[0].strip()
        if local:
            return local[:48]

    user_id = str(caller.get("user_id", "")).strip()
    return (user_id[:16] or "volunteer")[:48]


def create_hold(
    shelter_id: str,
    bed_ids: Any,
    caller: dict[str, Any],
    lat: float | None = None,
    lng: float | None = None,
    demo_mode: bool = False,
    volunteer_label: Any = None,
) -> tuple[int, dict[str, Any]]:
    """Validate and atomically hold 1-3 beds, returning smart fallbacks on 409 conflict."""
    if not isinstance(bed_ids, list) or not bed_ids:
        return 400, {"error": "bed_ids must be a non-empty list of bed labels"}

    cleaned_beds: list[str] = []
    for raw_label in bed_ids:
        if not isinstance(raw_label, str) or not raw_label.strip():
            return 400, {"error": "Each bed_id must be a non-empty string"}
        cleaned_beds.append(raw_label.strip())

    if len(set(cleaned_beds)) != len(cleaned_beds):
        return 400, {"error": "Duplicate bed IDs are not allowed"}

    max_beds = _max_beds_per_hold()
    if len(cleaned_beds) > max_beds:
        return 400, {"error": f"Cannot hold more than {max_beds} beds per booking"}

    now_epoch = int(time.time())
    warning_wait_sec = 12 if demo_mode else 720
    final_wait_sec = 3 if demo_mode else 180
    ttl_sec = warning_wait_sec + final_wait_sec
    expires_at = now_epoch + ttl_sec
    heartbeat_cutoff = now_epoch - _heartbeat_max_sec()
    hold_id = f"H-{uuid.uuid4().hex[:8]}"
    pickup_code = str(secrets.randbelow(9000) + 1000)
    volunteer_id = caller["user_id"]
    safe_label = _derive_volunteer_label(caller, volunteer_label)

    try:
        shelter_repo.atomic_create_hold(
            shelter_id=shelter_id,
            bed_ids=cleaned_beds,
            hold_id=hold_id,
            volunteer_id=volunteer_id,
            pickup_code=pickup_code,
            now_epoch=now_epoch,
            expires_at=expires_at,
            heartbeat_cutoff=heartbeat_cutoff,
            volunteer_label=safe_label,
        )
    except ShelterUnverifiedError:
        partition = shelter_repo.get_shelter_partition(shelter_id)
        meta = partition["metadata"]
        if not meta:
            return 404, {"error": f"Shelter '{shelter_id}' not found"}

        ref_lat = lat if lat is not None else float(meta["lat"])
        ref_lng = lng if lng is not None else float(meta["lng"])
        fallback = _find_nearest_verified_shelter(shelter_id, ref_lat, ref_lng)
        return 409, {
            "code": "SHELTER_UNVERIFIED",
            "error": "Shelter heartbeat is stale or unverified.",
            "fallback_type": "NEAREST_SHELTER" if fallback else None,
            "fallback": fallback,
        }
    except BedConflictError:
        partition = shelter_repo.get_shelter_partition(shelter_id)
        meta = partition["metadata"]
        if not meta:
            return 404, {"error": f"Shelter '{shelter_id}' not found"}

        open_beds = [b for b in partition["beds"] if b.get("status") == "AVAILABLE"]
        if open_beds:
            preferred_zone = _preferred_zone_for_beds(cleaned_beds, partition["beds"])
            open_beds.sort(
                key=lambda b: (
                    0 if preferred_zone and b.get("zone") == preferred_zone else 1,
                    *_bed_sort_key(b),
                )
            )
            best_bed = open_beds[0]
            return 409, {
                "code": "BED_UNAVAILABLE",
                "error": "One or more requested beds are no longer available.",
                "fallback_type": "SAME_SHELTER_BED",
                "fallback": {
                    "shelter_id": shelter_id,
                    "suggested_bed": best_bed["label"],
                    "zone": best_bed["zone"],
                    "available_beds": [b["label"] for b in open_beds],
                },
            }

        ref_lat = lat if lat is not None else float(meta["lat"])
        ref_lng = lng if lng is not None else float(meta["lng"])
        fallback = _find_nearest_verified_shelter(shelter_id, ref_lat, ref_lng)
        return 409, {
            "code": "BED_UNAVAILABLE",
            "error": "All beds in this shelter are currently occupied or held.",
            "fallback_type": "NEAREST_SHELTER" if fallback else None,
            "fallback": fallback,
        }

    execution_arn = ""
    state_machine_arn = os.environ.get("STATE_MACHINE_ARN", "").strip()
    if state_machine_arn:
        sfn_input = {
            "shelter_id": shelter_id,
            "hold_id": hold_id,
            "bed_ids": cleaned_beds,
            "pickup_code": pickup_code,
            "warning_wait_sec": warning_wait_sec,
            "final_wait_sec": final_wait_sec,
            "demo_mode": bool(demo_mode),
        }
        resp = boto3.client("stepfunctions").start_execution(
            stateMachineArn=state_machine_arn,
            name=f"{hold_id}-{now_epoch}",
            input=json.dumps(sfn_input),
        )
        execution_arn = resp["executionArn"]
        shelter_repo.update_hold_execution_arn(shelter_id, hold_id, execution_arn)

    return 200, {
        "hold_id": hold_id,
        "shelter_id": shelter_id,
        "bed_ids": cleaned_beds,
        "volunteer_id": volunteer_id,
        "volunteer_label": safe_label,
        "pickup_code": pickup_code,
        "status": "ACTIVE",
        "created_at": now_epoch,
        "expires_at": expires_at,
        "expires_in_sec": ttl_sec,
        "warning_wait_sec": warning_wait_sec,
        "final_wait_sec": final_wait_sec,
        "execution_arn": execution_arn,
    }


def record_heartbeat(shelter_id: str) -> tuple[int, dict[str, Any]]:
    """Refresh a shelter's last_verified_at timestamp."""
    now_epoch = int(time.time())
    try:
        shelter_repo.update_shelter_heartbeat(shelter_id, now_epoch)
    except ShelterNotFoundError:
        return 404, {"error": f"Shelter '{shelter_id}' not found"}

    return 200, {
        "shelter_id": shelter_id,
        "last_verified_at": now_epoch,
        "verified_status": "VERIFIED",
    }


def get_active_holds_for_warden(shelter_id: str) -> tuple[int, dict[str, Any]]:
    """List ACTIVE holds for a shelter sorted by expires_at, stripping pickup_code."""
    holds = shelter_repo.list_active_holds(shelter_id)
    sanitized = [
        {
            "hold_id": str(h["hold_id"]),
            "shelter_id": str(h.get("shelter_id", shelter_id)),
            "bed_ids": list(h.get("bed_ids", [])),
            "volunteer_id": str(h.get("volunteer_id", "")),
            "volunteer_label": str(
                h.get("volunteer_label")
                or _derive_volunteer_label({"user_id": h.get("volunteer_id", "")})
            ),
            "created_at": int(h.get("created_at", 0)),
            "expires_at": int(h.get("expires_at", 0)),
            "status": str(h.get("status", "ACTIVE")),
        }
        for h in holds
    ]
    return 200, {"shelter_id": shelter_id, "holds": sanitized}


def checkin_hold(
    shelter_id: str,
    hold_id: Any,
    pickup_code: Any,
) -> tuple[int, dict[str, Any]]:
    """Verify 4-digit pickup code, atomically check in all beds, and stop timer best-effort."""
    hold_id_str = str(hold_id).strip() if hold_id is not None else ""
    code_str = str(pickup_code).strip() if pickup_code is not None else ""
    if not hold_id_str or not code_str:
        return 400, {"error": "Both hold_id and pickup_code are required"}

    hold = shelter_repo.get_hold(shelter_id, hold_id_str)
    if not hold:
        return 404, {"error": f"Hold '{hold_id_str}' not found at shelter '{shelter_id}'"}

    if hold.get("status") != "ACTIVE":
        return 409, {
            "code": "HOLD_NOT_ACTIVE",
            "error": f"Hold '{hold_id_str}' is already {hold.get('status')}",
        }

    if code_str != str(hold.get("pickup_code", "")):
        return 400, {
            "code": "INVALID_PICKUP_CODE",
            "error": "Pickup code does not match this hold",
        }

    bed_ids = list(hold.get("bed_ids", []))
    now_epoch = int(time.time())
    try:
        shelter_repo.atomic_checkin_hold(shelter_id, hold_id_str, bed_ids, now_epoch)
    except HoldStateConflictError:
        return 409, {
            "code": "HOLD_STATE_CONFLICT",
            "error": "Hold could not be checked in due to concurrent state change",
        }

    timer_stopped = False
    execution_arn = str(hold.get("execution_arn", "")).strip()
    if execution_arn:
        try:
            boto3.client("stepfunctions").stop_execution(
                executionArn=execution_arn,
                cause="Checked in by warden",
            )
            timer_stopped = True
        except Exception:
            timer_stopped = False

    return 200, {
        "hold_id": hold_id_str,
        "shelter_id": shelter_id,
        "status": "CHECKED_IN",
        "bed_ids": bed_ids,
        "checked_in_at": now_epoch,
        "timer_stopped": timer_stopped,
    }


def warn_expiring_hold(shelter_id: str, hold_id: str) -> dict[str, bool]:
    """Check if hold is still ACTIVE and publish a plain-text SNS warning without pickup_code."""
    hold = shelter_repo.get_hold(shelter_id, hold_id)
    if not hold or hold.get("status") != "ACTIVE":
        return {"still_active": False, "notified": False}

    now_epoch = int(time.time())
    remaining_sec = max(0, int(hold.get("expires_at", now_epoch)) - now_epoch)
    bed_ids = list(hold.get("bed_ids", []))
    topic_arn = os.environ.get("SNS_TOPIC_ARN", "").strip()

    notified = False
    if topic_arn:
        beds_str = ", ".join(str(b) for b in bed_ids)
        message = (
            f"RaatBasera Hold Warning\n"
            f"Shelter: {shelter_id}\n"
            f"Hold ID: {hold_id}\n"
            f"Beds: {beds_str}\n"
            f"Remaining time: ~{remaining_sec} seconds\n"
            f"Please prepare for arrival or allow auto-release on expiry."
        )
        boto3.client("sns").publish(
            TopicArn=topic_arn,
            Subject=f"RaatBasera: Hold expiring soon at {shelter_id}",
            Message=message,
        )
        notified = True

    return {"still_active": True, "notified": notified}


def expire_hold(shelter_id: str, hold_id: str, bed_ids: list[str]) -> dict[str, Any]:
    """Attempt atomic expiration of an ACTIVE hold and release of its HELD beds."""
    now_epoch = int(time.time())
    cleaned = [str(b) for b in bed_ids]
    released = shelter_repo.atomic_expire_hold(shelter_id, hold_id, cleaned, now_epoch)
    return {
        "released": released,
        "hold_id": hold_id,
        "bed_ids": cleaned,
    }
