import base64
import json
import os
from decimal import Decimal
from typing import Any


class UnauthorizedError(Exception):
    """Raised when a request lacks valid JWT authorizer claims."""


def _parse_groups(raw_groups: Any) -> list[str]:
    """Normalize Cognito groups claim (list or string) into a clean list of strings."""
    if not raw_groups:
        return []
    if isinstance(raw_groups, (list, tuple)):
        return [str(g).strip() for g in raw_groups if str(g).strip()]
    if isinstance(raw_groups, str):
        cleaned = raw_groups.strip()
        if cleaned.startswith("[") and cleaned.endswith("]"):
            cleaned = cleaned[1:-1]
        parts = [p.strip().strip("\"'") for p in cleaned.replace(" ", ",").split(",")]
        return [p for p in parts if p]
    return [str(raw_groups).strip()]


def get_caller_identity(event: dict[str, Any]) -> dict[str, Any]:
    """Extract caller user_id, email, and Cognito groups strictly from HTTP API JWT claims."""
    claims = (
        event.get("requestContext", {})
        .get("authorizer", {})
        .get("jwt", {})
        .get("claims", {})
    )
    if not isinstance(claims, dict) or not str(claims.get("sub", "")).strip():
        raise UnauthorizedError("Missing or invalid JWT claims")

    return {
        "user_id": str(claims["sub"]).strip(),
        "email": str(claims.get("email", "")),
        "groups": _parse_groups(claims.get("cognito:groups")),
    }


def require_group(caller: dict[str, Any], required_group: str) -> bool:
    """Return True if the caller belongs to the required Cognito group."""
    return required_group in caller.get("groups", [])


def authenticate_request(
    event: dict[str, Any],
    required_group: str | None = None,
) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    """Authenticate JWT claims and optionally enforce Cognito group membership."""
    try:
        caller = get_caller_identity(event)
    except UnauthorizedError:
        return None, json_response(401, {"error": "Unauthorized"})

    if required_group and not require_group(caller, required_group):
        return None, json_response(403, {"error": f"Forbidden: {required_group} group required"})

    return caller, None


def _json_default(obj: Any) -> Any:
    if isinstance(obj, Decimal):
        return int(obj) if obj % 1 == 0 else float(obj)
    raise TypeError(f"Object of type {type(obj).__name__} is not JSON serializable")


def json_response(status_code: int, payload: dict[str, Any]) -> dict[str, Any]:
    """Build an API Gateway HTTP API JSON response with safe Decimal serialization."""
    return {
        "statusCode": int(status_code),
        "headers": {"Content-Type": "application/json"},
        "body": json.dumps(payload, default=_json_default),
    }


def get_env_int(name: str, default: int) -> int:
    """Read an integer environment variable safely with a fallback."""
    raw = os.environ.get(name)
    if raw is None or not str(raw).strip():
        return default
    return int(raw)


def parse_optional_coords(raw_lat: Any, raw_lng: Any) -> tuple[float | None, float | None]:
    """Parse optional lat/lng pair; raises ValueError if partial or non-numeric."""
    lat_missing = raw_lat is None or str(raw_lat).strip() == ""
    lng_missing = raw_lng is None or str(raw_lng).strip() == ""
    if lat_missing and lng_missing:
        return None, None
    if lat_missing or lng_missing:
        raise ValueError("Both lat and lng must be provided together")
    return float(raw_lat), float(raw_lng)


def parse_json_body(event: dict[str, Any]) -> dict[str, Any]:
    """Decode and parse an API Gateway JSON object body; raises ValueError on invalid input."""
    raw_body = event.get("body") or ""
    if event.get("isBase64Encoded") and raw_body:
        raw_body = base64.b64decode(raw_body).decode("utf-8")

    try:
        body = json.loads(raw_body) if raw_body else {}
    except json.JSONDecodeError as exc:
        raise ValueError("Request body must be valid JSON") from exc

    if not isinstance(body, dict):
        raise ValueError("Request body must be a JSON object")
    return body
