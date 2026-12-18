from handlers.auth_utils import authenticate_request, json_response, parse_json_body
from services import shelter_service


def lambda_handler(event, context):
    """Handle POST /shelters/{id}/checkin (Wardens only)."""
    _, err = authenticate_request(event, required_group="Wardens")
    if err:
        return err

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
