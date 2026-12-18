import base64
import json

from handlers.auth_utils import get_caller_identity, json_response, parse_optional_coords
from services import shelter_service


def lambda_handler(event, context):
    """Handle POST /shelters/{id}/holds to atomically lock 1-3 beds."""
    caller = get_caller_identity(event)
    shelter_id = (event.get("pathParameters") or {}).get("id", "").strip()
    if not shelter_id:
        return json_response(400, {"error": "Missing shelter id in path"})

    raw_body = event.get("body") or ""
    if event.get("isBase64Encoded") and raw_body:
        raw_body = base64.b64decode(raw_body).decode("utf-8")

    try:
        body = json.loads(raw_body) if raw_body else {}
    except json.JSONDecodeError:
        return json_response(400, {"error": "Request body must be valid JSON"})

    if not isinstance(body, dict):
        return json_response(400, {"error": "Request body must be a JSON object"})

    try:
        lat, lng = parse_optional_coords(body.get("lat"), body.get("lng"))
    except ValueError as exc:
        return json_response(400, {"error": str(exc)})

    bed_ids = body.get("bed_ids")
    demo_mode = bool(body.get("demo_mode", False))

    status_code, payload = shelter_service.create_hold(
        shelter_id=shelter_id,
        bed_ids=bed_ids,
        caller=caller,
        lat=lat,
        lng=lng,
        demo_mode=demo_mode,
    )
    return json_response(status_code, payload)
