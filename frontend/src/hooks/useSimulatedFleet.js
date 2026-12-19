import { useCallback, useEffect, useRef, useState } from "react";
import { createHold, getShelterBeds } from "../api/client.js";
import {
  PATROL_ROAD_FACTOR,
  SIMULATED_VANS_INITIAL,
  computeBearing,
  haversineKm,
  pickBestCandidateShelter,
} from "../config/mapConfig.js";

const TICK_MS = 250;
const ARRIVAL_THRESHOLD_KM = 0.14;
const MAX_FLEET_EVENTS = 16;

function buildInitialVans() {
  return SIMULATED_VANS_INITIAL.map((v) => ({
    id: v.id,
    label: v.label,
    position: [...v.position],
    headingDeg: v.headingDeg,
    speedKmh: v.speedKmh,
    targetShelterId: null,
    targetShelterName: "",
    status: "idle",
    holdId: null,
    pickupCode: null,
    etaSec: 0,
    note: "Ready on patrol corridor (SIMULATION)",
  }));
}

export function useSimulatedFleet({
  enabled = false,
  shelters = [],
  origin = null,
  isVolunteer = false,
  token = "",
  onApiMutated,
}) {
  const [vans, setVans] = useState(() => buildInitialVans());
  const [isPlaying, setIsPlaying] = useState(false);
  const [speedMultiplier, setSpeedMultiplier] = useState(1);
  const [dryRun, setDryRun] = useState(true);
  const [fleetEvents, setFleetEvents] = useState([]);

  const sheltersRef = useRef(shelters);
  sheltersRef.current = shelters;
  const vansRef = useRef(vans);
  vansRef.current = vans;
  const timeoutsRef = useRef(new Set());

  const pushFleetEvent = useCallback((kind, message) => {
    setFleetEvents((prev) => [
      {
        id: `${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
        time: new Date().toLocaleTimeString(),
        kind,
        message,
      },
      ...prev.slice(0, MAX_FLEET_EVENTS - 1),
    ]);
  }, []);

  const clearPendingTimeouts = useCallback(() => {
    timeoutsRef.current.forEach((id) => clearTimeout(id));
    timeoutsRef.current.clear();
  }, []);

  const scheduleSafeTimeout = useCallback((fn, ms) => {
    const id = setTimeout(() => {
      timeoutsRef.current.delete(id);
      fn();
    }, ms);
    timeoutsRef.current.add(id);
    return id;
  }, []);

  const resetFleet = useCallback(() => {
    clearPendingTimeouts();
    setIsPlaying(false);
    setVans(buildInitialVans());
    setFleetEvents([]);
  }, [clearPendingTimeouts]);

  useEffect(() => {
    if (!enabled) {
      clearPendingTimeouts();
      setIsPlaying(false);
    }
    return () => {
      clearPendingTimeouts();
    };
  }, [clearPendingTimeouts, enabled]);

  // Smooth client-side motion loop (strictly labeled SIMULATION)
  useEffect(() => {
    if (!enabled || !isPlaying) return undefined;

    const timer = setInterval(() => {
      const currentShelters = sheltersRef.current || [];
      setVans((prev) =>
        prev.map((van) => {
          if (van.status !== "en_route" && van.status !== "rerouted") {
            return van;
          }
          const target = currentShelters.find((s) => s.shelter_id === van.targetShelterId);
          if (!target) return van;

          const [curLat, curLng] = van.position;
          const distKm = haversineKm(curLat, curLng, target.lat, target.lng);
          const bearing = computeBearing(curLat, curLng, target.lat, target.lng);
          const stepKm = (van.speedKmh / 3600) * (TICK_MS / 1000) * speedMultiplier * 6;

          if (distKm <= Math.max(ARRIVAL_THRESHOLD_KM, stepKm)) {
            return {
              ...van,
              position: [target.lat, target.lng],
              headingDeg: bearing.degrees,
              etaSec: 0,
              status: van.holdId ? "holding" : "checked_in",
              note: van.holdId
                ? `Arrived at ${target.shelter_id}; awaiting Warden check-in (SIMULATION)`
                : `Reached ${target.shelter_id} (SIMULATION)`,
            };
          }

          const fraction = stepKm / distKm;
          const nextLat = Number((curLat + (target.lat - curLat) * fraction).toFixed(5));
          const nextLng = Number((curLng + (target.lng - curLng) * fraction).toFixed(5));
          const remainingKm = Math.max(0, distKm - stepKm);
          const etaSec = Math.max(
            1,
            Math.round(((remainingKm * PATROL_ROAD_FACTOR) / van.speedKmh) * 3600 / speedMultiplier)
          );

          return {
            ...van,
            position: [nextLat, nextLng],
            headingDeg: bearing.degrees,
            etaSec,
          };
        })
      );
    }, TICK_MS);

    return () => clearInterval(timer);
  }, [enabled, isPlaying, speedMultiplier]);

  const pickFirstAvailableBedLabel = async (shelterId) => {
    try {
      const grid = await getShelterBeds(shelterId, {
        token: token || undefined,
        note: `Fleet check beds ${shelterId}`,
      });
      const open = (grid.beds || []).find((b) => b.status === "AVAILABLE");
      return open?.label || null;
    } catch {
      return null;
    }
  };

  const dispatchNearestVan = useCallback(
    async (preferredZone = null) => {
      if (!enabled) return;
      const list = sheltersRef.current || [];
      const refLat = origin?.lat ?? 28.6448;
      const refLng = origin?.lng ?? 77.2167;
      const picked = pickBestCandidateShelter(list, refLat, refLng, { preferredZone });
      if (!picked) {
        pushFleetEvent("warn", "No VERIFIED shelters with open beds available to dispatch.");
        return;
      }

      const target = picked.shelter;
      const currentVans = vansRef.current;
      const candidateVan =
        currentVans
          .filter((v) => v.status === "idle")
          .sort(
            (a, b) =>
              haversineKm(a.position[0], a.position[1], target.lat, target.lng) -
              haversineKm(b.position[0], b.position[1], target.lat, target.lng)
          )[0] || currentVans[0];

      const bearing = computeBearing(
        candidateVan.position[0],
        candidateVan.position[1],
        target.lat,
        target.lng
      );
      const distKm = haversineKm(
        candidateVan.position[0],
        candidateVan.position[1],
        target.lat,
        target.lng
      );
      const etaSec = Math.max(
        5,
        Math.round(((distKm * PATROL_ROAD_FACTOR) / candidateVan.speedKmh) * 3600 / speedMultiplier)
      );

      let holdId = `SIM-H-${Math.floor(1000 + Math.random() * 9000)}`;
      let pickupCode = String(Math.floor(1000 + Math.random() * 9000));
      let note = `Dry-run dispatch to ${target.shelter_id} (client simulation)`;

      if (!dryRun) {
        if (!isVolunteer) {
          pushFleetEvent(
            "warn",
            "Live API Holds require a Volunteers token; running client dry-run instead."
          );
        } else {
          const bedLabel = await pickFirstAvailableBedLabel(target.shelter_id);
          if (!bedLabel) {
            pushFleetEvent("warn", `No AVAILABLE beds found at ${target.shelter_id} for live hold.`);
            return;
          }
          try {
            const res = await createHold(
              target.shelter_id,
              {
                bed_ids: [bedLabel],
                demo_mode: true,
                volunteer_label: `${candidateVan.label} [SIM]`,
              },
              { token: token || undefined, note: `Sim Fleet hold ${target.shelter_id}/${bedLabel}` }
            );
            holdId = res.hold_id;
            pickupCode = res.pickup_code;
            note = `Live API hold ${res.hold_id} on ${bedLabel}`;
            pushFleetEvent(
              "api",
              `Live API 200 OK: ${candidateVan.label} locked ${target.shelter_id}/${bedLabel} (${res.hold_id}).`
            );
            onApiMutated?.();
          } catch (err) {
            pushFleetEvent(
              "warn",
              `Live API ${err.status || "ERR"} on ${target.shelter_id}: ${err.message}`
            );
            return;
          }
        }
      } else {
        pushFleetEvent(
          "sim",
          `Dry-run: ${candidateVan.label} dispatched to ${target.shelter_id} (${target.name}, ${distKm.toFixed(
            2
          )} km ${bearing.cardinal}).`
        );
      }

      setVans((prev) =>
        prev.map((v) =>
          v.id === candidateVan.id
            ? {
                ...v,
                targetShelterId: target.shelter_id,
                targetShelterName: target.name,
                headingDeg: bearing.degrees,
                status: "en_route",
                holdId,
                pickupCode,
                etaSec,
                note,
              }
            : v
        )
      );
      setIsPlaying(true);
    },
    [dryRun, enabled, isVolunteer, onApiMutated, origin?.lat, origin?.lng, pushFleetEvent, speedMultiplier, token]
  );

  const triggerRaceScenario = useCallback(async () => {
    if (!enabled) return;
    const list = sheltersRef.current || [];
    const primaryPick =
      list.find((s) => s.shelter_id === "SH-01" && s.verified_status === "VERIFIED" && s.available_beds > 0)
        ? {
            shelter: list.find((s) => s.shelter_id === "SH-01"),
          }
        : pickBestCandidateShelter(list, origin?.lat ?? 28.6448, origin?.lng ?? 77.2167);

    if (!primaryPick?.shelter) {
      pushFleetEvent("warn", "Need at least 1 VERIFIED open shelter to run 2-van race scenario.");
      return;
    }

    const target = primaryPick.shelter;
    const fallbackPick = pickBestCandidateShelter(list, target.lat, target.lng, {
      excludeIds: [target.shelter_id],
    });

    const baseVans = buildInitialVans();
    const v1 = baseVans[0];
    const v2 = baseVans[1];
    const b1 = computeBearing(v1.position[0], v1.position[1], target.lat, target.lng);
    const b2 = computeBearing(v2.position[0], v2.position[1], target.lat, target.lng);

    setVans((prev) =>
      prev.map((v) => {
        if (v.id === "van-1") {
          return {
            ...v1,
            targetShelterId: target.shelter_id,
            targetShelterName: target.name,
            headingDeg: b1.degrees,
            status: "en_route",
            etaSec: 18,
            note: `Racing toward ${target.shelter_id} (SIMULATION)`,
          };
        }
        if (v.id === "van-2") {
          return {
            ...v2,
            targetShelterId: target.shelter_id,
            targetShelterName: target.name,
            headingDeg: b2.degrees,
            status: "en_route",
            etaSec: 22,
            note: `Racing toward ${target.shelter_id} (SIMULATION)`,
          };
        }
        return v;
      })
    );
    setIsPlaying(true);

    if (!dryRun && isVolunteer) {
      const bedLabel = await pickFirstAvailableBedLabel(target.shelter_id);
      if (!bedLabel) {
        pushFleetEvent("warn", `No AVAILABLE bed at ${target.shelter_id} for live 2-van race.`);
        return;
      }
      const [r1, r2] = await Promise.allSettled([
        createHold(
          target.shelter_id,
          { bed_ids: [bedLabel], demo_mode: true, volunteer_label: "Van #1 Race [SIM]" },
          { token: token || undefined, note: `Sim Race Van #1 ${target.shelter_id}/${bedLabel}` }
        ),
        createHold(
          target.shelter_id,
          { bed_ids: [bedLabel], demo_mode: true, volunteer_label: "Van #2 Race [SIM]" },
          { token: token || undefined, note: `Sim Race Van #2 ${target.shelter_id}/${bedLabel}` }
        ),
      ]);

      const winnerIsOne = r1.status === "fulfilled";
      const winnerRes = winnerIsOne ? r1.value : r2.status === "fulfilled" ? r2.value : null;
      const loserErr = winnerIsOne ? (r2.status === "rejected" ? r2.reason : null) : r1.reason;
      const fallbackShelterId =
        loserErr?.data?.fallback?.shelter_id || fallbackPick?.shelter?.shelter_id || null;

      setVans((prev) =>
        prev.map((v) => {
          if (v.id === (winnerIsOne ? "van-1" : "van-2") && winnerRes) {
            return {
              ...v,
              status: "holding",
              holdId: winnerRes.hold_id,
              pickupCode: winnerRes.pickup_code,
              note: `200 OK Winner on ${bedLabel} (${winnerRes.hold_id})`,
            };
          }
          if (v.id === (winnerIsOne ? "van-2" : "van-1")) {
            const rerouteTarget = list.find((s) => s.shelter_id === fallbackShelterId) || fallbackPick?.shelter;
            return {
              ...v,
              status: rerouteTarget ? "rerouted" : "idle",
              targetShelterId: rerouteTarget?.shelter_id || null,
              targetShelterName: rerouteTarget?.name || "",
              note: rerouteTarget
                ? `409 Conflict -> Rerouted to ${rerouteTarget.shelter_id}`
                : "409 Conflict (no fallback shelter)",
            };
          }
          return v;
        })
      );
      pushFleetEvent(
        "api",
        `Live Race on ${target.shelter_id}/${bedLabel}: 200 OK (${winnerRes?.hold_id || "?"}) vs 409 Conflict -> reroute ${
          fallbackShelterId || "none"
        }.`
      );
      onApiMutated?.();
      return;
    }

    pushFleetEvent(
      "sim",
      `Dry-run race launched: Van #1 & Van #2 targeting ${target.shelter_id} (${target.name}).`
    );

    scheduleSafeTimeout(() => {
      const rerouteTarget = fallbackPick?.shelter || null;
      setVans((prev) =>
        prev.map((v) => {
          if (v.id === "van-1") {
            return {
              ...v,
              status: "holding",
              holdId: "SIM-H-RACE1",
              pickupCode: "4821",
              note: `Simulated 200 OK Winner at ${target.shelter_id}`,
            };
          }
          if (v.id === "van-2") {
            return {
              ...v,
              status: rerouteTarget ? "rerouted" : "idle",
              targetShelterId: rerouteTarget?.shelter_id || null,
              targetShelterName: rerouteTarget?.name || "",
              headingDeg: rerouteTarget
                ? computeBearing(v.position[0], v.position[1], rerouteTarget.lat, rerouteTarget.lng).degrees
                : v.headingDeg,
              etaSec: rerouteTarget ? 28 : 0,
              note: rerouteTarget
                ? `Simulated 409 Conflict -> Rerouted to ${rerouteTarget.shelter_id}`
                : "Simulated 409 Conflict",
            };
          }
          return v;
        })
      );
      pushFleetEvent(
        "sim",
        `Dry-run race resolved: Van #1 holds ${target.shelter_id}; Van #2 received 409 -> rerouted to ${
          rerouteTarget?.shelter_id || "none"
        }.`
      );
    }, 900);
  }, [
    dryRun,
    enabled,
    isVolunteer,
    onApiMutated,
    origin?.lat,
    origin?.lng,
    pushFleetEvent,
    scheduleSafeTimeout,
    token,
  ]);

  const simulateGhostExpiry = useCallback(() => {
    if (!enabled) return;
    const current = vansRef.current;
    const holdingVan = current.find((v) => v.status === "holding" || v.status === "en_route");
    if (holdingVan) {
      const prevTarget = holdingVan.targetShelterId;
      setVans((prev) =>
        prev.map((v) =>
          v.id === holdingVan.id
            ? {
                ...v,
                status: "idle",
                targetShelterId: null,
                targetShelterName: "",
                holdId: null,
                pickupCode: null,
                etaSec: 0,
                note: `Expired unconfirmed hold at ${prevTarget} — bed returned ○ AVAILABLE`,
              }
            : v
        )
      );
      pushFleetEvent(
        "sim",
        `Ghost expiry: ${holdingVan.label} did not check in at ${prevTarget}; hold expired and bed released (SIMULATION).`
      );
      return;
    }

    // Seed Van #3 briefly into holding, then expire after 1.2s for clear demo visibility
    const list = sheltersRef.current || [];
    const sample =
      list.find((s) => s.verified_status === "VERIFIED" && s.available_beds > 0) || list[0];
    if (!sample) return;

    setVans((prev) =>
      prev.map((v) =>
        v.id === "van-3"
          ? {
              ...v,
              position: [sample.lat, sample.lng],
              targetShelterId: sample.shelter_id,
              targetShelterName: sample.name,
              status: "holding",
              holdId: "SIM-GHOST",
              pickupCode: "9042",
              etaSec: 0,
              note: `Holding ${sample.shelter_id}; simulating 15s timeout...`,
            }
          : v
      )
    );
    pushFleetEvent("sim", `Van #3 simulated hold SIM-GHOST at ${sample.shelter_id} (expiring in 1.2s)...`);

    scheduleSafeTimeout(() => {
      setVans((prev) =>
        prev.map((v) =>
          v.id === "van-3"
            ? {
                ...v,
                status: "idle",
                targetShelterId: null,
                targetShelterName: "",
                holdId: null,
                pickupCode: null,
                etaSec: 0,
                note: `Ghost hold SIM-GHOST expired at ${sample.shelter_id} -> ○ AVAILABLE`,
              }
            : v
        )
      );
      pushFleetEvent(
        "sim",
        `Ghost expiry complete: SIM-GHOST at ${sample.shelter_id} auto-released without check-in (SIMULATION).`
      );
    }, 1200);
  }, [enabled, pushFleetEvent, scheduleSafeTimeout]);

  return {
    vans,
    isPlaying,
    setIsPlaying,
    speedMultiplier,
    setSpeedMultiplier,
    dryRun,
    setDryRun,
    fleetEvents,
    dispatchNearestVan,
    triggerRaceScenario,
    simulateGhostExpiry,
    resetFleet,
  };
}
