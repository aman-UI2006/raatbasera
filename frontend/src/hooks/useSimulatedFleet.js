import { useCallback, useEffect, useState } from "react";
import {
  SIMULATED_VANS_INITIAL,
  computeBearing,
  haversineKm,
} from "../config/mapConfig.js";

const COMMIT_STEP_MS = 160;
const WAYPOINT_REACH_KM = 0.06;
const DEMO_PACE_MULTIPLIER = 18;

function buildAmbientVans() {
  return SIMULATED_VANS_INITIAL.map((v, idx) => ({
    id: v.id,
    shortCode: `V${idx + 1}`,
    label: v.label,
    position: [...v.position],
    patrolWaypoints: v.patrolWaypoints.map((pt) => [...pt]),
    waypointIndex: 1,
    headingDeg: v.headingDeg,
    speedKmh: v.speedKmh,
  }));
}

function advanceVan(van, elapsedMs) {
  const waypoints = van.patrolWaypoints;
  const targetPt = waypoints[van.waypointIndex % waypoints.length];
  const [curLat, curLng] = van.position;
  const distKm = haversineKm(curLat, curLng, targetPt[0], targetPt[1]);
  const bearing = computeBearing(curLat, curLng, targetPt[0], targetPt[1]);
  const stepKm = (van.speedKmh / 3600) * (elapsedMs / 1000) * DEMO_PACE_MULTIPLIER;

  if (distKm <= Math.max(WAYPOINT_REACH_KM, stepKm)) {
    const nextIndex = (van.waypointIndex + 1) % waypoints.length;
    const nextTarget = waypoints[nextIndex];
    const nextBearing = computeBearing(targetPt[0], targetPt[1], nextTarget[0], nextTarget[1]);
    return {
      ...van,
      position: [...targetPt],
      waypointIndex: nextIndex,
      headingDeg: nextBearing.degrees,
    };
  }

  const fraction = stepKm / distKm;
  return {
    ...van,
    position: [
      Number((curLat + (targetPt[0] - curLat) * fraction).toFixed(5)),
      Number((curLng + (targetPt[1] - curLng) * fraction).toFixed(5)),
    ],
    headingDeg: bearing.degrees,
  };
}

/**
 * Simulates ambient client-side patrol vans using visibility-aware requestAnimationFrame
 * so off-screen tabs consume zero CPU while active map vans glide smoothly.
 * @param {{ enabled?: boolean }} [options]
 */
export function useSimulatedFleet({ enabled = false } = {}) {
  const [vans, setVans] = useState(() => buildAmbientVans());
  const [selectedVanId, setSelectedVanId] = useState(null);
  const [reducedMotion, setReducedMotion] = useState(() =>
    typeof window !== "undefined" &&
    Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches)
  );

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return undefined;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = (evt) => setReducedMotion(evt.matches);
    setReducedMotion(mq.matches);
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);

  useEffect(() => {
    if (!enabled) {
      setSelectedVanId(null);
      return undefined;
    }
    if (reducedMotion || typeof window === "undefined") {
      return undefined;
    }

    let rafId = null;
    let lastCommitTs = performance.now();

    const tick = (now) => {
      if (document.visibilityState === "visible") {
        const delta = now - lastCommitTs;
        if (delta >= COMMIT_STEP_MS) {
          lastCommitTs = now;
          const clampedDelta = Math.min(delta, 500);
          setVans((prev) => prev.map((van) => advanceVan(van, clampedDelta)));
        }
        rafId = window.requestAnimationFrame(tick);
      } else {
        rafId = null;
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible" && rafId === null) {
        lastCommitTs = performance.now();
        rafId = window.requestAnimationFrame(tick);
      } else if (document.visibilityState !== "visible" && rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    if (document.visibilityState === "visible") {
      rafId = window.requestAnimationFrame(tick);
    }
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [enabled, reducedMotion]);

  const selectVan = useCallback((vanId) => {
    setSelectedVanId(vanId);
  }, []);

  const clearSelectedVan = useCallback(() => {
    setSelectedVanId(null);
  }, []);

  const selectedVan = vans.find((v) => v.id === selectedVanId) || null;

  return {
    vans,
    selectedVanId,
    selectedVan,
    selectVan,
    clearSelectedVan,
  };
}
