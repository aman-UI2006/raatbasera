"""Pass Gate #3B verification: Cognito JWT authorizer, CORS preflight, RBAC, 2-van race & check-in."""

import argparse
import concurrent.futures
import os
import sys
import threading

import boto3
import requests

REGION = os.environ.get("AWS_REGION", "ap-southeast-2")
STACK_NAME = os.environ.get("STACK_NAME", "raatbasera-stack")
DEMO_PASSWORD = os.environ.get("DEMO_USER_PASSWORD", "RaatBasera#2026")


def resolve_stack_outputs(api_url: str | None, client_id: str | None) -> tuple[str, str]:
    if api_url and client_id:
        return api_url.rstrip("/"), client_id.strip()

    cfn = boto3.client("cloudformation", region_name=REGION)
    resp = cfn.describe_stacks(StackName=STACK_NAME)
    outputs = {o["OutputKey"]: o["OutputValue"] for o in resp["Stacks"][0].get("Outputs", [])}

    resolved_url = (api_url or outputs.get("ApiUrl", "")).rstrip("/")
    resolved_client = (client_id or outputs.get("UserPoolClientId", "")).strip()
    if not resolved_url or not resolved_client:
        raise RuntimeError(f"Missing ApiUrl or UserPoolClientId in stack '{STACK_NAME}' ({REGION})")
    return resolved_url, resolved_client


def authenticate(cognito, client_id: str, email: str, password: str) -> str:
    resp = cognito.initiate_auth(
        ClientId=client_id,
        AuthFlow="USER_PASSWORD_AUTH",
        AuthParameters={"USERNAME": email, "PASSWORD": password},
    )
    return resp["AuthenticationResult"]["IdToken"]


def main() -> None:
    parser = argparse.ArgumentParser(description="RaatBasera Phase 3B Cognito JWT & RBAC verification")
    parser.add_argument("--api-url", help="Base API Gateway URL")
    parser.add_argument("--client-id", help="Cognito UserPoolClientId")
    args = parser.parse_args()

    api_url, client_id = resolve_stack_outputs(args.api_url, args.client_id)
    print(f"Testing API: {api_url}")

    # 1. Public /health without token
    r_health = requests.get(f"{api_url}/health", timeout=15)
    assert r_health.status_code == 200, f"GET /health failed: {r_health.status_code} {r_health.text}"
    print("[PASS] GET /health without token returned 200 OK.")

    # 2. Protected /shelters without token -> 401
    r_unauth = requests.get(f"{api_url}/shelters", timeout=15)
    assert r_unauth.status_code == 401, f"Expected 401 on unauth GET /shelters, got {r_unauth.status_code}"
    print("[PASS] GET /shelters without token returned 401 Unauthorized.")

    # 3. Spoofed X-Dev-Role header without token -> 401
    r_spoof = requests.post(
        f"{api_url}/shelters/SH-04/heartbeat",
        headers={"X-Dev-Role": "Wardens", "X-Dev-User-Id": "warden-spoof"},
        timeout=15,
    )
    assert r_spoof.status_code == 401, f"Expected 401 on spoofed header, got {r_spoof.status_code}"
    print("[PASS] Spoofed X-Dev-Role header without JWT returned 401 Unauthorized.")

    # 4. CORS preflight OPTIONS /shelters -> 200 or 204 (NOT 401)
    r_opt = requests.options(
        f"{api_url}/shelters",
        headers={
            "Origin": "http://localhost:5173",
            "Access-Control-Request-Method": "GET",
            "Access-Control-Request-Headers": "authorization,content-type",
        },
        timeout=15,
    )
    assert r_opt.status_code in (200, 204), f"Expected 200/204 on OPTIONS /shelters, got {r_opt.status_code}"
    print(f"[PASS] OPTIONS /shelters CORS preflight returned {r_opt.status_code} (not blocked by authorizer).")

    # 5. Authenticate all 3 demo users via Cognito USER_PASSWORD_AUTH -> grab IdToken
    cognito = boto3.client("cognito-idp", region_name=REGION)
    vol1_token = authenticate(cognito, client_id, "volunteer-demo@raatbasera.in", DEMO_PASSWORD)
    vol2_token = authenticate(cognito, client_id, "volunteer2-demo@raatbasera.in", DEMO_PASSWORD)
    warden_token = authenticate(cognito, client_id, "warden-demo@raatbasera.in", DEMO_PASSWORD)
    print("[PASS] Authenticated all 3 Cognito demo users (IdTokens retrieved).")

    vol1_headers = {"Authorization": f"Bearer {vol1_token}"}
    vol2_headers = {"Authorization": f"Bearer {vol2_token}"}
    warden_headers = {"Authorization": f"Bearer {warden_token}"}

    # 6. Real JWT RBAC checks
    for label, resp in [
        ("heartbeat", requests.post(f"{api_url}/shelters/SH-04/heartbeat", headers=vol1_headers, timeout=15)),
        ("list holds", requests.get(f"{api_url}/shelters/SH-01/holds", headers=vol1_headers, timeout=15)),
        (
            "checkin",
            requests.post(
                f"{api_url}/shelters/SH-01/checkin",
                headers=vol1_headers,
                json={"hold_id": "H-dummy", "pickup_code": "0000"},
                timeout=15,
            ),
        ),
    ]:
        assert resp.status_code == 403, f"Volunteer {label} expected 403, got {resp.status_code} {resp.text}"

    r_warden_hold = requests.post(
        f"{api_url}/shelters/SH-01/holds",
        headers=warden_headers,
        json={"bed_ids": ["F-02"]},
        timeout=15,
    )
    assert r_warden_hold.status_code == 403, (
        f"Warden POST /holds expected 403, got {r_warden_hold.status_code} {r_warden_hold.text}"
    )

    r_warden_hb = requests.post(f"{api_url}/shelters/SH-04/heartbeat", headers=warden_headers, timeout=15)
    assert r_warden_hb.status_code == 200, f"Warden heartbeat failed: {r_warden_hb.status_code} {r_warden_hb.text}"
    print("[PASS] Real JWT RBAC enforced (Volunteers 403 on warden ops; Wardens 403 on /holds & 200 on /heartbeat).")

    # 7. Authenticated 2-van race + privacy + check-in
    r_beds_pre = requests.get(f"{api_url}/shelters/SH-01/beds", headers=vol1_headers, timeout=15)
    assert r_beds_pre.status_code == 200
    f02_pre = next(b for b in r_beds_pre.json()["beds"] if b["label"] == "F-02")
    assert f02_pre["status"] == "AVAILABLE", (
        f"SH-01 F-02 is {f02_pre['status']}; run scripts/seed_shelters.py first."
    )

    barrier = threading.Barrier(2)

    def attempt_hold(name: str, hdrs: dict[str, str]) -> tuple[str, dict[str, str], int, dict]:
        barrier.wait(timeout=10)
        resp = requests.post(
            f"{api_url}/shelters/SH-01/holds",
            headers=hdrs,
            json={"bed_ids": ["F-02"], "demo_mode": True},
            timeout=15,
        )
        return name, hdrs, resp.status_code, resp.json()

    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        f1 = pool.submit(attempt_hold, "volunteer-demo", vol1_headers)
        f2 = pool.submit(attempt_hold, "volunteer2-demo", vol2_headers)
        results = [f1.result(), f2.result()]

    statuses = sorted(r[2] for r in results)
    assert statuses == [200, 409], f"Expected [200, 409] from race, got {[(r[0], r[2], r[3]) for r in results]}"

    winner_name, winner_hdrs, _, winner_body = next(r for r in results if r[2] == 200)
    loser_name, loser_hdrs, _, loser_body = next(r for r in results if r[2] == 409)
    winner_hold_id = winner_body["hold_id"]
    winner_code = str(winner_body["pickup_code"])
    assert len(winner_code) == 4 and winner_code.isdigit(), winner_body
    assert loser_body.get("code") == "BED_UNAVAILABLE", loser_body

    # Privacy check via real Cognito JWT subs
    f02_loser = next(
        b
        for b in requests.get(f"{api_url}/shelters/SH-01/beds", headers=loser_hdrs, timeout=15).json()["beds"]
        if b["label"] == "F-02"
    )
    assert f02_loser["status"] == "HELD" and f02_loser["is_mine"] is False
    assert f02_loser["pickup_code"] is None and f02_loser["hold_id"] is None

    f02_winner = next(
        b
        for b in requests.get(f"{api_url}/shelters/SH-01/beds", headers=winner_hdrs, timeout=15).json()["beds"]
        if b["label"] == "F-02"
    )
    assert f02_winner["status"] == "HELD" and f02_winner["is_mine"] is True
    assert f02_winner["pickup_code"] == winner_code and f02_winner["hold_id"] == winner_hold_id
    print(f"[PASS] Authenticated race + privacy: winner={winner_name}, loser={loser_name} sees None for secrets.")

    # Warden lists holds (pickup_code stripped) and checks in winner
    r_holds = requests.get(f"{api_url}/shelters/SH-01/holds", headers=warden_headers, timeout=15)
    assert r_holds.status_code == 200
    listed = next((h for h in r_holds.json()["holds"] if h["hold_id"] == winner_hold_id), None)
    assert listed is not None and "pickup_code" not in listed, f"Unexpected hold item: {listed}"

    r_ci = requests.post(
        f"{api_url}/shelters/SH-01/checkin",
        headers=warden_headers,
        json={"hold_id": winner_hold_id, "pickup_code": winner_code},
        timeout=15,
    )
    assert r_ci.status_code == 200, f"Check-in failed: {r_ci.status_code} {r_ci.text}"
    ci_json = r_ci.json()
    assert ci_json.get("status") == "CHECKED_IN" and ci_json.get("timer_stopped") is True, ci_json
    print(f"[PASS] Warden listed {winner_hold_id} (no pickup_code) and checked in (timer_stopped=True).")


if __name__ == "__main__":
    try:
        main()
    except AssertionError as exc:
        print(f"[FAIL] {exc}", file=sys.stderr)
        sys.exit(1)
