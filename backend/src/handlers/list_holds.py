from handlers.auth_utils import authenticate_request, json_response
from services import shelter_service


def lambda_handler(event, context):
    """Handle GET /shelters/{id}/holds (Wardens only, strips pickup_code)."""
    _, err = authenticate_request(event, required_group="Wardens")
    if err:
        return err

    shelter_id = (event.get("pathParameters") or {}).get("id", "").strip()
    if not shelter_id:
        return json_response(400, {"error": "Missing shelter id in path"})

    status_code, payload = shelter_service.get_active_holds_for_warden(shelter_id)
    return json_response(status_code, payload)
