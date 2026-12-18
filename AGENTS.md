# RaatBasera v1 — Frozen Engineering Specification (AWS Winter Hacks 2026)

1. **8 Core AWS Services ONLY (`ap-southeast-2`):** AWS Amplify, Amazon Cognito (`Volunteers` & `Wardens` groups), API Gateway (HTTP API + JWT Authorizer; `GET /health` public), AWS Lambda (Python 3.12), Amazon DynamoDB (`RaatBaseraTable`, `PAY_PER_REQUEST`, single-table), AWS Step Functions (`Standard` workflow — 12m/15m prod, 12s/3s demo, supports `StopExecution`), Amazon SNS (warning email), Amazon CloudWatch + AWS SAM (`template.yaml`).
2. **Single-Table Data Model (3 item types ONLY, zero-drift):**
   - `PK=SHELTER#<id>`, `SK=METADATA` (`GSI1PK=STATUS#SHELTER`, `GSI1SK=SHELTER#<id>`, `name`, `lat`, `lng`, `warden_id`, `last_verified_at`). NEVER store `available_beds` on `METADATA`; compute dynamically from `BED#` rows.
   - `PK=SHELTER#<id>`, `SK=BED#<label>` (12 beds/shelter: `S-01..S-04` Senior, `F-01..F-04` Family, `G-01..G-04` General; `zone`, `label`, `status`, `hold_id`, `hold_expires_at`).
   - `PK=SHELTER#<id>`, `SK=HOLD#<hold_id>` (`bed_ids`, `volunteer_id`, `pickup_code`, `status`, `expires_at`, `execution_arn`).
   - Strict 3-State Machine: `BED#` (`AVAILABLE` | `HELD` | `OCCUPIED`), `HOLD#` (`ACTIVE` | `CHECKED_IN` | `EXPIRED`).
3. **Frozen 7-Endpoint API Surface:**
   - `GET /health` (public)
   - `GET /shelters?lat=&lng=` (auth; Haversine in Python `math`, freshness `<= 7200s`, dynamic bed counts)
   - `GET /shelters/{id}/beds` (auth; 12-bed grid, privacy-filtered: hide other users' `pickup_code`/`hold_id`)
   - `POST /shelters/{id}/holds` (Volunteers, max 3 beds; atomic `TransactWriteItems` on `BED#` + `HOLD#` + `METADATA` freshness `ConditionCheck`; `409` returns same-shelter open bed or nearest verified shelter; starts Step Functions)
   - `POST /shelters/{id}/heartbeat` (Wardens only, `403` else)
   - `GET /shelters/{id}/holds` (Wardens only, `403` else; lists `ACTIVE` bookings sorted by `expires_at`, strips `pickup_code`)
   - `POST /shelters/{id}/checkin` (Wardens only, `403` else; verifies 4-digit code, checks in entire booking atomically, best-effort `StopExecution`)
4. **3-Layer Backend:** `handlers/` (thin HTTP/JWT), `services/` (business rules), `repositories/` (all `boto3` DynamoDB calls using `Decimal`/`int`, never raw Python `float`).
5. **Frontend (Simple Symbolic First, Skin-Swappable Later):** Exact 5 routes (`/login`, `/map`, `/shelters/:id`, `/war-room`, `/warden`). Leaflet + CARTO tiles (`VITE_MAP_TILE_URL` env-overridable) + attribution. Delhi-NCR presets + 1-shot `Use My Location` button (fallback to Delhi-NCR if denied or >50 km). Strict separation: `src/api/`, `src/hooks/`, `src/config/theme.css` (CSS variables for all colors/radii), `src/config/statusMap.js` (labels + symbols `○/◔/●`), `src/config/mapConfig.js`, and max 5 thin primitives in `src/components/ui/`. No dark-neon AI-slop, no `backdrop-blur`, no glowing shadows, no emojis.
6. **Deferred to v2 (DO NOT BUILD):** Partial check-in, Walk-in/Maintenance/Check-out toggles, Tier-2 overflow, `IDEMP#<req_key>`, DynamoDB Streams, Cedar, AppSync Events, Strands Agents, Transcribe. *(Active exceptions in v1: Volunteer-only OTP self-signup via `PostConfirmationFunction` with pool-scoped `cognito-idp:AdminAddUserToGroup` for `Volunteers` in `ap-southeast-2` while `Wardens` remain admin-provisioned; optional user-toggled `watchPosition` patrol tracking on `/map` stopped cleanly on unmount/override.)*
7. **Fast Learning Rule:** After EVERY completed phase, provide a concise 4-bullet "60-Second Micro-Lesson" covering: (a) AWS services touched, (b) IAM permissions used & why, (c) key system-design concept applied, (d) exact Pass Gate command to verify.
