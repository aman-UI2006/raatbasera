"""Bounded concurrency stress test against live API Gateway + DynamoDB TransactWriteItems."""

import argparse
import concurrent.futures
import os
import statistics
import sys
import threading
import time
from collections import Counter

import boto3
from boto3.dynamodb.conditions import Key
import requests
from requests.adapters import HTTPAdapter

REGION = os.environ.get("AWS_REGION", "ap-southeast-2")
STACK_NAME = os.environ.get("STACK_NAME", "raatbasera-stack")
DEMO_PASSWORD = os.environ.get("DEMO_USER_PASSWORD", "RaatBasera#2026")
VOLUNTEER_EMAILS = [
    "volunteer-demo@raatbasera.in",
    "volunteer2-demo@raatbasera.in",
]


def resolve_stack_outputs(
    cli_api_url: str | None,
    cli_client_id: str | None,
) -> tuple[str, str, str]:
    cfn = boto3.client("cloudformation", region_name=REGION)
    resp = cfn.describe_stacks(StackName=STACK_NAME)
    outputs = {o["OutputKey"]: o["OutputValue"] for o in resp["Stacks"][0].get("Outputs", [])}

    api_url = (cli_api_url or os.environ.get("VITE_API_URL") or outputs.get("ApiUrl", "")).rstrip("/")
    client_id = (
        cli_client_id or os.environ.get("VITE_COGNITO_CLIENT_ID") or outputs.get("UserPoolClientId", "")
    ).strip()
    table_name = os.environ.get("TABLE_NAME") or outputs.get("TableName", "RaatBaseraTable")
    if not api_url or not client_id:
        raise RuntimeError(f"Missing ApiUrl or UserPoolClientId in stack '{STACK_NAME}' ({REGION})")
    return api_url, client_id, table_name


def authenticate_volunteers(client_id: str) -> list[str]:
    cognito = boto3.client("cognito-idp", region_name=REGION)
    tokens: list[str] = []
    for email in VOLUNTEER_EMAILS:
        resp = cognito.initiate_auth(
            ClientId=client_id,
            AuthFlow="USER_PASSWORD_AUTH",
            AuthParameters={"USERNAME": email, "PASSWORD": DEMO_PASSWORD},
        )
        tokens.append(resp["AuthenticationResult"]["IdToken"])
    return tokens


def percentile(values: list[float], pct: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    idx = min(len(ordered) - 1, max(0, int(round((pct / 100.0) * (len(ordered) - 1)))))
    return ordered[idx]


def inspect_dynamodb_holds(table_name: str, shelter_id: str, bed_label: str, min_created: int) -> dict:
    dynamodb = boto3.resource("dynamodb", region_name=REGION)
    table = dynamodb.Table(table_name)
    pk = f"SHELTER#{shelter_id}"

    holds: list[dict] = []
    kwargs = {"KeyConditionExpression": Key("PK").eq(pk) & Key("SK").begins_with("HOLD#")}
    while True:
        resp = table.query(**kwargs)
        holds.extend(resp.get("Items", []))
        last_key = resp.get("LastEvaluatedKey")
        if not last_key:
            break
        kwargs["ExclusiveStartKey"] = last_key

    bed_item = table.get_item(Key={"PK": pk, "SK": f"BED#{bed_label}"}).get("Item", {})

    recent_holds = [h for h in holds if int(h.get("created_at", 0)) >= min_created]
    active_for_bed = [
        h for h in holds if h.get("status") == "ACTIVE" and bed_label in (h.get("bed_ids") or [])
    ]
    return {
        "total_holds_in_partition": len(holds),
        "recent_holds_created": len(recent_holds),
        "active_holds_for_bed": len(active_for_bed),
        "active_hold_ids": [h.get("hold_id") for h in active_for_bed],
        "bed_status": bed_item.get("status"),
        "bed_hold_id": bed_item.get("hold_id"),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="RaatBasera concurrency stress test")
    parser.add_argument("--requests", type=int, default=500, help="Total POST /holds requests (default: 500)")
    parser.add_argument(
        "--concurrency",
        type=int,
        default=8,
        help="Worker thread pool size (default: 8, fits sandbox ConcurrentExecutions=10)",
    )
    parser.add_argument("--shelter", default="SH-01", help="Target shelter ID (default: SH-01)")
    parser.add_argument("--bed", default="F-02", help="Target bed label (default: F-02)")
    parser.add_argument("--no-demo-mode", action="store_true", help="Use 15m prod timer instead of 15s demo")
    parser.add_argument("--api-url", help="Override API Gateway URL")
    parser.add_argument("--client-id", help="Override Cognito App Client ID")
    args = parser.parse_args()

    total_requests = max(1, args.requests)
    concurrency = max(1, min(args.concurrency, total_requests))
    demo_mode = not args.no_demo_mode

    api_url, client_id, table_name = resolve_stack_outputs(args.api_url, args.client_id)
    tokens = authenticate_volunteers(client_id)
    print(f"API URL      : {api_url}")
    print(f"DynamoDB     : {table_name} ({REGION})")
    print(f"Burst Config : requests={total_requests}, concurrency={concurrency}, target={args.shelter}/{args.bed}, demo_mode={demo_mode}")

    # Pre-flight check with valid JWT
    pre = requests.get(
        f"{api_url}/shelters/{args.shelter}/beds",
        headers={"Authorization": f"Bearer {tokens[0]}"},
        timeout=15,
    )
    assert pre.status_code == 200, f"Pre-flight GET /beds failed: {pre.status_code} {pre.text}"
    bed_row = next((b for b in pre.json()["beds"] if b["label"] == args.bed), None)
    assert bed_row is not None, f"Bed {args.bed} not found at {args.shelter}"
    print(f"Pre-flight   : {args.shelter}/{args.bed} initial status = {bed_row['status']}")

    thread_local = threading.local()
    barrier = threading.Barrier(concurrency)

    def get_session() -> requests.Session:
        sess = getattr(thread_local, "session", None)
        if sess is None:
            sess = requests.Session()
            adapter = HTTPAdapter(pool_connections=concurrency, pool_maxsize=concurrency)
            sess.mount("https://", adapter)
            sess.mount("http://", adapter)
            thread_local.session = sess
        return sess

    def fire_one(idx: int) -> tuple[int | str, float]:
        if idx < concurrency:
            try:
                barrier.wait(timeout=15)
            except threading.BrokenBarrierError:
                pass
        token = tokens[idx % len(tokens)]
        sess = get_session()
        t0 = time.perf_counter()
        try:
            resp = sess.post(
                f"{api_url}/shelters/{args.shelter}/holds",
                headers={"Authorization": f"Bearer {token}"},
                json={"bed_ids": [args.bed], "demo_mode": demo_mode},
                timeout=20,
            )
            ms = (time.perf_counter() - t0) * 1000.0
            return resp.status_code, ms
        except requests.RequestException:
            ms = (time.perf_counter() - t0) * 1000.0
            return "ERR", ms

    test_start_epoch = int(time.time())
    wall_start = time.perf_counter()
    with concurrent.futures.ThreadPoolExecutor(max_workers=concurrency) as pool:
        results = list(pool.map(fire_one, range(total_requests)))
    wall_sec = time.perf_counter() - wall_start

    counts = Counter()
    five_xx_codes = Counter()
    latencies: list[float] = []
    for code, ms in results:
        latencies.append(ms)
        if code == 200:
            counts["200"] += 1
        elif code == 409:
            counts["409"] += 1
        elif code == 429:
            counts["429"] += 1
        elif code == 401:
            counts["401"] += 1
        elif isinstance(code, int) and 500 <= code < 600:
            counts["5xx"] += 1
            five_xx_codes[str(code)] += 1
        else:
            counts[f"other({code})"] += 1

    db_info = inspect_dynamodb_holds(table_name, args.shelter, args.bed, test_start_epoch - 2)

    print("\n=== Stress Test Summary ===")
    print(f"Elapsed Time          : {wall_sec:.2f}s ({total_requests / max(wall_sec, 0.001):.1f} req/s)")
    print(f"200 OK (locks)        : {counts['200']}")
    print(f"409 Conflict          : {counts['409']}")
    print(f"429 Throttles         : {counts['429']}")
    print(f"401 Unauthorized      : {counts['401']}")
    print(f"5xx Server Errors     : {counts['5xx']}" + (f" {dict(five_xx_codes)}" if five_xx_codes else ""))
    for k, v in counts.items():
        if k not in {"200", "409", "429", "401", "5xx"}:
            print(f"{k:<22}: {v}")
    print(
        f"Latency (ms)          : min={min(latencies):.0f}, "
        f"median={statistics.median(latencies):.0f}, "
        f"p95={percentile(latencies, 95):.0f}, max={max(latencies):.0f}"
    )

    print("\n=== DynamoDB HOLD# & BED# Verification ===")
    print(f"Total HOLD# in {args.shelter} : {db_info['total_holds_in_partition']}")
    print(f"Recent HOLD# created  : {db_info['recent_holds_created']}")
    print(f"ACTIVE HOLD# for {args.bed}: {db_info['active_holds_for_bed']} ({db_info['active_hold_ids']})")
    print(f"BED#{args.bed} state      : status={db_info['bed_status']}, hold_id={db_info['bed_hold_id']}")

    assert counts["401"] == 0, f"Unexpected 401 responses: {counts}"
    assert counts["5xx"] == 0, f"Unexpected 5xx errors: {counts}"
    assert counts["200"] <= 1, f"OVER-ALLOCATION! {counts['200']} requests returned 200 OK"
    if bed_row["status"] == "AVAILABLE":
        assert counts["200"] == 1, f"Expected exactly 1 lock when bed started AVAILABLE, got {counts}"
    assert db_info["active_holds_for_bed"] <= 1, f"OVER-ALLOCATION in DynamoDB: {db_info}"
    print("\n[PASS] Zero over-allocation verified across HTTP responses and DynamoDB HOLD# rows.")


if __name__ == "__main__":
    try:
        main()
    except AssertionError as exc:
        print(f"[FAIL] {exc}", file=sys.stderr)
        sys.exit(1)
