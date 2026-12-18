from handlers.auth_utils import get_caller_identity, json_response, parse_json_body, require_group
from services import shelter_service


def lambda_handler(event, context):
    """Handle POST /shelters/{id}/checkin (Wardens only)."""
    caller = get_caller_identity(event)
    if not require_group(caller, "Wardens"):
        return json_response(403, {"error": "Forbidden: Wardens group required"})

    shelter_id = (event.get("pathParameters") or {}).get("id", "").strip()
    if not shelter_id:
        return json_response(400, {"error": "Missing shelter id in path"})

    try:
        body = parse_json_body(event)
    except ValueError as exc:
        return json_response(400, {"error": str(exc)})

    status_code, payload = shelter_service.checkin_hold(
        shelter_id=shelter_id,
        hold_id=body.get("hold_id"),
        pickup_code=body.get("pickup_code"),
    )
    return json_response(status_code, payload)
