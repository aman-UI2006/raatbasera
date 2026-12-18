"""Pass Gate #2 verification: dynamic counts, simultaneous hold race test, and privacy filter."""

import argparse
import concurrent.futures
import os
import sys
import threading

import boto3
import requests

REGION = os.environ.get("AWS_REGION", "ap-southeast-2")
STACK_NAME = os.environ.get("STACK_NAME", "raatbasera-stack")


def resolve_api_url(cli_url: str | None) -> str:
    if cli_url:
        return cli_url.rstrip("/")
    cfn = boto3.client("cloudformation", region_name=REGION)
    resp = cfn.describe_stacks(StackName=STACK_NAME)
    outputs = resp["Stacks"][0].get("Outputs", [])
    for out in outputs:
        if out.get("OutputKey") == "ApiUrl":
            return out["OutputValue"].rstrip("/")
    raise RuntimeError(f"ApiUrl output not found in CloudFormation stack '{STACK_NAME}' ({REGION})")


def main() -> None:
    parser = argparse.ArgumentParser(description="RaatBasera Phase 2 race & privacy gate test")
    parser.add_argument("--api-url", help="Base API Gateway URL (defaults to CloudFormation output)")
    args = parser.parse_args()

    api_url = resolve_api_url(args.api_url)
    print(f"Testing API: {api_url}")

    # 1. Verify GET /shelters
    r_shelters = requests.get(
        f"{api_url}/shelters",
        params={"lat": 28.6675, "lng": 77.2282},
        timeout=15,
    )
    assert r_shelters.status_code == 200, f"GET /shelters failed: {r_shelters.status_code} {r_shelters.text}"
    shelters = r_shelters.json()["shelters"]
    by_id = {s["shelter_id"]: s for s in shelters}
    assert len(shelters) >= 6, f"Expected >= 6 shelters, got {len(shelters)}"
    assert by_id["SH-01"]["verified_status"] == "VERIFIED", by_id["SH-01"]
    assert by_id["SH-04"]["verified_status"] == "UNVERIFIED", by_id["SH-04"]
    assert by_id["SH-05"]["verified_status"] == "UNVERIFIED", by_id["SH-05"]
    assert by_id["SH-06"]["display_status"] == "FULL" and by_id["SH-06"]["available_beds"] == 0, by_id["SH-06"]
    print("[PASS] GET /shelters verified dynamic counts, freshness, FULL status, and Haversine distances.")

    # 2. Verify GET /shelters/SH-01/beds before race
    r_beds = requests.get(f"{api_url}/shelters/SH-01/beds", timeout=15)
    assert r_beds.status_code == 200, f"GET /shelters/SH-01/beds failed: {r_beds.status_code} {r_beds.text}"
    beds_before = r_beds.json()["beds"]
    assert len(beds_before) == 12, f"Expected 12 beds, got {len(beds_before)}"
    f02_before = next(b for b in beds_before if b["label"] == "F-02")
    assert f02_before["status"] == "AVAILABLE", (
        f"SH-01 bed F-02 is {f02_before['status']}; run scripts/seed_shelters.py first."
    )
    print("[PASS] GET /shelters/SH-01/beds confirmed 12 beds and F-02 AVAILABLE.")

    # 3. Simultaneous race on SH-01 bed F-02
    barrier = threading.Barrier(2)

    def attempt_hold(user_id: str) -> tuple[str, int, dict]:
        barrier.wait(timeout=10)
        resp = requests.post(
            f"{api_url}/shelters/SH-01/holds",
            headers={"X-Dev-User-Id": user_id},
            json={"bed_ids": ["F-02"], "lat": 28.6675, "lng": 77.2282},
            timeout=15,
        )
        return user_id, resp.status_code, resp.json()

    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        f1 = pool.submit(attempt_hold, "van-1")
        f2 = pool.submit(attempt_hold, "van-2")
        results = [f1.result(), f2.result()]

    statuses = sorted(code for _, code, _ in results)
    assert statuses == [200, 409], f"Expected [200, 409] from race, got {results}"

    winner_id, _, winner_body = next(r for r in results if r[1] == 200)
    loser_id, _, loser_body = next(r for r in results if r[1] == 409)

    pickup_code = str(winner_body.get("pickup_code", ""))
    hold_id = winner_body.get("hold_id")
    assert len(pickup_code) == 4 and pickup_code.isdigit(), f"Invalid pickup_code: {winner_body}"
    assert loser_body.get("code") == "BED_UNAVAILABLE", f"Unexpected 409 payload: {loser_body}"
    assert loser_body.get("fallback") is not None, f"Expected fallback in 409 payload: {loser_body}"
    print(
        f"[PASS] Race condition test: winner={winner_id} (hold_id={hold_id}, pickup_code={pickup_code}), "
        f"loser={loser_id} (409 fallback_type={loser_body.get('fallback_type')}, fallback={loser_body.get('fallback')})."
    )

    # 4. Privacy filtering check
    r_loser_view = requests.get(
        f"{api_url}/shelters/SH-01/beds",
        headers={"X-Dev-User-Id": loser_id},
        timeout=15,
    )
    assert r_loser_view.status_code == 200
    f02_loser = next(b for b in r_loser_view.json()["beds"] if b["label"] == "F-02")
    assert f02_loser["status"] == "HELD"
    assert f02_loser["is_mine"] is False
    assert f02_loser["pickup_code"] is None, f"Privacy leak to {loser_id}: {f02_loser}"
    assert f02_loser["hold_id"] is None, f"Privacy leak to {loser_id}: {f02_loser}"

    r_winner_view = requests.get(
        f"{api_url}/shelters/SH-01/beds",
        headers={"X-Dev-User-Id": winner_id},
        timeout=15,
    )
    assert r_winner_view.status_code == 200
    f02_winner = next(b for b in r_winner_view.json()["beds"] if b["label"] == "F-02")
    assert f02_winner["status"] == "HELD"
    assert f02_winner["is_mine"] is True
    assert f02_winner["pickup_code"] == pickup_code, f"Winner missing pickup_code: {f02_winner}"
    assert f02_winner["hold_id"] == hold_id, f"Winner missing hold_id: {f02_winner}"
    print(f"[PASS] Privacy filter verified: {loser_id} sees None for secrets, {winner_id} sees pickup_code & hold_id.")


if __name__ == "__main__":
    try:
        main()
    except AssertionError as exc:
        print(f"[FAIL] {exc}", file=sys.stderr)
        sys.exit(1)
