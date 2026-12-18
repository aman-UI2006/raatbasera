from handlers.auth_utils import get_caller_identity, json_response, require_group
from services import shelter_service


def lambda_handler(event, context):
    """Handle GET /shelters/{id}/holds (Wardens only, strips pickup_code)."""
    caller = get_caller_identity(event)
    if not require_group(caller, "Wardens"):
        return json_response(403, {"error": "Forbidden: Wardens group required"})

    shelter_id = (event.get("pathParameters") or {}).get("id", "").strip()
    if not shelter_id:
        return json_response(400, {"error": "Missing shelter id in path"})

    status_code, payload = shelter_service.get_active_holds_for_warden(shelter_id)
    return json_response(status_code, payload)
