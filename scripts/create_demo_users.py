"""Idempotent Cognito Judge Sandbox demo-user provisioning script (ap-southeast-2)."""

import argparse
import os

import boto3
from botocore.exceptions import ClientError

REGION = os.environ.get("AWS_REGION", "ap-southeast-2")
STACK_NAME = os.environ.get("STACK_NAME", "raatbasera-stack")

# Judge Sandbox demo credential only (overridable via DEMO_USER_PASSWORD env var)
DEFAULT_DEMO_PASSWORD = os.environ.get("DEMO_USER_PASSWORD", "RaatBasera#2026")

DEMO_USERS = [
    ("volunteer-demo@raatbasera.in", "Volunteers"),
    ("volunteer2-demo@raatbasera.in", "Volunteers"),
    ("warden-demo@raatbasera.in", "Wardens"),
]


def resolve_user_pool_id(cli_pool_id: str | None) -> str:
    if cli_pool_id:
        return cli_pool_id.strip()
    cfn = boto3.client("cloudformation", region_name=REGION)
    resp = cfn.describe_stacks(StackName=STACK_NAME)
    for out in resp["Stacks"][0].get("Outputs", []):
        if out.get("OutputKey") == "UserPoolId":
            return out["OutputValue"].strip()
    raise RuntimeError(f"UserPoolId output not found in stack '{STACK_NAME}' ({REGION})")


def ensure_user(cognito, user_pool_id: str, email: str, password: str, group_name: str) -> str:
    status = "UPDATED"
    try:
        cognito.admin_create_user(
            UserPoolId=user_pool_id,
            Username=email,
            UserAttributes=[
                {"Name": "email", "Value": email},
                {"Name": "email_verified", "Value": "true"},
            ],
            MessageAction="SUPPRESS",
        )
        status = "CREATED"
    except ClientError as exc:
        if exc.response.get("Error", {}).get("Code") != "UsernameExistsException":
            raise

    cognito.admin_set_user_password(
        UserPoolId=user_pool_id,
        Username=email,
        Password=password,
        Permanent=True,
    )
    cognito.admin_update_user_attributes(
        UserPoolId=user_pool_id,
        Username=email,
        UserAttributes=[
            {"Name": "email", "Value": email},
            {"Name": "email_verified", "Value": "true"},
        ],
    )
    cognito.admin_add_user_to_group(
        UserPoolId=user_pool_id,
        Username=email,
        GroupName=group_name,
    )
    return status


def main() -> None:
    parser = argparse.ArgumentParser(description="Provision Cognito demo users for RaatBasera v1")
    parser.add_argument("--user-pool-id", help="Cognito UserPoolId (defaults to CloudFormation output)")
    args = parser.parse_args()

    user_pool_id = resolve_user_pool_id(args.user_pool_id)
    password = DEFAULT_DEMO_PASSWORD
    cognito = boto3.client("cognito-idp", region_name=REGION)

    print(f"{'Email':<34} | {'Group':<12} | {'Status'}")
    print("-" * 62)
    for email, group_name in DEMO_USERS:
        status = ensure_user(cognito, user_pool_id, email, password, group_name)
        print(f"{email:<34} | {group_name:<12} | {status}")


if __name__ == "__main__":
    main()
