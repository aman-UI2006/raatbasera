import React, { useCallback, useState } from "react";
import { Link } from "react-router-dom";
import { checkInHold, getActiveHolds, getShelters, sendHeartbeat } from "../api/client.js";
import Banner from "../components/ui/Banner.jsx";
import Button from "../components/ui/Button.jsx";
import Card from "../components/ui/Card.jsx";
import StatusTag from "../components/ui/StatusTag.jsx";
import { formatHeartbeatAge } from "../config/statusMap.js";
import { useAuth } from "../hooks/useAuth.js";
import { usePolling } from "../hooks/usePolling.js";
import { formatCountdown, useServerCountdown } from "../hooks/useServerCountdown.js";

function HoldQueueRow({ hold, shelterId, onCheckedIn }) {
  const remainingSec = useServerCountdown(hold.expires_at);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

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
          <span className="rb-mono">Beds: {hold.bed_ids.join(", ")}</span>
        </div>
        <span className="rb-mono" style={{ fontWeight: 700 }}>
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

      <form onSubmit={handleSubmit} className="rb-row">
        <input
          type="text"
          inputMode="numeric"
          maxLength={4}
          required
          className="rb-input rb-mono"
          style={{ width: "140px" }}
          placeholder="4-digit code"
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
        <Button type="submit" variant="primary" size="sm" disabled={busy || code.trim().length !== 4}>
          {busy ? "Verifying..." : "Verify & Check In"}
        </Button>
      </form>
    </div>
  );
}

export default function WardenPage() {
  const { isWarden, signInDemo, user } = useAuth();
  const [selectedShelterId, setSelectedShelterId] = useState("SH-01");
  const [switching, setSwitching] = useState(false);
  const [rbacResult, setRbacResult] = useState(null);
  const [hbBusy, setHbBusy] = useState(false);
  const [hbNotice, setHbNotice] = useState("");
  const [checkInSuccess, setCheckInSuccess] = useState(null);

  const fetchShelters = useCallback(() => getShelters({ note: "Warden shelter status" }), []);
  const { data: sheltersData, refreshNow: refreshShelters } = usePolling(fetchShelters, {
    intervalMs: 10000,
    enabled: isWarden,
  });

  const fetchHolds = useCallback(
    () => getActiveHolds(selectedShelterId, { note: `Poll ${selectedShelterId} holds` }),
    [selectedShelterId]
  );
  const {
    data: holdsData,
    loading: holdsLoading,
    error: holdsError,
    refreshNow: refreshHolds,
  } = usePolling(fetchHolds, {
    intervalMs: 5000,
    enabled: isWarden && Boolean(selectedShelterId),
  });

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

  const shelters = sheltersData?.shelters || [];
  const activeShelter = shelters.find((s) => s.shelter_id === selectedShelterId) || null;
  const holds = holdsData?.holds || [];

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
      <Card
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

            <Button variant="primary" onClick={handleHeartbeat} disabled={hbBusy}>
              {hbBusy ? "Sending Heartbeat..." : "Confirm Open (2-Hr Heartbeat)"}
            </Button>
            <Link className="rb-btn rb-btn-sm" to="/map" state={{ from: "/warden" }}>
              Back to Map
            </Link>
          </div>
        }
      >
        {activeShelter && (
          <div className="rb-row" style={{ marginBottom: "10px" }}>
            <StatusTag status={activeShelter.display_status} />
            <span className="rb-muted" style={{ fontSize: "12px" }}>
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
        title={`Incoming Holds Queue (${selectedShelterId})`}
        subtitle="Sorted by soonest expiration; polled every 5s"
        actions={
          <Button size="sm" onClick={refreshHolds}>
            Refresh Queue
          </Button>
        }
      >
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
                  await Promise.all([refreshHolds(), refreshShelters()]);
                }}
              />
            ))}
          </div>
        )}
      </Card>
    </>
  );
}
