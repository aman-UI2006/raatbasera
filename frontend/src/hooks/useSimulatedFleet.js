import { useCallback, useEffect, useState } from "react";
import {
  SIMULATED_VANS_INITIAL,
  computeBearing,
  haversineKm,
} from "../config/mapConfig.js";

const TICK_MS = 180;
const WAYPOINT_REACH_KM = 0.06;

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
    if (reducedMotion) {
      return undefined;
    }

    const timer = setInterval(() => {
      setVans((prev) =>
        prev.map((van) => {
          const waypoints = van.patrolWaypoints;
          const targetPt = waypoints[van.waypointIndex % waypoints.length];
          const [curLat, curLng] = van.position;
          const distKm = haversineKm(curLat, curLng, targetPt[0], targetPt[1]);
          const bearing = computeBearing(curLat, curLng, targetPt[0], targetPt[1]);
          // Continuous visual glide along ambient patrol loop (~22-26 km/h scaled cleanly)
          const stepKm = (van.speedKmh / 3600) * (TICK_MS / 1000) * 3.5;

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
          const nextLat = Number((curLat + (targetPt[0] - curLat) * fraction).toFixed(5));
          const nextLng = Number((curLng + (targetPt[1] - curLng) * fraction).toFixed(5));

          return {
            ...van,
            position: [nextLat, nextLng],
            headingDeg: bearing.degrees,
          };
        })
      );
    }, TICK_MS);

    return () => clearInterval(timer);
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
