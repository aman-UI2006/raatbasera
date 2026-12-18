import math
import os
import secrets
import time
import uuid
from typing import Any

from repositories import shelter_repo
from repositories.shelter_repo import BedConflictError, ShelterUnverifiedError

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


def create_hold(
    shelter_id: str,
    bed_ids: Any,
    caller: dict[str, Any],
    lat: float | None = None,
    lng: float | None = None,
    demo_mode: bool = False,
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
    ttl_sec = 15 if demo_mode else 900
    expires_at = now_epoch + ttl_sec
    heartbeat_cutoff = now_epoch - _heartbeat_max_sec()
    hold_id = f"H-{uuid.uuid4().hex[:8]}"
    pickup_code = str(secrets.randbelow(9000) + 1000)
    volunteer_id = caller["user_id"]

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

    return 200, {
        "hold_id": hold_id,
        "shelter_id": shelter_id,
        "bed_ids": cleaned_beds,
        "volunteer_id": volunteer_id,
        "pickup_code": pickup_code,
        "status": "ACTIVE",
        "created_at": now_epoch,
        "expires_at": expires_at,
        "expires_in_sec": ttl_sec,
    }
