import { useCallback, useEffect, useState } from "react";
import {
  SIMULATED_VANS_INITIAL,
  computeBearing,
  haversineKm,
} from "../config/mapConfig.js";

const TICK_MS = 600;
const WAYPOINT_REACH_KM = 0.08;

function buildAmbientVans() {
  return SIMULATED_VANS_INITIAL.map((v) => ({
    id: v.id,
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

  useEffect(() => {
    if (!enabled) {
      setSelectedVanId(null);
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
          // Gentle ambient motion (~20-24 km/h scaled subtly for smooth visual glide)
          const stepKm = (van.speedKmh / 3600) * (TICK_MS / 1000) * 3;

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
  }, [enabled]);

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
