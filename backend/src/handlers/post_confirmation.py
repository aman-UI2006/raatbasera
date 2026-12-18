import logging
from typing import Any

import boto3

logger = logging.getLogger(__name__)
logger.setLevel(logging.INFO)

VOLUNTEERS_GROUP = "Volunteers"


def lambda_handler(event: dict[str, Any], context: Any) -> dict[str, Any]:
    """Assign newly confirmed self-signup Cognito users strictly to the Volunteers group."""
    trigger_source = event.get("triggerSource", "")
    if trigger_source != "PostConfirmation_ConfirmSignUp":
        logger.info("Skipping group assignment for triggerSource=%s", trigger_source)
        return event

    user_pool_id = str(event.get("userPoolId", "")).strip()
    username = str(event.get("userName", "")).strip()
    if not user_pool_id or not username:
        raise ValueError("Missing userPoolId or userName in PostConfirmation event")

    cognito = boto3.client("cognito-idp")
    cognito.admin_add_user_to_group(
        UserPoolId=user_pool_id,
        Username=username,
        GroupName=VOLUNTEERS_GROUP,
    )
    logger.info("Added confirmed user %s to %s group", username, VOLUNTEERS_GROUP)
    return event
