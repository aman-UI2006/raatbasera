"""Pass Gate #3A end-to-end verification: RBAC, heartbeat, demo timer auto-release, and check-in StopExecution."""

import argparse
import os
import sys
import time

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
    parser = argparse.ArgumentParser(description="RaatBasera Phase 3A end-to-end verification")
    parser.add_argument("--api-url", help="Base API Gateway URL (defaults to CloudFormation output)")
    args = parser.parse_args()

    api_url = resolve_api_url(args.api_url)
    print(f"Testing API: {api_url}")

    # 1. RBAC checks: Volunteer must get 403 on all Warden endpoints
    vol_headers = {"X-Dev-User-Id": "van-rbac", "X-Dev-Role": "Volunteers"}
    r1 = requests.post(f"{api_url}/shelters/SH-04/heartbeat", headers=vol_headers, timeout=15)
    assert r1.status_code == 403, f"Expected 403 on volunteer heartbeat, got {r1.status_code} {r1.text}"

    r2 = requests.get(f"{api_url}/shelters/SH-01/holds", headers=vol_headers, timeout=15)
    assert r2.status_code == 403, f"Expected 403 on volunteer list holds, got {r2.status_code} {r2.text}"

    r3 = requests.post(
        f"{api_url}/shelters/SH-01/checkin",
        headers=vol_headers,
        json={"hold_id": "H-dummy", "pickup_code": "0000"},
        timeout=15,
    )
    assert r3.status_code == 403, f"Expected 403 on volunteer checkin, got {r3.status_code} {r3.text}"
    print("[PASS] Volunteer role blocked with 403 Forbidden on heartbeat, holds list, and checkin.")

    # 2. Warden heartbeat turns SH-04 VERIFIED
    warden_headers = {"X-Dev-User-Id": "warden-sh04", "X-Dev-Role": "Wardens"}
    r_hb = requests.post(f"{api_url}/shelters/SH-04/heartbeat", headers=warden_headers, timeout=15)
    assert r_hb.status_code == 200, f"Warden heartbeat failed: {r_hb.status_code} {r_hb.text}"
    assert r_hb.json().get("verified_status") == "VERIFIED", r_hb.json()

    r_list = requests.get(f"{api_url}/shelters", timeout=15)
    assert r_list.status_code == 200
    sh04 = next(s for s in r_list.json()["shelters"] if s["shelter_id"] == "SH-04")
    assert sh04["verified_status"] == "VERIFIED", f"Expected SH-04 VERIFIED after heartbeat: {sh04}"
    print("[PASS] Warden heartbeat updated SH-04 to VERIFIED.")

    # 3. Auto-Release Path (15s Demo Timer on F-02)
    r_hold_timer = requests.post(
        f"{api_url}/shelters/SH-01/holds",
        headers={"X-Dev-User-Id": "van-timer", "X-Dev-Role": "Volunteers"},
        json={"bed_ids": ["F-02"], "demo_mode": True},
        timeout=15,
    )
    assert r_hold_timer.status_code == 200, f"Hold F-02 failed: {r_hold_timer.status_code} {r_hold_timer.text}"
    timer_data = r_hold_timer.json()
    timer_hold_id = timer_data["hold_id"]
    assert timer_data.get("execution_arn"), f"Missing execution_arn: {timer_data}"

    r_warden_holds = requests.get(
        f"{api_url}/shelters/SH-01/holds",
        headers={"X-Dev-User-Id": "warden-sh01", "X-Dev-Role": "Wardens"},
        timeout=15,
    )
    assert r_warden_holds.status_code == 200
    listed = next((h for h in r_warden_holds.json()["holds"] if h["hold_id"] == timer_hold_id), None)
    assert listed is not None, f"Timer hold {timer_hold_id} missing from warden holds list"
    assert "pickup_code" not in listed, f"Security leak: pickup_code exposed in warden holds list: {listed}"
    print(f"[PASS] Warden holds list includes {timer_hold_id} with pickup_code stripped.")

    print("Waiting 20s for 15s demo Step Functions timer to warn + auto-release F-02...")
    time.sleep(20)

    r_beds_after = requests.get(f"{api_url}/shelters/SH-01/beds", timeout=15)
    assert r_beds_after.status_code == 200
    f02_after = next(b for b in r_beds_after.json()["beds"] if b["label"] == "F-02")
    assert f02_after["status"] == "AVAILABLE", f"Expected F-02 AVAILABLE after expiry, got {f02_after}"

    r_warden_holds_after = requests.get(
        f"{api_url}/shelters/SH-01/holds",
        headers={"X-Dev-User-Id": "warden-sh01", "X-Dev-Role": "Wardens"},
        timeout=15,
    )
    assert r_warden_holds_after.status_code == 200
    still_listed = [h for h in r_warden_holds_after.json()["holds"] if h["hold_id"] == timer_hold_id]
    assert not still_listed, f"Expired hold {timer_hold_id} still listed as ACTIVE: {still_listed}"
    print(f"[PASS] Auto-release verified: {timer_hold_id} expired and F-02 returned to AVAILABLE.")

    # 4. Check-In + StopExecution Path (15s Demo Timer on S-01)
    r_hold_ci = requests.post(
        f"{api_url}/shelters/SH-01/holds",
        headers={"X-Dev-User-Id": "van-checkin", "X-Dev-Role": "Volunteers"},
        json={"bed_ids": ["S-01"], "demo_mode": True},
        timeout=15,
    )
    assert r_hold_ci.status_code == 200, f"Hold S-01 failed: {r_hold_ci.status_code} {r_hold_ci.text}"
    ci_data = r_hold_ci.json()
    ci_hold_id = ci_data["hold_id"]
    ci_code = ci_data["pickup_code"]

    r_bad_ci = requests.post(
        f"{api_url}/shelters/SH-01/checkin",
        headers={"X-Dev-User-Id": "warden-sh01", "X-Dev-Role": "Wardens"},
        json={"hold_id": ci_hold_id, "pickup_code": "0000" if ci_code != "0000" else "9999"},
        timeout=15,
    )
    assert r_bad_ci.status_code == 400, f"Expected 400 on wrong pickup_code, got {r_bad_ci.status_code} {r_bad_ci.text}"

    r_good_ci = requests.post(
        f"{api_url}/shelters/SH-01/checkin",
        headers={"X-Dev-User-Id": "warden-sh01", "X-Dev-Role": "Wardens"},
        json={"hold_id": ci_hold_id, "pickup_code": ci_code},
        timeout=15,
    )
    assert r_good_ci.status_code == 200, f"Check-in failed: {r_good_ci.status_code} {r_good_ci.text}"
    ci_resp = r_good_ci.json()
    assert ci_resp.get("status") == "CHECKED_IN", ci_resp
    assert ci_resp.get("timer_stopped") is True, f"Expected timer_stopped=True: {ci_resp}"
    print(f"[PASS] Check-in succeeded for {ci_hold_id} with timer_stopped=True.")

    print("Waiting 18s to confirm stopped/stale timer does not revert S-01...")
    time.sleep(18)

    r_beds_final = requests.get(f"{api_url}/shelters/SH-01/beds", timeout=15)
    assert r_beds_final.status_code == 200
    s01_final = next(b for b in r_beds_final.json()["beds"] if b["label"] == "S-01")
    assert s01_final["status"] == "OCCUPIED", f"Expected S-01 to remain OCCUPIED, got {s01_final}"
    print("[PASS] S-01 remained OCCUPIED after 18s; StopExecution & stale-timer guard verified.")


if __name__ == "__main__":
    try:
        main()
    except AssertionError as exc:
        print(f"[FAIL] {exc}", file=sys.stderr)
        sys.exit(1)
