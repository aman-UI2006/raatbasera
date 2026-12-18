from services import shelter_service


def lambda_handler(event, context):
    """Step Functions task: verify hold is ACTIVE and send plain-text SNS alert."""
    shelter_id = str(event["shelter_id"])
    hold_id = str(event["hold_id"])
    return shelter_service.warn_expiring_hold(shelter_id, hold_id)
