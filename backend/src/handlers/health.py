import json
import os
from datetime import datetime, timezone


def lambda_handler(event, context):
    """Return service health metadata without touching downstream databases."""
    region = os.environ.get("AWS_REGION", "ap-southeast-2")
    table = os.environ.get("TABLE_NAME", "RaatBaseraTable")
    timestamp = datetime.now(timezone.utc).isoformat()

    return {
        "statusCode": 200,
        "headers": {"Content-Type": "application/json"},
        "body": json.dumps(
            {
                "status": "ok",
                "service": "raatbasera-v1",
                "region": region,
                
                "table": table,
                "timestamp": timestamp,
            }
        ),
    }
