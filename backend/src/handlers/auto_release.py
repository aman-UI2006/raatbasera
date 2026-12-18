from services import shelter_service


def lambda_handler(event, context):
    """Step Functions task: atomically expire an ACTIVE hold and release its beds."""
    shelter_id = str(event["shelter_id"])
    hold_id = str(event["hold_id"])
    bed_ids = list(event.get("bed_ids", []))
    return shelter_service.expire_hold(shelter_id, hold_id, bed_ids)
