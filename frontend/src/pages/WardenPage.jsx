import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import {
  checkInHold,
  getActiveHolds,
  getShelterBeds,
  getShelters,
  sendHeartbeat,
  subscribeSyncEvents,
} from "../api/client.js";
import Banner from "../components/ui/Banner.jsx";
import Button from "../components/ui/Button.jsx";
import Card from "../components/ui/Card.jsx";
import StatusTag from "../components/ui/StatusTag.jsx";
import PageGuideBar from "../components/PageGuideBar.jsx";
import { BED_STATUS_MAP, ZONES, formatHeartbeatAge } from "../config/statusMap.js";
import { useAuth } from "../hooks/useAuth.js";
import { usePolling } from "../hooks/usePolling.js";
import { formatCountdown, useServerCountdown } from "../hooks/useServerCountdown.js";

function NewHoldAlertBanner({ hold, shelterId, onDismiss }) {
  const remainingSec = useServerCountdown(hold.expires_at);
  const callerLabel = hold.volunteer_label || hold.volunteer_id || "Patrol Van";

  return (
    <div style={{ marginBottom: "12px" }}>
      <Banner
        tone="warning"
        title={`New Incoming Hold at ${shelterId} (${hold.hold_id})`}
        action={
          <Button size="sm" onClick={onDismiss}>
            Dismiss
          </Button>
        }
      >
        <div className="rb-row" style={{ gap: "14px", flexWrap: "wrap" }}>
          <span>
            Volunteer: <strong>{callerLabel}</strong>
          </span>
          <span>
            Beds: <strong className="rb-mono">{hold.bed_ids.join(", ")}</strong>
          </span>
          <span>
            Expires in:{" "}
            <strong className="rb-mono">
              {remainingSec > 0 ? formatCountdown(remainingSec) : "00:00 (Expiring...)"}
            </strong>
          </span>
        </div>
      </Banner>
    </div>
  );
}

function HoldQueueRow({ hold, shelterId, onCheckedIn }) {
  const remainingSec = useServerCountdown(hold.expires_at);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const callerLabel = hold.volunteer_label || hold.volunteer_id || "Volunteer";

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErr("");
    setBusy(true);
    try {
      const res = await checkInHold(
        shelterId,
        { hold_id: hold.hold_id, pickup_code: code.trim() },
        { note: `Check-in ${hold.hold_id}` }
      );
      setCode("");
      onCheckedIn?.(res);
    } catch (error) {
      setErr(error.data?.code ? `${error.data.code}: ${error.message}` : error.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rb-shelter-item">
      <div className="rb-row" style={{ justifyContent: "space-between" }}>
        <div className="rb-row">
          <strong className="rb-mono">{hold.hold_id}</strong>
          <span>
            From: <strong>{callerLabel}</strong>
          </span>
          <span className="rb-mono">Beds: {hold.bed_ids.join(", ")}</span>
        </div>
        <span className="rb-mono rb-tabular" style={{ fontWeight: 700 }}>
          {remainingSec > 0 ? `${formatCountdown(remainingSec)} left` : "Expiring..."}
        </span>
      </div>

      <div className="rb-muted" style={{ fontSize: "12px" }}>
        Pickup code hidden by server until arrival (ask patrol van on arrival).
      </div>

      {err && (
        <Banner tone="danger" title="Check-In Rejected">
          {err}
        </Banner>
      )}

      <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
        <div className="rb-row">
          <input
            type="text"
            inputMode="numeric"
            maxLength={4}
            required
            aria-label={`4-digit pickup code for ${hold.hold_id}`}
            className="rb-input rb-mono rb-tabular"
            style={{ width: "140px" }}
            placeholder="4-digit code"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 4))}
          />
          <Button type="submit" variant="primary" size="sm" disabled={busy || code.trim().length !== 4}>
            {busy ? "Verifying..." : "Verify & Check In"}
          </Button>
        </div>
        <div className="rb-keypad" role="group" aria-label={`Pickup code keypad for ${hold.hold_id}`}>
          {["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"].map((digit) => (
            <Button
              key={digit}
              type="button"
              size="sm"
              className="rb-mono rb-tabular"
              disabled={busy || code.length >= 4}
              onClick={() => setCode((prev) => `${prev}${digit}`.slice(0, 4))}
            >
              {digit}
            </Button>
          ))}
          <Button
            type="button"
            size="sm"
            aria-label="Backspace digit"
            disabled={busy || code.length === 0}
            onClick={() => setCode((prev) => prev.slice(0, -1))}
          >
            ⌫
          </Button>
          <Button
            type="button"
            size="sm"
            aria-label="Clear code"
            disabled={busy || code.length === 0}
            onClick={() => setCode("")}
          >
            CLR
          </Button>
        </div>
      </form>
    </div>
  );
}

export default function WardenPage() {
  const {
    authMode,
    isWarden,
    signInDemo,
    user,
    isLiveUnlinked,
    isSimulationMode,
    enterSimulationMode,
    exitSimulationMode,
  } = useAuth();
  const [selectedShelterId, setSelectedShelterId] = useState("SH-01");
  const [switching, setSwitching] = useState(false);
  const [rbacResult, setRbacResult] = useState(null);
  const [hbBusy, setHbBusy] = useState(false);
  const [hbNotice, setHbNotice] = useState("");
  const [checkInSuccess, setCheckInSuccess] = useState(null);
  const [newHoldAlert, setNewHoldAlert] = useState(null);
  const newHoldAlertRef = useRef(null);
  newHoldAlertRef.current = newHoldAlert;
  const baselineShelterRef = useRef(null);
  const knownHoldIdsRef = useRef(new Set());

  const fetchShelters = useCallback(
    ({ signal } = {}) => getShelters({ note: "Warden shelter status", signal }),
    []
  );
  const { data: sheltersData, refreshNow: refreshShelters } = usePolling(fetchShelters, {
    intervalMs: 10000,
    enabled: isWarden && !isLiveUnlinked,
    cacheKey: isWarden && !isLiveUnlinked ? "/shelters" : "",
  });

  const fetchHolds = useCallback(
    ({ signal } = {}) =>
      getActiveHolds(selectedShelterId, { note: `Poll ${selectedShelterId} holds`, signal }),
    [selectedShelterId]
  );
  const {
    data: holdsData,
    loading: holdsLoading,
    error: holdsError,
    refreshNow: refreshHolds,
  } = usePolling(fetchHolds, {
    intervalMs: 4000,
    enabled: isWarden && !isLiveUnlinked && Boolean(selectedShelterId),
    cacheKey:
      isWarden && !isLiveUnlinked && selectedShelterId
        ? `/shelters/${encodeURIComponent(selectedShelterId)}/holds`
        : "",
  });

  const fetchBeds = useCallback(
    ({ signal } = {}) =>
      getShelterBeds(selectedShelterId, { note: `Poll ${selectedShelterId} beds`, signal }),
    [selectedShelterId]
  );
  const { data: bedsData, refreshNow: refreshBeds } = usePolling(fetchBeds, {
    intervalMs: 4000,
    enabled: isWarden && !isLiveUnlinked && Boolean(selectedShelterId),
    cacheKey:
      isWarden && !isLiveUnlinked && selectedShelterId
        ? `/shelters/${encodeURIComponent(selectedShelterId)}/beds`
        : "",
  });

  useEffect(() => {
    baselineShelterRef.current = null;
    knownHoldIdsRef.current = new Set();
    setNewHoldAlert(null);
  }, [selectedShelterId]);

  useEffect(() => {
    if (!isWarden || !holdsData || holdsData.shelter_id !== selectedShelterId) return;
    const activeHolds = holdsData.holds || [];
    const currentIds = new Set(activeHolds.map((h) => h.hold_id));

    if (baselineShelterRef.current !== selectedShelterId) {
      baselineShelterRef.current = selectedShelterId;
      knownHoldIdsRef.current = currentIds;
      return;
    }

    const newlyArrived = activeHolds.filter((h) => !knownHoldIdsRef.current.has(h.hold_id));
    if (newlyArrived.length > 0) {
      setNewHoldAlert(newlyArrived[newlyArrived.length - 1]);
      refreshBeds();
      refreshShelters();
    } else if (newHoldAlertRef.current && !currentIds.has(newHoldAlertRef.current.hold_id)) {
      setNewHoldAlert(null);
    }

    knownHoldIdsRef.current = currentIds;
  }, [holdsData, isWarden, refreshBeds, refreshShelters, selectedShelterId]);

  useEffect(() => {
    if (!isWarden || !selectedShelterId) return undefined;
    return subscribeSyncEvents((evt) => {
      if (evt.shelterId === selectedShelterId) {
        Promise.all([refreshHolds(), refreshBeds(), refreshShelters()]);
      }
    });
  }, [isWarden, refreshBeds, refreshHolds, refreshShelters, selectedShelterId]);

  const handleTestRbac403 = async () => {
    setRbacResult(null);
    try {
      await sendHeartbeat("SH-01", { note: "Volunteer RBAC 403 test" });
      setRbacResult({ status: 200, message: "Unexpected 200 OK" });
    } catch (err) {
      setRbacResult({ status: err.status || 403, message: err.message });
    }
  };

  const handleSwitchWarden = async () => {
    setSwitching(true);
    try {
      await signInDemo("warden");
    } finally {
      setSwitching(false);
    }
  };

  if (!isWarden) {
    if (authMode !== "sandbox") {
      return <Navigate to="/map" replace />;
    }
    return (
      <Card
        title="Warden Operations Console — RBAC Protected"
        subtitle="POST /heartbeat, GET /holds, and POST /checkin require the Cognito Wardens group"
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <Banner
            tone="warning"
            title="403 Forbidden for Non-Warden Accounts"
            action={
              <div className="rb-row">
                <Button variant="primary" size="sm" onClick={handleSwitchWarden} disabled={switching}>
                  {switching ? "Switching..." : "Switch to Warden Demo Account"}
                </Button>
                <Button size="sm" onClick={handleTestRbac403}>
                  Test 403 RBAC Guard
                </Button>
                <Link className="rb-btn rb-btn-sm" to="/map" state={{ from: "/warden" }}>
                  Back to Map
                </Link>
              </div>
            }
          >
            Currently signed in as <strong>{user?.email}</strong> ({user?.groups?.join(", ") || "No group"}).
          </Banner>

          {rbacResult && (
            <Banner tone="info" title={`Live API Response: HTTP ${rbacResult.status}`}>
              <span className="rb-mono">{rbacResult.message}</span>
            </Banner>
          )}
        </div>
      </Card>
    );
  }

  if (isLiveUnlinked) {
    return (
      <Card
        title="Warden Operations Console — Unlinked Mode"
        subtitle="No official municipal shelter feeds are linked to your account yet"
        actions={
          <Link className="rb-btn rb-btn-sm" to="/map" state={{ from: "/warden" }}>
            Back to Map
          </Link>
        }
      >
        <Banner
          tone="warning"
          title="Prototype Notice — Unlinked Account"
          action={
            <Button size="sm" variant="primary" onClick={enterSimulationMode}>
              Switch to Simulation Mode
            </Button>
          }
        >
          No official Rain Baseras or municipal shelter feeds are linked to your account yet. Switch
          to <strong>Simulation Mode</strong> to manage seeded reference fixtures (SH-01..SH-06).
        </Banner>
      </Card>
    );
  }

  const shelters = sheltersData?.shelters || [];
  const activeShelter = shelters.find((s) => s.shelter_id === selectedShelterId) || null;
  const holds = holdsData?.holds || [];
  const beds = bedsData?.beds || [];

  const handleHeartbeat = async () => {
    setHbBusy(true);
    setHbNotice("");
    try {
      const res = await sendHeartbeat(selectedShelterId, {
        note: `Confirm open ${selectedShelterId}`,
      });
      setHbNotice(
        `Heartbeat confirmed for ${res.shelter_id} — status is now ${res.verified_status}.`
      );
      await refreshShelters();
    } catch (err) {
      setHbNotice(`Heartbeat failed: ${err.message}`);
    } finally {
      setHbBusy(false);
    }
  };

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
          Managing seeded reference shelters (SH-01..SH-06) — not live official municipal data.
        </Banner>
      )}
      <PageGuideBar
        title="Warden Console Guide"
        routeSlug="warden"
        guideSteps={[
          {
            caption:
              "Tap Confirm Open (2-Hr Heartbeat) to mark the selected shelter Verified so beds can be held.",
            spokenText:
              "Welcome to the Warden Operations Console. Pick a shelter and tap Confirm Open to send a fresh two-hour capacity heartbeat so outreach vans can reserve beds.",
            hinglishText:
              "Warden Operations Console mein swagat hai. Apna shelter select karke Confirm Open dabaiye taaki do ghante ke liye shelter Verified rahe aur vans bed book kar sakein.",
          },
          {
            caption:
              "Incoming holds and the 12-bed grid refresh every 4s and pause automatically when the tab is hidden.",
            spokenText:
              "Incoming volunteer holds and bed statuses refresh automatically every four seconds while this tab is active, and pause when hidden.",
            hinglishText:
              "Aane wale volunteer holds aur barah-bed grid har chaar second mein apne aap refresh hote hain jab yeh tab khula rehta hai.",
          },
          {
            caption:
              "RBAC enforced: Warden Console stays hidden for Volunteers (403 on Warden routes); enter 4-digit codes on arrival.",
            spokenText:
              "Role-based access stays strictly enforced—volunteers never see this console and receive a four-oh-three guard response on warden routes. When a van arrives, enter their four-digit pickup code to check them in and stop the timer.",
            hinglishText:
              "Role-based access poori tarah strict hai—volunteers ko yeh console kabhi nahi dikhta aur unhe four-oh-three guard milta hai. Van aane par chaar-digit code dalkar check-in karein aur timer band karein.",
          },
        ]}
      />
      <Card
        className="rb-enter rb-enter--1"
        title="Warden Operations Console"
        subtitle="Confirm 2-hour shelter capacity heartbeat and verify arriving patrol vans"
        actions={
          <div className="rb-row">
            <select
              aria-label="Select shelter"
              className="rb-select"
              value={selectedShelterId}
              onChange={(e) => {
                setSelectedShelterId(e.target.value);
                setHbNotice("");
                setCheckInSuccess(null);
              }}
            >
              {shelters.length === 0 ? (
                ["SH-01", "SH-02", "SH-03", "SH-04", "SH-05", "SH-06"].map((sid) => (
                  <option key={sid} value={sid}>
                    {sid}
                  </option>
                ))
              ) : (
                shelters.map((s) => (
                  <option key={s.shelter_id} value={s.shelter_id}>
                    {s.shelter_id} — {s.name} ({s.verified_status})
                  </option>
                ))
              )}
            </select>

            <Button
              variant="primary"
              style={{
                backgroundColor: "var(--status-verified)",
                borderColor: "var(--status-verified)",
              }}
              onClick={handleHeartbeat}
              disabled={hbBusy}
            >
              {hbBusy ? "Sending Heartbeat..." : "Confirm Open (2-Hr Heartbeat)"}
            </Button>
            <Link className="rb-btn rb-btn-sm" to="/map" state={{ from: "/warden" }}>
              Back to Map
            </Link>
          </div>
        }
      >
        {activeShelter && (
          <div className="rb-row rb-tabular" style={{ marginBottom: "10px" }}>
            <StatusTag status={activeShelter.display_status} />
            <span className="rb-muted rb-mono" style={{ fontSize: "12px" }}>
              Last heartbeat: <strong>{formatHeartbeatAge(activeShelter.last_verified_at)}</strong> | Open
              beds:{" "}
              <strong>
                {activeShelter.available_beds}/{activeShelter.total_beds}
              </strong>
            </span>
          </div>
        )}

        {hbNotice && (
          <Banner tone="success" title="Heartbeat Updated">
            {hbNotice}
          </Banner>
        )}
      </Card>

      <Card
        className="rb-enter rb-enter--2"
        title={`Incoming Holds Queue (${selectedShelterId})`}
        subtitle="Sorted by soonest expiration; polled every 4s (paused when tab is hidden)"
        actions={
          <Button
            size="sm"
            onClick={() => Promise.all([refreshHolds(), refreshBeds(), refreshShelters()])}
          >
            Refresh Queue & Beds
          </Button>
        }
      >
        {newHoldAlert && (
          <NewHoldAlertBanner
            hold={newHoldAlert}
            shelterId={selectedShelterId}
            onDismiss={() => setNewHoldAlert(null)}
          />
        )}

        {checkInSuccess && (
          <div style={{ marginBottom: "12px" }}>
            <Banner tone="success" title={`Checked In (${checkInSuccess.hold_id})`}>
              Beds <strong>{checkInSuccess.bed_ids.join(", ")}</strong> marked{" "}
              <strong>{checkInSuccess.status}</strong> | Timer Stopped:{" "}
              <strong>{String(checkInSuccess.timer_stopped)}</strong>
            </Banner>
          </div>
        )}

        {holdsError && (
          <div style={{ marginBottom: "12px" }}>
            <Banner tone="danger" title="Failed to Load Holds">
              {holdsError.message}
            </Banner>
          </div>
        )}

        {holdsLoading && holds.length === 0 ? (
          <p className="rb-muted">Loading active holds...</p>
        ) : holds.length === 0 ? (
          <p className="rb-muted" style={{ margin: 0 }}>
            No active holds waiting for arrival at {selectedShelterId}.
          </p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
            {holds.map((hold) => (
              <HoldQueueRow
                key={hold.hold_id}
                hold={hold}
                shelterId={selectedShelterId}
                onCheckedIn={async (res) => {
                  setCheckInSuccess(res);
                  if (newHoldAlert?.hold_id === res.hold_id) {
                    setNewHoldAlert(null);
                  }
                  await Promise.all([refreshHolds(), refreshBeds(), refreshShelters()]);
                }}
              />
            ))}
          </div>
        )}
      </Card>

      <Card
        className="rb-sticker-host rb-enter rb-enter--3"
        title={`Live Bed Grid (${selectedShelterId})`}
        subtitle="Symbolic bed state refreshed on poll (4s) and immediately upon check-in (pickup codes stay hidden)"
      >
        <img
          src="/visuals/rb-blankets.png"
          alt=""
          width={112}
          height={112}
          aria-hidden="true"
          className="rb-pixel-sticker rb-pixel-sticker--tr"
        />
        {beds.length === 0 ? (
          <p className="rb-muted" style={{ margin: 0 }}>
            Loading bed statuses...
          </p>
        ) : (
          ZONES.map((zone) => {
            const zoneBeds = beds.filter((b) => b.zone === zone.key);
            return (
              <div key={zone.key} className="rb-zone-block">
                <div className="rb-zone-title">{zone.label}</div>
                <div className="rb-bed-grid">
                  {zoneBeds.map((bed) => {
                    const meta = BED_STATUS_MAP[bed.status] || BED_STATUS_MAP.OCCUPIED;
                    return (
                      <div
                        key={bed.label}
                        className="rb-bed-tile"
                        style={{
                          cursor: "default",
                          color: "var(--text-primary)",
                          backgroundColor: meta.cssBg,
                          borderColor: meta.cssColor,
                        }}
                      >
                        <div className="rb-bed-top">
                          <span>{bed.label}</span>
                          <span style={{ color: meta.cssColor }} aria-hidden="true">
                            {meta.symbol}
                          </span>
                        </div>
                        <div className="rb-bed-sub">
                          {bed.status === "HELD" && bed.hold_id ? `Held (${bed.hold_id})` : meta.label}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })
        )}
      </Card>
    </>
  );
}
