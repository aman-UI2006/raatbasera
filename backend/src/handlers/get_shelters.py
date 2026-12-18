from handlers.auth_utils import authenticate_request, json_response, parse_optional_coords
from services import shelter_service


def lambda_handler(event, context):
    """Handle GET /shelters with optional lat/lng query parameters."""
    _, err = authenticate_request(event)
    if err:
        return err

    params = event.get("queryStringParameters") or {}
    try:
        lat, lng = parse_optional_coords(params.get("lat"), params.get("lng"))
    except ValueError as exc:
        return json_response(400, {"error": str(exc)})

    shelters = shelter_service.list_shelters(lat=lat, lng=lng)
    return json_response(200, {"shelters": shelters})
