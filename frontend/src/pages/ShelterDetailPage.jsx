import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { createHold, getShelterBeds, subscribeSyncEvents } from "../api/client.js";
import Banner from "../components/ui/Banner.jsx";
import BedTile from "../components/ui/BedTile.jsx";
import Button from "../components/ui/Button.jsx";
import Card from "../components/ui/Card.jsx";
import StatusTag from "../components/ui/StatusTag.jsx";
import PageGuideBar from "../components/PageGuideBar.jsx";
import { ZONES, formatHeartbeatAge } from "../config/statusMap.js";
import { speakableShelterId } from "../utils/guideSpeech.js";
import { useAuth } from "../hooks/useAuth.js";
import { usePolling } from "../hooks/usePolling.js";
import { formatCountdown, useServerCountdown } from "../hooks/useServerCountdown.js";

export default function ShelterDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const {
    authMode,
    isWarden,
    isVolunteer,
    isLiveUnlinked,
    isSimulationMode,
    enterSimulationMode,
    exitSimulationMode,
  } = useAuth();
  const cameFromWarRoom = location.state?.from === "/war-room";

  const [selectedBeds, setSelectedBeds] = useState([]);
  const [demoMode, setDemoMode] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [holdResult, setHoldResult] = useState(null);
  const [conflict, setConflict] = useState(null);
  const [actionError, setActionError] = useState("");
  const [copiedHandoff, setCopiedHandoff] = useState(false);
  const copiedTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setSelectedBeds([]);
    setHoldResult(null);
    setConflict(null);
    setActionError("");
  }, [id]);

  const bedsCacheKey = id && !isLiveUnlinked ? `/shelters/${encodeURIComponent(id)}/beds` : "";

  const fetchBeds = useCallback(
    ({ signal } = {}) => getShelterBeds(id, { note: `Poll ${id} grid`, signal }),
    [id]
  );

  const { data, loading, error, refreshNow } = usePolling(fetchBeds, {
    intervalMs: 4000,
    enabled: Boolean(id) && !isLiveUnlinked,
    cacheKey: bedsCacheKey,
  });

  useEffect(() => {
    if (!id || isLiveUnlinked) return undefined;
    return subscribeSyncEvents((evt) => {
      if (evt.shelterId === id) {
        refreshNow();
      }
    });
  }, [id, isLiveUnlinked, refreshNow]);

  const shelter = data?.shelter || null;
  const beds = data?.beds || [];

  // Derive active hold belonging to current caller from either immediate POST result or server-polled bed grid
  const myHeldBeds = beds.filter((b) => b.status === "HELD" && b.is_mine);
  const activeHold =
    myHeldBeds.length > 0
      ? {
          hold_id: myHeldBeds[0].hold_id || holdResult?.hold_id,
          pickup_code: myHeldBeds[0].pickup_code || holdResult?.pickup_code,
          bed_ids: myHeldBeds.map((b) => b.label),
          expires_at: myHeldBeds[0].hold_expires_at || holdResult?.expires_at,
        }
      : holdResult && holdResult.shelter_id === id && holdResult.expires_at > Math.floor(Date.now() / 1000)
      ? holdResult
      : null;

  const remainingSec = useServerCountdown(activeHold?.expires_at);
  const countdownWindowSec = remainingSec > 15 || !demoMode ? 900 : 15;
  const countdownScale =
    activeHold && remainingSec > 0 ? Math.min(1, Math.max(0.02, remainingSec / countdownWindowSec)) : 0;

  const handleCopyHandoff = async () => {
    if (!activeHold) return;
    const expiresLabel = activeHold.expires_at
      ? new Date(activeHold.expires_at * 1000).toLocaleTimeString()
      : "N/A";
    const summary = [
      isSimulationMode ? "[SIMULATION — Reference Fixture] RaatBasera Hold Handoff" : "RaatBasera Hold Handoff",
      `Shelter: ${id}`,
      `Hold ID: ${activeHold.hold_id}`,
      `Beds: ${activeHold.bed_ids.join(", ")}`,
      `Pickup Code: ${activeHold.pickup_code}`,
      `Expires At: ${expiresLabel} (epoch ${activeHold.expires_at})`,
    ].join(" | ");
    try {
      await navigator.clipboard.writeText(summary);
      setCopiedHandoff(true);
      if (copiedTimerRef.current) {
        window.clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = window.setTimeout(() => {
        setCopiedHandoff(false);
        copiedTimerRef.current = null;
      }, 2000);
    } catch {
      setActionError("Clipboard copy unavailable — share the Hold ID and 4-digit pickup code manually.");
    }
  };

  const toggleBed = (label) => {
    setActionError("");
    setConflict(null);
    setSelectedBeds((prev) => {
      if (prev.includes(label)) {
        return prev.filter((item) => item !== label);
      }
      if (prev.length >= 3) {
        setActionError("Maximum 3 beds can be held in one atomic booking.");
        return prev;
      }
      return [...prev, label];
    });
  };

  const submitHold = async (bedList) => {
    if (!bedList.length) return;
    setSubmitting(true);
    setActionError("");
    setConflict(null);
    try {
      const res = await createHold(
        id,
        {
          bed_ids: bedList,
          demo_mode: demoMode,
          lat: shelter?.lat,
          lng: shelter?.lng,
        },
        { note: `Hold ${bedList.join(",")} at ${id}` }
      );
      setHoldResult(res);
      setSelectedBeds([]);
      await refreshNow();
    } catch (err) {
      if (err.status === 409) {
        setConflict(err.data);
      } else {
        setActionError(err.message || "Failed to create hold");
      }
      await refreshNow();
    } finally {
      setSubmitting(false);
    }
  };

  const isUnverified = shelter?.verified_status === "UNVERIFIED";

  if (isLiveUnlinked) {
    return (
      <Card
        title={`Shelter ${id} — Unlinked Prototype Mode`}
        subtitle="No official municipal shelter feed is linked to this account yet"
        actions={
          <Link className="rb-btn rb-btn-sm" to="/map" state={{ from: `/shelters/${id}` }}>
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
          to <strong>Simulation Mode</strong> to inspect seeded reference fixtures (SH-01..SH-06).
        </Banner>
      </Card>
    );
  }

  return (
    <>
      {authMode === "real" && isSimulationMode && (
        <Banner
          tone="warning"
          title="SIMULATION — Seeded Reference Fixture Only"
          action={
            <Button size="sm" onClick={exitSimulationMode}>
              Exit Simulation
            </Button>
          }
        >
          Inspecting seeded reference shelter <strong>{id}</strong> — not live municipal inventory.
        </Banner>
      )}

      <PageGuideBar
        title={`Shelter ${id} Guide`}
        routeSlug="shelter-detail"
        guideSteps={[
          {
            caption: "Select up to 3 open beds (max 3) across Senior, Family, and General zones below.",
            spokenText: `Here is the twelve-bed seat map for ${speakableShelterId(
              id
            )}. You can tap up to three available beds across the Senior, Family, and General zones.`,
            hinglishText: `Yeh ${speakableShelterId(
              id,
              "hi-IN-hinglish"
            )} ka barah-bed seat map hai. Aap Senior, Family aur General zones mein se ek saath teen available beds select kar sakte hain.`,
          },
          {
            caption:
              "Stale Warden heartbeats (>2h) turn a shelter Unverified and disable Hold Selected Beds.",
            spokenText:
              "Notice the heartbeat freshness indicator. When a shelter has not been confirmed within two hours, it becomes Unverified and Hold Selected Beds stays disabled.",
            hinglishText:
              "Heartbeat freshness zaroor dekhiye. Agar do ghante ke andar Warden confirmation nahi aaya toh shelter Unverified ho jata hai aur Hold Selected Beds band rehta hai.",
          },
          isWarden
            ? {
                caption:
                  "Open Warden Console to send a heartbeat (<2h) so volunteers can place holds.",
                spokenText:
                  "Since you are signed in as a Warden, open the Warden Console and tap Confirm Open whenever you are ready to accept volunteer holds.",
                hinglishText:
                  "Aap Warden account se signed in hain. Jab volunteer holds ke liye taiyaar hon, Warden Console mein jaakar Confirm Open dabaiye.",
              }
            : isUnverified
            ? {
                caption:
                  "Verify this shelter in Warden Console with a Wardens account before placing holds.",
                spokenText:
                  "This shelter is waiting for a Warden heartbeat. Once a Warden confirms it is open, volunteers can lock beds here right away.",
                hinglishText:
                  "Yeh shelter abhi Warden heartbeat ka intezaar kar raha hai. Jaise hi Warden confirm karenge, volunteers turant bed hold kar payenge.",
              }
            : {
                caption: "Click Hold Selected Beds to lock atomically via TransactWriteItems.",
                spokenText:
                  "Once your beds are selected, click Hold Selected Beds below to lock them atomically and receive your four-digit pickup code.",
                hinglishText:
                  "Beds select karne ke baad neeche Hold Selected Beds par click karein—aapko turant atomic lock aur chaar-digit pickup code mil jayega.",
              },
        ]}
        action={
          isUnverified && isWarden ? (
            <Link className="rb-btn rb-btn-sm rb-btn-primary" to="/warden" state={{ from: `/shelters/${id}` }}>
              Open Warden Console →
            </Link>
          ) : isUnverified && authMode === "sandbox" ? (
            <Link className="rb-btn rb-btn-sm rb-btn-primary" to="/login">
              Sign in as Warden →
            </Link>
          ) : null
        }
      />

      <Card
        className="rb-enter rb-enter--1 rb-shelter-card"
        title={shelter ? `${shelter.shelter_id} — ${shelter.name}` : `Shelter ${id}`}
        subtitle={
          shelter
            ? `Last heartbeat: ${formatHeartbeatAge(shelter.last_verified_at)} | Open: ${shelter.available_beds}/${shelter.total_beds}`
            : "Loading shelter details..."
        }
        actions={
          <div className="rb-row">
            {authMode === "real" && isSimulationMode && <StatusTag status="SIMULATION" text="SIMULATION" />}
            {shelter && <StatusTag status={shelter.display_status} />}
            <Button size="sm" onClick={refreshNow}>
              Refresh
            </Button>
            {cameFromWarRoom && (
              <Link className="rb-btn rb-btn-sm" to="/war-room" state={{ from: `/shelters/${id}` }}>
                Return to War Room
              </Link>
            )}
            <Link className="rb-btn rb-btn-sm" to="/map" state={{ from: `/shelters/${id}` }}>
              Back to Map
            </Link>
          </div>
        }
      >
        {error && (
          <div style={{ marginBottom: "12px" }}>
            <Banner tone="danger" title="Error Loading Shelter">
              {error.message}
            </Banner>
          </div>
        )}

        {isUnverified && (
          <div style={{ marginBottom: "12px" }}>
            <Banner tone="warning" title="Shelter Unverified (Stale Heartbeat)">
              This shelter has not confirmed capacity within the last 2 hours and cannot accept new holds until the warden sends a heartbeat.
            </Banner>
          </div>
        )}

        {isWarden && (
          <div style={{ marginBottom: "12px" }}>
            <Banner
              tone="info"
              title="Warden Read-Only View"
              action={
                <Link
                  className="rb-btn rb-btn-sm rb-btn-primary"
                  to="/warden"
                  state={{ from: `/shelters/${id}` }}
                >
                  Open Warden Console
                </Link>
              }
            >
              Signed in as Wardens. Bed holds can only be created by Volunteers.
            </Banner>
          </div>
        )}

        {actionError && (
          <div style={{ marginBottom: "12px" }}>
            <Banner tone="danger" title="Hold Error">
              {actionError}
            </Banner>
          </div>
        )}

        {conflict && (
          <div style={{ marginBottom: "12px" }}>
            <Banner
              tone="warning"
              title={
                conflict.code === "SHELTER_UNVERIFIED"
                  ? "409 Conflict — Shelter Unverified"
                  : "409 Conflict — Bed No Longer Available"
              }
              action={
                conflict.fallback_type === "SAME_SHELTER_BED" && conflict.fallback?.suggested_bed ? (
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => {
                      const suggested = conflict.fallback.suggested_bed;
                      setSelectedBeds([suggested]);
                      setConflict(null);
                      submitHold([suggested]);
                    }}
                  >
                    Claim Suggested Bed ({conflict.fallback.suggested_bed})
                  </Button>
                ) : conflict.fallback_type === "NEAREST_SHELTER" && conflict.fallback?.shelter_id ? (
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() =>
                      navigate(`/shelters/${conflict.fallback.shelter_id}`, {
                        state: { from: `/shelters/${id}` },
                      })
                    }
                  >
                    Go to {conflict.fallback.shelter_id} ({conflict.fallback.distance_km ?? "?"} km)
                  </Button>
                ) : null
              }
            >
              <div>{conflict.error}</div>
              {conflict.fallback_type === "SAME_SHELTER_BED" && conflict.fallback && (
                <div className="rb-muted" style={{ fontSize: "12px", marginTop: "4px" }}>
                  Suggested open bed in {conflict.fallback.zone} zone:{" "}
                  <strong className="rb-mono">{conflict.fallback.suggested_bed}</strong> (all open:{" "}
                  {conflict.fallback.available_beds?.join(", ")})
                </div>
              )}
              {conflict.fallback_type === "NEAREST_SHELTER" && conflict.fallback && (
                <div className="rb-muted" style={{ fontSize: "12px", marginTop: "4px" }}>
                  Nearest verified shelter with open beds:{" "}
                  <strong>
                    {conflict.fallback.shelter_id} — {conflict.fallback.name}
                  </strong>{" "}
                  ({conflict.fallback.available_beds} open)
                </div>
              )}
            </Banner>
          </div>
        )}

        {activeHold && (
          <div style={{ marginBottom: "14px" }}>
            <Banner
              tone="success"
              title={`${
                isSimulationMode ? "[SIMULATION] " : ""
              }Active Hold Confirmed (${activeHold.hold_id})`}
              action={
                <Button size="sm" variant="primary" onClick={handleCopyHandoff}>
                  {copiedHandoff ? "Copied!" : "Copy Handoff Summary"}
                </Button>
              }
            >
              <div className="rb-row" style={{ marginTop: "6px" }}>
                <div>
                  <div className="rb-eyebrow" style={{ marginBottom: "4px" }}>
                    4-Digit Pickup Code
                  </div>
                  <div className="rb-code-box">{activeHold.pickup_code}</div>
                </div>
                <div>
                  <div>
                    Shelter: <strong className="rb-mono">{id}</strong> | Hold ID:{" "}
                    <strong className="rb-mono">{activeHold.hold_id}</strong> | Beds:{" "}
                    <strong className="rb-mono">{activeHold.bed_ids.join(", ")}</strong>
                  </div>
                  <div>
                    Time remaining:{" "}
                    <strong className="rb-mono rb-tabular">
                      {remainingSec > 0 ? formatCountdown(remainingSec) : "Expired / Releasing"}
                    </strong>{" "}
                    (Expires at{" "}
                    <span className="rb-mono rb-tabular">
                      {activeHold.expires_at
                        ? new Date(activeHold.expires_at * 1000).toLocaleTimeString()
                        : "N/A"}
                    </span>
                    )
                  </div>
                  <div className="rb-countdown-track" aria-hidden="true">
                    <div
                      className="rb-countdown-fill"
                      style={{
                        transform: `scaleX(${countdownScale})`,
                        backgroundColor:
                          remainingSec <= 5 ? "var(--status-unverified)" : "var(--status-verified)",
                      }}
                    />
                  </div>
                  <div className="rb-muted" style={{ fontSize: "12px", marginTop: "4px" }}>
                    Handoff: Share this Hold ID and 4-digit pickup code with the shelter Warden on arrival — a{" "}
                    <strong>Wardens</strong> account must submit <code>POST /checkin</code> to confirm occupancy.
                  </div>
                </div>
              </div>
            </Banner>
          </div>
        )}

        <div className="rb-legend" role="note" aria-label="Bed status legend">
          <strong>Seat-Map Legend:</strong>
          <StatusTag status="AVAILABLE" />
          <StatusTag status="HELD" />
          <StatusTag status="OCCUPIED" />
          <span className="rb-row" style={{ gap: "6px" }}>
            <span
              aria-hidden="true"
              style={{
                display: "inline-block",
                width: "14px",
                height: "14px",
                borderRadius: "4px",
                border: "2px solid var(--accent)",
                background: "var(--bg-surface)",
              }}
            />
            <span>Selected (max 3)</span>
          </span>
        </div>

        {loading && beds.length === 0 ? (
          <div className="rb-seatmap-bay" role="status" aria-label="Loading 12-bed grid">
            {ZONES.map((zone) => (
              <div key={zone.key} className="rb-zone-block">
                <div className="rb-skeleton-line rb-skeleton-line--title" />
                <div className="rb-skeleton-block" style={{ minHeight: "88px" }} />
              </div>
            ))}
          </div>
        ) : (
          <div className="rb-seatmap-bay">
            {ZONES.map((zone, idx) => {
              const zoneBeds = beds.filter((b) => b.zone === zone.key);
              const openInZone = zoneBeds.filter((b) => b.status === "AVAILABLE").length;
              return (
                <div
                  key={zone.key}
                  className={`rb-zone-block rb-zone-block--${zone.key.toLowerCase()} rb-enter rb-enter--${Math.min(
                    idx + 1,
                    4
                  )}`}
                >
                  <div className="rb-zone-header">
                    <div className="rb-zone-title">{zone.label}</div>
                    <span className="rb-zone-count rb-mono rb-tabular">
                      {openInZone}/{zoneBeds.length} open
                    </span>
                  </div>
                  <div className="rb-bed-grid">
                    {zoneBeds.map((bed) => {
                      const isBedSelected = selectedBeds.includes(bed.label);
                      const maxReached = selectedBeds.length >= 3 && !isBedSelected;
                      return (
                        <BedTile
                          key={bed.label}
                          bed={bed}
                          selected={isBedSelected}
                          disabled={!isVolunteer || isUnverified || submitting || maxReached}
                          onToggle={toggleBed}
                        />
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {isVolunteer && (
          <div className="rb-sticky-dock">
            <div className="rb-dock-left">
              <div className="rb-dock-chips" aria-label="Selected beds">
                <span className="rb-muted rb-tabular" style={{ fontSize: "12px", fontWeight: 600 }}>
                  Selected ({selectedBeds.length}/3):
                </span>
                {selectedBeds.length === 0 ? (
                  <span className="rb-muted" style={{ fontSize: "12px" }}>
                    Tap up to 3 available beds above
                  </span>
                ) : (
                  selectedBeds.map((label) => (
                    <button
                      key={label}
                      type="button"
                      className="rb-bed-chip"
                      disabled={submitting}
                      title={`Remove ${label}`}
                      onClick={() => toggleBed(label)}
                    >
                      <span>{label}</span>
                      <span aria-hidden="true">×</span>
                    </button>
                  ))
                )}
              </div>
            </div>

            <div className="rb-dock-right">
              <div className="rb-dock-timer">
                <label className="rb-row" style={{ cursor: "pointer", gap: "6px", fontSize: "12px" }}>
                  <input
                    type="checkbox"
                    checked={demoMode}
                    onChange={(e) => setDemoMode(e.target.checked)}
                  />
                  <span>
                    Demo Timer ({demoMode ? "15s Demo" : "15m Prod"})
                  </span>
                  {activeHold && (
                    <strong className="rb-mono rb-tabular" style={{ marginLeft: "auto" }}>
                      {remainingSec > 0 ? formatCountdown(remainingSec) : "00:00"}
                    </strong>
                  )}
                </label>
                <div className="rb-countdown-track" style={{ marginTop: 0 }} aria-hidden="true">
                  <div
                    className="rb-countdown-fill"
                    style={{
                      transform: `scaleX(${activeHold ? countdownScale : selectedBeds.length > 0 ? 1 : 0})`,
                      opacity: activeHold || selectedBeds.length > 0 ? 1 : 0.25,
                      backgroundColor: activeHold
                        ? remainingSec <= 5
                          ? "var(--status-unverified)"
                          : "var(--status-verified)"
                        : "var(--accent)",
                    }}
                  />
                </div>
              </div>

              <div className="rb-dock-cta-wrap">
                {isUnverified && (
                  <p className="rb-dock-unverified-note" role="note">
                    Warden heartbeat (&lt;2h) required before beds can be held.
                  </p>
                )}
                <Button
                  variant="primary"
                  disabled={!selectedBeds.length || submitting || isUnverified}
                  onClick={() => submitHold(selectedBeds)}
                >
                  {submitting ? "Locking Atomically..." : "Hold Selected Beds"}
                </Button>
              </div>
            </div>
          </div>
        )}
      </Card>
    </>
  );
}
