# RaatBasera v1 — Real-Time Night Shelter Bed Dispatch (AWS Winter Hacks 2026)

RaatBasera v1 is a serverless bed reservation and shelter coordination system built on AWS (`ap-southeast-2` / Sydney — selected because the account Organization SCP blocks `ap-south-1` and global `s3 ls` while allowing `ap-southeast-2`), preventing double-booking across competing volunteer rescue vans via atomic DynamoDB transactions, Step Functions hold timers, and Cognito role-based access control.

---

## Live Deployment (`ap-southeast-2`)

- **Frontend (AWS Amplify):** https://raatbasera.amplify.app (routes: `/login`, `/map`, `/shelters/:id`, `/war-room`, `/warden`)
- **HTTP API (API Gateway v2):** `https://918rttw6jg.execute-api.ap-southeast-2.amazonaws.com`
- **CloudFormation / SAM Stack:** `raatbasera-stack` (`ap-southeast-2`)
- **DynamoDB Table:** `RaatBaseraTable` (`PAY_PER_REQUEST`, single-table with `GSI1` and `ttl`)
- **Cognito User Pool:** `ap-southeast-2_Otmq83qam` (App Client: `4a5ietofigcdc54on33opkpd29`, groups: `Volunteers`, `Wardens`)
- **Step Functions State Machine:** `RaatBaseraHoldTimer` (`STANDARD`, supports `StopExecution`)
- **SNS Topic:** `RaatBaseraWardenAlerts`

> **Routing Note (Amplify Gen 3):** Prebuilt static SPA shells (`/`, `/login`, `/map`, `/war-room`, `/warden`, `/shelters/SH-01`..`/shelters/SH-06`) return HTTP `200`. Any un-seeded arbitrary deep link outside those prebuilt shells (for example direct HTTP refresh on `/shelters/SH-99`) returns `404` at the Amplify Gen 3 edge, so navigate from `/` via the in-app navigation bar rather than refreshing arbitrary paths directly.

---

## Architecture Overview (8 Core AWS Services)

1. **AWS Amplify:** Hosts the Vite + React + Leaflet frontend (`frontend/`). Real Cognito sign-ins start in client-scoped **`live_unlinked`** mode (real geolocation / manual pin with no synthetic Delhi-NCR shelter feed, because no official municipal/DUSIB API is linked), while an explicit opt-in **`simulation`** mode renders seeded reference fixtures (`SH-01`..`SH-06`) clearly badged as `SIMULATION` without altering Cognito roles or backend RBAC.
2. **Amazon Cognito:** Issues JWTs (`Volunteers` and `Wardens` groups) via `USER_PASSWORD_AUTH`. Self-signup (`SignUp` + `ConfirmSignUp` on `/login`) triggers `PostConfirmationFunction` to provision newly verified accounts strictly into the **`Volunteers`** group only; **`Wardens`** accounts are strictly admin-provisioned.
3. **Amazon API Gateway (HTTP API v2):** Enforces `CognitoAuthorizer` by default; keeps `GET /health` public (`Authorizer: NONE`).
4. **AWS Lambda (Python 3.12):** 3-layer backend (`backend/src/handlers/`, `services/`, `repositories/`) plus `PostConfirmationFunction` across 10 least-privilege functions, including split-screen `volunteer_label` sync (`POST /holds` -> DynamoDB `HOLD#` -> `GET /holds` -> 4s polling + `BroadcastChannel` + Warden incoming-hold banners).
5. **Amazon DynamoDB:** Single-table design (`RaatBaseraTable`) storing `METADATA`, `BED#<label>` (`AVAILABLE` | `HELD` | `OCCUPIED`), and `HOLD#<hold_id>` (`ACTIVE` | `CHECKED_IN` | `EXPIRED`). Available bed counts are always computed dynamically from `BED#` items.
6. **AWS Step Functions (`STANDARD`):** Tracks hold lifecycles (`720s` + `180s` production; `12s` + `3s` demo mode) and is cancelled best-effort on warden check-in via `StopExecution`.
7. **Amazon SNS:** Publishes hold-expiry warnings to wardens without exposing the volunteer's 4-digit `pickup_code`.
8. **Amazon CloudWatch + AWS SAM (`template.yaml`):** Structured logs, Lambda/API Gateway telemetry, and IaC deployment.

### API Surface (7 Endpoints)

| Method & Path | Auth / Role | Purpose |
| --- | --- | --- |
| `GET /health` | Public | Health check returning service, region, table, and UTC timestamp |
| `GET /shelters?lat=&lng=` | Authenticated | Lists shelters with Haversine distance, 2-hour heartbeat freshness (`<= 7200s`), and dynamic bed counts |
| `GET /shelters/{id}/beds` | Authenticated | 12-bed grid (`S-01..04`, `F-01..04`, `G-01..04`); hides other volunteers' `pickup_code`/`hold_id` |
| `POST /shelters/{id}/holds` | `Volunteers` (`403` else) | Atomically holds 1–3 beds via `TransactWriteItems`; `409` returns same-shelter open bed or nearest verified shelter |
| `POST /shelters/{id}/heartbeat` | `Wardens` (`403` else) | Updates `last_verified_at` so shelter remains `VERIFIED` |
| `GET /shelters/{id}/holds` | `Wardens` (`403` else) | Lists `ACTIVE` holds sorted by `expires_at` (with `pickup_code` stripped) |
| `POST /shelters/{id}/checkin` | `Wardens` (`403` else) | Verifies 4-digit `pickup_code`, marks hold `CHECKED_IN` + beds `OCCUPIED` atomically, stops Step Functions timer |

---

## Concurrency Stress Test & CloudWatch Metrics (`ap-southeast-2`)

Tested against live `POST /shelters/SH-01/holds` targeting single bed `F-02` (`demo_mode=True`) after patching `atomic_create_hold` in `backend/src/repositories/shelter_repo.py` with bounded jittered retries on DynamoDB `TransactionConflict` / `TransactionConflictException`.

### Bounded Burst Run (`2026-12-18T15:23 UTC` / `20:53 IST`)

Command:
```powershell
python scripts/stress_test.py --requests 50 --concurrency 8
```

- **Account Concurrency Note:** This AWS sandbox account has `ConcurrentExecutions = 10` (`UnreservedConcurrentExecutions = 10`), so `--concurrency 8` stays inside the Lambda account quota while exercising multi-thread barrier contention on a single bed row.

#### Client Results (`scripts/stress_test.py`)

| Metric | Observed Value |
| --- | --- |
| Elapsed Time | `9.70s` (`5.2 req/s`) |
| `200 OK` (locks granted) | `1` |
| `409 Conflict` (contention / fallback) | `49` |
| `429 Throttles` / `401 Unauthorized` | `0` / `0` |
| `5xx` Server Errors | `0` |
| End-to-End Latency (`min` / `median` / `p95` / `max`) | `601 ms` / `1138 ms` / `3829 ms` / `3963 ms` |
| DynamoDB `ACTIVE HOLD#` for `SH-01/F-02` | `1` (`H-5e9a6567`, `BED#F-02` = `HELD`) |

#### CloudWatch Metrics (`15:23 UTC` 1-minute bucket, `ap-southeast-2`)

| Resource | Metric | Observed Value |
| --- | --- | --- |
| `HoldBedsFunction` (`raatbasera-stack-HoldBedsFunction-yzuiz5LQ5ELY`) | `Invocations` | `50` |
| `HoldBedsFunction` | `Errors` | `0` |
| `HoldBedsFunction` | `Throttles` | `0` |
| `HoldBedsFunction` (includes post-deploy cold-start wave) | `Duration` (`p50` / `p95` / `p99`) | `303 ms` / `1574 ms` / `1623 ms` |
| `RaatBaseraHttpApi` (`918rttw6jg`) | `Count` (1 pre-flight `GET /beds` + 50 `POST /holds`) | `51` |
| `RaatBaseraHttpApi` | `4xx` | `49` |
| `RaatBaseraHttpApi` | `5xx` | `0` |

> **Baseline Verified After Test:** `python scripts/seed_shelters.py` restored all 6 shelters / 72 beds, and `GET /shelters` returned HTTP `200` with `SH-01 (7/12 VERIFIED)`, `SH-02 (8/12 VERIFIED)`, `SH-03 (9/12 VERIFIED)`, `SH-04 (6/12 UNVERIFIED)`, `SH-05 (5/12 UNVERIFIED)`, and `SH-06 (0/12 FULL)`.

## CloudWatch Proof (`ap-southeast-2`)

| Lambda (`HoldBedsFunction`) | API Gateway (`RaatBaseraHttpApi` / `918rttw6jg`) |
| :---: | :---: |
| ![HoldBedsFunction CloudWatch p99 metrics](docs/cloudwatch-lambda.png) | ![API Gateway 918rttw6jg 4xx/Count/5xx metrics](docs/cloudwatch-apigw.png) |

- **Region & statistic:** `ap-southeast-2`, `p99` on Lambda duration (do not label as `Average` or `<80ms`).
- **Post-fix `15:23 UTC` stress-test outcome:** `200 = 1`, `409 = 49`, `5xx = 0`, `ACTIVE HOLD# = 1`.

---

## Key Operational Scripts (`scripts/`)

- `scripts/seed_shelters.py` — Clears `SH-01..SH-06` partitions and seeds 6 Delhi-NCR shelters × 12 beds (`72` `BED#` items).
- `scripts/create_demo_users.py` — Provisions sandbox Cognito accounts (`Volunteers` & `Wardens`).
- `scripts/test_phase3a.py` / `scripts/test_phase3b.py` — End-to-end verification for Step Functions, SNS alerts, Cognito JWTs, RBAC `403` guards, and privacy filtering.
- `scripts/stress_test.py` — Configurable authenticated concurrency test (`--requests`, `--concurrency`, `--shelter`, `--bed`).

---

## Scope Boundaries (Deferred / Absent in v1)

The following items from earlier architectural sketches are intentionally deferred to v2 / absent from the deployed stack:
- `IDEMP#<req_key>` client idempotency keys and DynamoDB Streams
- Amazon Verified Permissions (Cedar), AWS AppSync Events, Strands Agents, and Amazon Transcribe
- Partial check-in, walk-in / maintenance / check-out toggles, Tier-2 overflow, and continuous `watchPosition` GPS tracking
