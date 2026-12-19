import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  checkInHold,
  clearTelemetryLog,
  createHold,
  getShelterBeds,
  getShelters,
  getTelemetryLog,
  subscribeSyncEvents,
  subscribeTelemetry,
} from "../api/client.js";
import { signInDemoAccount } from "../api/cognitoAuth.js";
import Banner from "../components/ui/Banner.jsx";
import Button from "../components/ui/Button.jsx";
import Card from "../components/ui/Card.jsx";
import StatusTag from "../components/ui/StatusTag.jsx";
import PageGuideBar from "../components/PageGuideBar.jsx";
import { formatHeartbeatAge } from "../config/statusMap.js";
import { useAuth } from "../hooks/useAuth.js";
import { usePolling } from "../hooks/usePolling.js";
import { formatCountdown, useServerCountdown } from "../hooks/useServerCountdown.js";

function VanOutcomePanel({
  title,
  outcome,
  beds,
  currentShelterId,
  privacyCheck,
  wardenToken,
  showWardenActions = true,
  onCheckedIn,
  onClaimFallback,
  onNavigateShelter,
}) {
  const isWinner = outcome?.status === 200;
  const racedBedId = outcome?.racedBedId || outcome?.data?.bed_ids?.[0] || "";
  const racedShelterId = outcome?.racedShelterId || outcome?.data?.shelter_id || currentShelterId;
  const racedLiveBed =
    racedBedId && racedShelterId === currentShelterId
      ? beds.find((b) => b.label === racedBedId) || null
      : null;
  const canCheckIn = Boolean(
    showWardenActions &&
      isWinner &&
      wardenToken &&
      racedLiveBed &&
      racedLiveBed.status === "HELD" &&
      racedLiveBed.hold_id === outcome?.data?.hold_id
  );
  const remainingSec = useServerCountdown(isWinner ? outcome.data.expires_at : 0);
  const [checkingIn, setCheckingIn] = useState(false);
  const [checkedInInfo, setCheckedInInfo] = useState(null);
  const [checkInErr, setCheckInErr] = useState("");

  useEffect(() => {
    setCheckedInInfo(null);
    setCheckInErr("");
  }, [outcome]);

  const handleWardenCheckIn = async () => {
    if (!wardenToken || !isWinner) return;
    setCheckingIn(true);
    setCheckInErr("");
    try {
      const res = await checkInHold(
        racedShelterId,
        { hold_id: outcome.data.hold_id, pickup_code: outcome.data.pickup_code },
        { token: wardenToken, note: "War Room warden check-in" }
      );
      setCheckedInInfo(res);
      onCheckedIn?.();
    } catch (err) {
      setCheckInErr(err.message || "Check-in failed");
    } finally {
      setCheckingIn(false);
    }
  };

  return (
    <Card
      title={title}
      actions={
        outcome ? (
          <StatusTag
            status={isWinner ? "VERIFIED" : "FULL"}
            text={isWinner ? "200 OK — WINNER" : `${outcome.status} CONFLICT`}
          />
        ) : (
          <StatusTag status="UNVERIFIED" text="Ready" />
        )
      }
    >
      {!outcome && (
        <p className="rb-muted" style={{ margin: 0 }}>
          Click &ldquo;Fire Same-Millisecond Race&rdquo; to dispatch concurrent hold requests.
        </p>
      )}

      {outcome && isWinner && (
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <div className="rb-row" style={{ justifyContent: "space-between" }}>
            <div>
              <div className="rb-eyebrow">Hold ID</div>
              <div className="rb-mono rb-tabular">
                <strong>{outcome.data.hold_id}</strong>
              </div>
            </div>
            <div>
              <div className="rb-eyebrow" style={{ marginBottom: "2px" }}>
                Pickup Code
              </div>
              <div className="rb-code-box" style={{ fontSize: "20px", padding: "4px 10px" }}>
                {outcome.data.pickup_code}
              </div>
            </div>
            <div>
              <div className="rb-eyebrow">Server Countdown</div>
              <div className="rb-mono rb-tabular" style={{ fontSize: "16px", fontWeight: 700 }}>
                {checkedInInfo
                  ? "CHECKED_IN"
                  : remainingSec > 0
                  ? formatCountdown(remainingSec)
                  : "00:00 (Expired)"}
              </div>
            </div>
          </div>

          {racedLiveBed && (
            <div className="rb-row" style={{ fontSize: "12px" }}>
              <span>Live DynamoDB Bed State ({racedBedId}):</span>
              <StatusTag status={racedLiveBed.status} />
            </div>
          )}

          {checkInErr && (
            <Banner tone="danger" title="Check-In Error">
              {checkInErr}
            </Banner>
          )}

          {checkedInInfo ? (
            <Banner tone="success" title="Checked In via Warden JWT">
              Status: <strong>{checkedInInfo.status}</strong> | StopExecution:{" "}
              <strong>{String(checkedInInfo.timer_stopped)}</strong>
            </Banner>
          ) : showWardenActions ? (
            <div className="rb-row">
              <Button
                variant="primary"
                size="sm"
                disabled={checkingIn || !canCheckIn}
                onClick={handleWardenCheckIn}
              >
                {checkingIn ? "Checking In..." : "Check In as Warden"}
              </Button>
              <span className="rb-muted" style={{ fontSize: "12px" }}>
                Or wait 15s to watch Step Functions auto-release back to ○ AVAILABLE.
              </span>
            </div>
          ) : (
            <div className="rb-muted" style={{ fontSize: "12px" }}>
              Handoff required: share Hold ID <strong className="rb-mono">{outcome.data.hold_id}</strong> &amp; code{" "}
              <strong className="rb-mono">{outcome.data.pickup_code}</strong> with a shelter Warden (only a{" "}
              <strong>Wardens</strong> account can run <code>POST /checkin</code>).
            </div>
          )}
        </div>
      )}

      {outcome && !isWinner && (
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <Banner tone="warning" title={`Rejected (${outcome.data?.code || outcome.status})`}>
            <div>{outcome.data?.error || outcome.message}</div>
          </Banner>

          {outcome.data?.fallback_type === "SAME_SHELTER_BED" && outcome.data?.fallback && (
            <div className="rb-row" style={{ justifyContent: "space-between" }}>
              <span style={{ fontSize: "12px" }}>
                Fallback ({outcome.data.fallback.zone}):{" "}
                <strong className="rb-mono">{outcome.data.fallback.suggested_bed}</strong>
              </span>
              <Button
                size="sm"
                variant="primary"
                onClick={() => onClaimFallback?.(outcome.data.fallback.suggested_bed)}
              >
                Claim {outcome.data.fallback.suggested_bed}
              </Button>
            </div>
          )}

          {outcome.data?.fallback_type === "NEAREST_SHELTER" && outcome.data?.fallback && (
            <div className="rb-row" style={{ justifyContent: "space-between" }}>
              <span style={{ fontSize: "12px" }}>
                Nearest verified shelter:{" "}
                <strong>
                  {outcome.data.fallback.shelter_id} ({outcome.data.fallback.available_beds} open)
                </strong>
              </span>
              <Button
                size="sm"
                variant="primary"
                onClick={() => onNavigateShelter?.(outcome.data.fallback.shelter_id)}
              >
                Open {outcome.data.fallback.shelter_id}
              </Button>
            </div>
          )}

          {privacyCheck && (
            <Banner tone="info" title="Privacy Verification (Loser GET /beds)">
              <span className="rb-mono" style={{ fontSize: "12px" }}>
                {privacyCheck.label}: status={privacyCheck.status}, is_mine={String(privacyCheck.is_mine)},
                pickup_code={String(privacyCheck.pickup_code)}, hold_id={String(privacyCheck.hold_id)}
              </span>
            </Banner>
          )}
        </div>
      )}
    </Card>
  );
}

export default function WarRoomPage() {
  const navigate = useNavigate();
  const {
    authMode,
    idToken,
    isVolunteer,
    user,
    isLiveUnlinked,
    isSimulationMode,
    enterSimulationMode,
    exitSimulationMode,
  } = useAuth();
  const isSandbox = authMode === "sandbox";

  const [vans, setVans] = useState(null);
  const [initBusy, setInitBusy] = useState(false);
  const [initErr, setInitErr] = useState("");
  const initSeqRef = useRef(0);

  const [shelters, setShelters] = useState([]);
  const [selectedShelterId, setSelectedShelterId] = useState("SH-01");
  const [selectedBed, setSelectedBed] = useState("F-02");
  const [demoMode, setDemoMode] = useState(true);

  const [racing, setRacing] = useState(false);
  const [van1Outcome, setVan1Outcome] = useState(null);
  const [van2Outcome, setVan2Outcome] = useState(null);
  const [privacyInfo, setPrivacyInfo] = useState({ vanKey: null, bed: null });

  const [telemetry, setTelemetry] = useState(() => getTelemetryLog());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    const unsubscribe = subscribeTelemetry((entries) => setTelemetry(entries));
    return () => {
      mountedRef.current = false;
      unsubscribe();
    };
  }, []);

  const initializeVans = useCallback(async () => {
    if (!isSandbox) return;
    const reqId = ++initSeqRef.current;
    setInitBusy(true);
    setInitErr("");
    try {
      const [van1, van2, warden] = await Promise.all([
        signInDemoAccount("volunteer1"),
        signInDemoAccount("volunteer2"),
        signInDemoAccount("warden"),
      ]);
      if (reqId !== initSeqRef.current) return;
      setVans({ van1, van2, warden });
      setInitBusy(false);

      const listRes = await getShelters({ token: van1.idToken, note: "War Room load shelters" });
      if (reqId !== initSeqRef.current) return;
      const verified = (listRes.shelters || []).filter((s) => s.verified_status === "VERIFIED");
      setShelters(verified);
      if (verified.length > 0 && !verified.some((s) => s.shelter_id === "SH-01")) {
        setSelectedShelterId(verified[0].shelter_id);
      }
    } catch (err) {
      if (reqId === initSeqRef.current) {
        setInitErr(err.message || "Failed to initialize Cognito sandbox vans");
      }
    } finally {
      if (reqId === initSeqRef.current) {
        setInitBusy(false);
      }
    }
  }, [isSandbox]);

  useEffect(() => {
    if (isSandbox) {
      initializeVans();
      return undefined;
    }
    if (!idToken || isLiveUnlinked) return undefined;
    const controller = new AbortController();
    setVans(null);
    setInitBusy(false);
    setInitErr("");
    getShelters({ token: idToken, note: "War Room load shelters", signal: controller.signal })
      .then((listRes) => {
        if (controller.signal.aborted) return;
        const verified = (listRes.shelters || []).filter((s) => s.verified_status === "VERIFIED");
        setShelters(verified);
        if (verified.length > 0 && !verified.some((s) => s.shelter_id === "SH-01")) {
          setSelectedShelterId(verified[0].shelter_id);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted && err?.name !== "AbortError") {
          setInitErr(err.message || "Failed to load shelters");
        }
      });
    return () => {
      controller.abort();
    };
  }, [idToken, initializeVans, isLiveUnlinked, isSandbox]);

  const activePollToken = isSandbox ? vans?.warden?.idToken || vans?.van1?.idToken : idToken;

  const fetchSelectedBeds = useCallback(
    ({ signal } = {}) =>
      getShelterBeds(selectedShelterId, {
        token: activePollToken,
        note: `War Room poll ${selectedShelterId}`,
        signal,
      }),
    [activePollToken, selectedShelterId]
  );

  const { data: bedsData, refreshNow: refreshBeds } = usePolling(fetchSelectedBeds, {
    intervalMs: 4000,
    enabled: Boolean(activePollToken && selectedShelterId && !isLiveUnlinked),
  });

  useEffect(() => {
    if (!selectedShelterId || isLiveUnlinked) return undefined;
    return subscribeSyncEvents((evt) => {
      if (evt.shelterId === selectedShelterId) {
        refreshBeds();
      }
    });
  }, [isLiveUnlinked, refreshBeds, selectedShelterId]);

  const beds = bedsData?.beds || [];
  const availableBeds = beds.filter((b) => b.status === "AVAILABLE");

  useEffect(() => {
    if (!availableBeds.length) return;
    if (!availableBeds.some((b) => b.label === selectedBed)) {
      const f02 = availableBeds.find((b) => b.label === "F-02");
      setSelectedBed(f02 ? "F-02" : availableBeds[0].label);
    }
  }, [availableBeds, selectedBed]);

  const runSingleHold = async (vanKey, bedLabel) => {
    const token = isSandbox ? vans?.[vanKey]?.idToken : idToken;
    const volunteerLabel = isSandbox
      ? vanKey === "van1"
        ? "Patrol Van #1"
        : "Patrol Van #2"
      : user?.email?.split("@")[0] || "Volunteer";
    const note = isSandbox
      ? vanKey === "van1"
        ? "Van #1 Race"
        : "Van #2 Race"
      : vanKey === "van1"
      ? "Own-Session Race #1"
      : "Own-Session Race #2";
    const racedShelterId = selectedShelterId;
    try {
      const data = await createHold(
        racedShelterId,
        { bed_ids: [bedLabel], demo_mode: demoMode, volunteer_label: volunteerLabel },
        { token, note }
      );
      return { status: 200, data, racedBedId: bedLabel, racedShelterId };
    } catch (err) {
      return {
        status: err.status || 500,
        data: err.data || {},
        message: err.message,
        racedBedId: bedLabel,
        racedShelterId,
      };
    }
  };

  const fireRace = async () => {
    if (!selectedBed) return;
    if (isSandbox && !vans) return;
    if (!isSandbox && (!idToken || !isVolunteer)) return;

    setRacing(true);
    setVan1Outcome(null);
    setVan2Outcome(null);
    setPrivacyInfo({ vanKey: null, bed: null });

    const [res1, res2] = await Promise.all([
      runSingleHold("van1", selectedBed),
      runSingleHold("van2", selectedBed),
    ]);
    if (!mountedRef.current) return;

    setVan1Outcome(res1);
    setVan2Outcome(res2);

    if (isSandbox) {
      const loserKey = res1.status === 409 ? "van1" : res2.status === 409 ? "van2" : null;
      if (loserKey) {
        try {
          const loserGrid = await getShelterBeds(selectedShelterId, {
            token: vans[loserKey].idToken,
            note: `${loserKey === "van1" ? "Van #1" : "Van #2"} privacy check`,
          });
          if (!mountedRef.current) return;
          const targetBedState = loserGrid.beds.find((b) => b.label === selectedBed) || null;
          setPrivacyInfo({ vanKey: loserKey, bed: targetBedState });
        } catch {
          // telemetry already records any error
        }
      }
    }

    await refreshBeds();
    if (mountedRef.current) {
      setRacing(false);
    }
  };

  const handleFallbackClaim = async (vanKey, fallbackBed) => {
    const res = await runSingleHold(vanKey, fallbackBed);
    if (!mountedRef.current) return;
    if (vanKey === "van1") setVan1Outcome(res);
    else setVan2Outcome(res);
    await refreshBeds();
  };

  const liveTargetBed = beds.find((b) => b.label === selectedBed) || null;
  const activeShelter = bedsData?.shelter || null;

  return (
    <>
      {authMode === "real" && isSimulationMode && (
        <Banner
          tone="warning"
          title="SIMULATION — Seeded Reference Fixtures Only"
          action={
            <Button size="sm" onClick={exitSimulationMode}>
              Exit Simulation
            </Button>
          }
        >
          Testing contention against seeded reference shelters (SH-01..SH-06) using your own Cognito
          session — no demo JWTs or Warden escalation enabled.
        </Banner>
      )}

      {isLiveUnlinked ? (
        <Card
          title="Contention & Telemetry — Unlinked Mode"
          subtitle="No municipal shelter feeds are linked to your account yet"
          actions={
            <Link className="rb-btn rb-btn-sm" to="/map" state={{ from: "/war-room" }}>
              Back to Map
            </Link>
          }
        >
          <Banner
            tone="warning"
            title="Prototype Notice — Unlinked Real Map"
            action={
              <Button size="sm" variant="primary" onClick={enterSimulationMode}>
                Switch to Simulation Mode
              </Button>
            }
          >
            No official Rain Baseras or municipal shelter feeds are linked to your account yet. Switch
            to <strong>Simulation Mode</strong> to run own-session 409 contention tests on seeded
            reference fixtures.
          </Banner>
        </Card>
      ) : (
        <>
          <PageGuideBar
            title="War Room Guide"
            routeSlug="war-room"
            guideSteps={[
              {
                caption:
                  "4-step lock flow: Patrol Van POST /holds -> API Gateway JWT -> DynamoDB TransactWriteItems -> Step Functions timer.",
                spokenText:
                  "Welcome to the Concurrency War Room. Every bed hold travels through API Gateway with a secure session token, runs an atomic DynamoDB transaction, and starts a Step Functions countdown timer.",
                hinglishText:
                  "Concurrency War Room mein swagat hai. Har bed request secure session token ke saath API Gateway se hokar atomic DynamoDB lock karti hai aur Step Functions timer start karti hai.",
              },
              isSandbox
                ? {
                    caption:
                      "Click Fire Same-Millisecond Race (Van #1 vs Van #2) so one van locks 200 OK while the rival gets 409 Conflict + fallback.",
                    spokenText:
                      "Click Fire Same-Millisecond Race to dispatch Van One and Van Two for the exact same bed at the exact same instant. Only one van wins a two hundred lock, while the rival gets a four-oh-nine conflict with an automatic fallback suggestion.",
                    hinglishText:
                      "Fire Same-Millisecond Race par click karein—Van One aur Van Two ek hi second mein ek bed mangengi. Sirf ek jeetegi two hundred OK ke saath, aur doosri ko char-sau-nau conflict aur fallback suggestion milega.",
                  }
                : {
                    caption:
                      "Click Test Own-Session 409 Contention to send 2 parallel POST /holds with your JWT and compare 200 vs 409.",
                    spokenText:
                      "Click Test Own-Session Contention to send two parallel hold requests with your secure session token and watch one succeed while the other returns a four-oh-nine conflict.",
                    hinglishText:
                      "Test Own-Session Contention par click karke apne session token se do parallel hold requests bhejiye aur two hundred versus char-sau-nau conflict live dekhiye.",
                  },
              {
                caption:
                  "Review Live AWS Telemetry Log below for real HTTP statuses and round-trip millisecond latency.",
                spokenText:
                  "Check the Live AWS Telemetry Log below to inspect real HTTP status codes and measured round-trip latency in milliseconds.",
                hinglishText:
                  "Neeche Live AWS Telemetry Log mein har real request ka HTTP status aur millisecond latency check kar sakte hain.",
              },
            ]}
          />
          <Card
            className="rb-block-grid rb-enter rb-enter--1"
            title={
              isSandbox
                ? "Concurrency Race-Condition War Room"
                : `${isSimulationMode ? "[SIMULATION] " : ""}Own-Session Contention & Live Telemetry`
            }
            subtitle={
              isSandbox
                ? "Fires two real Cognito Volunteer JWTs simultaneously against DynamoDB TransactWriteItems"
                : "Uses your authenticated Cognito session only — no demo credentials or Warden impersonation"
            }
            actions={
              <div className="rb-row">
                {isSandbox && (
                  <Button size="sm" onClick={initializeVans} disabled={initBusy}>
                    {initBusy
                      ? "Authenticating..."
                      : vans
                      ? "Re-initialize Vans"
                      : "Initialize Sandbox Vans"}
                  </Button>
                )}
                <Link className="rb-btn rb-btn-sm" to="/map" state={{ from: "/war-room" }}>
                  Back to Map
                </Link>
              </div>
            }
          >
        {initErr && (
          <div style={{ marginBottom: "12px" }}>
            <Banner tone="danger" title="Cognito Initialization Error">
              {initErr}
            </Banner>
          </div>
        )}

        <div
          style={{
            marginBottom: "14px",
            border: "1px solid var(--border)",
            borderRadius: "var(--radius-sm)",
            background: "var(--bg-page)",
            padding: "8px",
          }}
        >
          <img
            src="/visuals/rb-flow.svg"
            alt="RaatBasera serverless concurrency lock flow: Patrol Van -> HTTP API + Lambda -> DynamoDB Lock -> Step Functions + Warden"
            style={{ width: "100%", height: "auto", maxHeight: "108px", display: "block" }}
          />
        </div>

        <div className="rb-row" style={{ justifyContent: "space-between", marginBottom: "12px" }}>
          <div className="rb-row">
            <div className="rb-field">
              <label className="rb-label" htmlFor="wr-shelter">
                Verified Shelter
              </label>
              <select
                id="wr-shelter"
                className="rb-select"
                value={selectedShelterId}
                onChange={(e) => {
                  setSelectedShelterId(e.target.value);
                  setVan1Outcome(null);
                  setVan2Outcome(null);
                  setPrivacyInfo({ vanKey: null, bed: null });
                }}
              >
                {shelters.length === 0 ? (
                  <option value="SH-01">SH-01</option>
                ) : (
                  shelters.map((s) => (
                    <option key={s.shelter_id} value={s.shelter_id}>
                      {s.shelter_id} — {s.name} ({s.available_beds} open)
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="rb-field">
              <label className="rb-label" htmlFor="wr-bed">
                Target Bed
              </label>
              <select
                id="wr-bed"
                className="rb-select"
                value={selectedBed}
                onChange={(e) => setSelectedBed(e.target.value)}
              >
                {availableBeds.length === 0 ? (
                  <option value="">No AVAILABLE beds</option>
                ) : (
                  availableBeds.map((b) => (
                    <option key={b.label} value={b.label}>
                      {b.label} ({b.zone})
                    </option>
                  ))
                )}
              </select>
            </div>

            <label className="rb-row" style={{ marginTop: "18px", cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={demoMode}
                onChange={(e) => setDemoMode(e.target.checked)}
              />
              <span>15s Demo Timer</span>
            </label>
          </div>

          {(isSandbox || isVolunteer) && (
            <Button
              variant="primary"
              disabled={
                (isSandbox ? !vans : !idToken || !isVolunteer) ||
                !selectedBed ||
                availableBeds.length === 0 ||
                racing
              }
              onClick={fireRace}
            >
              {racing
                ? "Firing Simultaneous Hold..."
                : isSandbox
                ? "Fire Same-Millisecond Race (Van #1 vs Van #2)"
                : "Test Own-Session 409 Contention (2 Parallel POST /holds)"}
            </Button>
          )}
        </div>

        <div className="rb-row" style={{ fontSize: "12px", flexWrap: "wrap" }}>
          {isSandbox ? (
            <div className="rb-row" style={{ flexWrap: "wrap" }}>
              <StatusTag status="SIMULATION" text="SIMULATION SANDBOX" />
              <StatusTag
                status={vans ? "VERIFIED" : "UNVERIFIED"}
                text={vans ? "3 Cognito JWTs Ready (Van #1, Van #2, Warden)" : "Initializing Cognito JWTs..."}
              />
            </div>
          ) : (
            <div className="rb-row" style={{ flexWrap: "wrap" }}>
              {isSimulationMode && <StatusTag status="SIMULATION" text="SIMULATION" />}
              <StatusTag
                status={idToken ? "VERIFIED" : "UNVERIFIED"}
                text={`Real Session Telemetry (${user?.email || "Authenticated"} — ${
                  user?.groups?.join(", ") || "No group"
                })`}
              />
            </div>
          )}
          {activeShelter && (
            <span className="rb-muted rb-tabular">
              {activeShelter.shelter_id}:{" "}
              <strong>
                {activeShelter.available_beds}/{activeShelter.total_beds} open
              </strong>{" "}
              (heartbeat {formatHeartbeatAge(activeShelter.last_verified_at)})
            </span>
          )}
          {liveTargetBed && (
            <span className="rb-muted">
              Selected bed <strong className="rb-mono">{liveTargetBed.label}</strong> is currently{" "}
              <strong>{liveTargetBed.status}</strong>
            </span>
          )}
        </div>
      </Card>

      {!isSandbox && !isVolunteer ? (
        <Card title="Read-Only Shelter Bed Snapshot" subtitle="Only Volunteers accounts can dispatch holds">
          <div className="rb-row" style={{ flexWrap: "wrap" }}>
            {beds.map((b) => (
              <StatusTag
                key={b.label}
                status={b.status}
                text={`${b.label}: ${b.status}`}
              />
            ))}
          </div>
        </Card>
      ) : (
        <div className="rb-grid-2">
          <VanOutcomePanel
            title={
              isSandbox
                ? "Van #1 (volunteer-demo@raatbasera.in)"
                : `Request #1 (${user?.email || "Your Session"})`
            }
            outcome={van1Outcome}
            beds={beds}
            currentShelterId={selectedShelterId}
            privacyCheck={isSandbox && privacyInfo.vanKey === "van1" ? privacyInfo.bed : null}
            wardenToken={isSandbox ? vans?.warden?.idToken : null}
            showWardenActions={isSandbox}
            onCheckedIn={refreshBeds}
            onClaimFallback={(bed) => handleFallbackClaim("van1", bed)}
            onNavigateShelter={(sid) =>
              navigate(`/shelters/${sid}`, { state: { from: "/war-room" } })
            }
          />

          <VanOutcomePanel
            title={
              isSandbox
                ? "Van #2 (volunteer2-demo@raatbasera.in)"
                : `Request #2 (${user?.email || "Your Session"})`
            }
            outcome={van2Outcome}
            beds={beds}
            currentShelterId={selectedShelterId}
            privacyCheck={isSandbox && privacyInfo.vanKey === "van2" ? privacyInfo.bed : null}
            wardenToken={isSandbox ? vans?.warden?.idToken : null}
            showWardenActions={isSandbox}
            onCheckedIn={refreshBeds}
            onClaimFallback={(bed) => handleFallbackClaim("van2", bed)}
            onNavigateShelter={(sid) =>
              navigate(`/shelters/${sid}`, { state: { from: "/war-room" } })
            }
          />
        </div>
      )}
        </>
      )}

      <Card
        className="rb-enter rb-enter--2"
        title="Live AWS Telemetry Log"
        subtitle="Measured client-to-API Gateway-to-DynamoDB round-trip latency"
        actions={
          <Button size="sm" onClick={clearTelemetryLog}>
            Clear Log
          </Button>
        }
      >
        <div className="rb-table-wrap">
          <table className="rb-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Method</th>
                <th>Endpoint</th>
                <th>Status</th>
                <th>Latency</th>
                <th>Context</th>
              </tr>
            </thead>
            <tbody>
              {telemetry.length === 0 ? (
                <tr>
                  <td colSpan="6" className="rb-muted">
                    No API calls recorded yet.
                  </td>
                </tr>
              ) : (
                telemetry.map((row) => (
                  <tr key={row.id}>
                    <td className="rb-mono rb-tabular">{row.timestamp}</td>
                    <td className="rb-mono">{row.method}</td>
                    <td className="rb-mono">{row.path}</td>
                    <td className="rb-mono rb-tabular">
                      <strong>{row.status}</strong>
                    </td>
                    <td className="rb-mono rb-tabular">{row.latencyMs} ms</td>
                    <td>{row.note}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
