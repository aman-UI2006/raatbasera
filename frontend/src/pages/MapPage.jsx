import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { getShelters } from "../api/client.js";
import Banner from "../components/ui/Banner.jsx";
import Button from "../components/ui/Button.jsx";
import Card from "../components/ui/Card.jsx";
import StatusTag from "../components/ui/StatusTag.jsx";
import { UnlinkedMapIllustration } from "../components/Visuals.jsx";
import {
  DEFAULT_CENTER,
  DELHI_NCR_PRESETS,
  DISPATCH_FILTERS,
  GPS_STALE_AFTER_SEC,
  NEUTRAL_FALLBACK_CENTER,
  SIMULATED_VANS_INITIAL,
  TILE_ATTRIBUTION,
  TILE_URL,
  haversineKm,
  isWithinDelhiNcr,
  matchesShelterFilter,
  pickNearestShelterForPoint,
  rankSheltersForDispatch,
} from "../config/mapConfig.js";
import { SHELTER_STATUS_MAP, formatHeartbeatAge } from "../config/statusMap.js";
import { useAuth } from "../hooks/useAuth.js";
import { usePolling } from "../hooks/usePolling.js";
import { useSimulatedFleet } from "../hooks/useSimulatedFleet.js";

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatTimeFromEpoch(epochSec) {
  if (!epochSec) return "";
  return new Date(epochSec * 1000).toLocaleTimeString();
}

function getShelterDisplayNumber(shelterId, fallbackIndex) {
  const digits = String(shelterId || "").replace(/\D/g, "");
  const num = Number.parseInt(digits, 10);
  return Number.isFinite(num) && num > 0 ? num : fallbackIndex + 1;
}

function projectToPx(lat, lng, zoom) {
  const scale = 256 * Math.pow(2, zoom);
  const x = ((lng + 180) / 360) * scale;
  const clampedLat = Math.max(-85, Math.min(85, lat));
  const sinLat = Math.sin((clampedLat * Math.PI) / 180);
  const y = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale;
  return [x, y];
}

function unprojectFromPx(x, y, zoom) {
  const scale = 256 * Math.pow(2, zoom);
  const lng = (x / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / scale;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return [Number(lat.toFixed(6)), Number(lng.toFixed(6))];
}

function computeScatterLayout(shelters, zoomLevel) {
  if (!shelters || shelters.length === 0) {
    return { items: [], zones: [] };
  }

  const zoom = zoomLevel || 11.5;
  const ordered = [...shelters]
    .sort((a, b) => String(a.shelter_id).localeCompare(String(b.shelter_id)))
    .map((s, idx) => {
      const [px, py] = projectToPx(Number(s.lat), Number(s.lng), zoom);
      return {
        shelter: s,
        badgeNum: getShelterDisplayNumber(s.shelter_id, idx),
        px,
        py,
      };
    });

  // Group any shelters whose rendered centers sit within 96px on screen
  const CLUSTER_PX = 96;
  const MIN_SEP_PX = 88;
  const visited = new Set();
  const clusters = [];

  for (let i = 0; i < ordered.length; i += 1) {
    const seed = ordered[i];
    if (visited.has(seed.shelter.shelter_id)) continue;
    visited.add(seed.shelter.shelter_id);
    const group = [seed];
    const queue = [seed];

    while (queue.length > 0) {
      const cur = queue.shift();
      for (let j = 0; j < ordered.length; j += 1) {
        const cand = ordered[j];
        if (visited.has(cand.shelter.shelter_id)) continue;
        const distPx = Math.hypot(cur.px - cand.px, cur.py - cand.py);
        if (distPx <= CLUSTER_PX) {
          visited.add(cand.shelter.shelter_id);
          group.push(cand);
          queue.push(cand);
        }
      }
    }
    clusters.push(group);
  }

  const items = [];
  const zones = [];

  clusters.forEach((group) => {
    if (group.length === 1) {
      const only = group[0];
      items.push({
        shelter: only.shelter,
        badgeNum: only.badgeNum,
        displayLat: only.shelter.lat,
        displayLng: only.shelter.lng,
        scattered: false,
      });
      return;
    }

    const centerLat =
      group.reduce((acc, g) => acc + Number(g.shelter.lat), 0) / group.length;
    const centerLng =
      group.reduce((acc, g) => acc + Number(g.shelter.lng), 0) / group.length;
    const [cx, cy] = projectToPx(centerLat, centerLng, zoom);
    const radiusPx =
      group.length === 2
        ? Math.ceil(MIN_SEP_PX / 2)
        : Math.max(44, Math.ceil(MIN_SEP_PX / (2 * Math.sin(Math.PI / group.length))));

    let maxDistKm = 0;
    group.forEach((entry, idx) => {
      const angle = (2 * Math.PI * idx) / group.length - Math.PI / 5;
      const [displayLat, displayLng] = unprojectFromPx(
        cx + Math.cos(angle) * radiusPx,
        cy + Math.sin(angle) * radiusPx,
        zoom
      );
      const radialKm = haversineKm(centerLat, centerLng, displayLat, displayLng);
      if (radialKm > maxDistKm) maxDistKm = radialKm;
      items.push({
        shelter: entry.shelter,
        badgeNum: entry.badgeNum,
        displayLat,
        displayLng,
        scattered: true,
      });
    });

    zones.push({
      centerLat,
      centerLng,
      radiusMeters: Math.max(480, Math.round((maxDistKm + 0.35) * 1000)),
      count: group.length,
    });
  });

  return { items, zones };
}

function getVanAvoidanceCoords(vanPos, shelterItems, zoomLevel) {
  if (!shelterItems || shelterItems.length === 0) return vanPos;
  const zoom = zoomLevel || 11.5;
  let [vx, vy] = projectToPx(Number(vanPos[0]), Number(vanPos[1]), zoom);
  const MIN_CLEARANCE_PX = 68;

  for (let i = 0; i < shelterItems.length; i += 1) {
    const item = shelterItems[i];
    const [sx, sy] = projectToPx(Number(item.displayLat), Number(item.displayLng), zoom);
    const dx = vx - sx;
    const dy = vy - sy;
    const dist = Math.hypot(dx, dy);
    if (dist < MIN_CLEARANCE_PX) {
      const angle = dist > 0.5 ? Math.atan2(dy, dx) : -Math.PI / 4;
      vx = sx + Math.cos(angle) * MIN_CLEARANCE_PX;
      vy = sy + Math.sin(angle) * MIN_CLEARANCE_PX;
    }
  }
  return unprojectFromPx(vx, vy, zoom);
}

function getAccuracyTier(accuracyMeters) {
  const acc = Number(accuracyMeters);
  if (!Number.isFinite(acc) || acc <= 0) return "approximate";
  if (acc <= 100) return "street";
  if (acc <= 2000) return "neighborhood";
  return "approximate";
}

export default function MapPage() {
  const navigate = useNavigate();
  const {
    authMode,
    isWarden,
    isLiveUnlinked,
    isSimulationMode,
    enterSimulationMode,
    exitSimulationMode,
  } = useAuth();
  const fleetEnabled = isSimulationMode || authMode === "sandbox";

  const [selectedPreset, setSelectedPreset] = useState(() =>
    isLiveUnlinked ? "" : DELHI_NCR_PRESETS[0].id
  );
  const [originMode, setOriginMode] = useState(() =>
    isLiveUnlinked ? "unshared" : "landmark_preset"
  );
  const [origin, setOrigin] = useState(() =>
    isLiveUnlinked
      ? {
          lat: NEUTRAL_FALLBACK_CENTER.lat,
          lng: NEUTRAL_FALLBACK_CENTER.lng,
          label: NEUTRAL_FALLBACK_CENTER.label,
          accuracyMeters: null,
          capturedAt: null,
        }
      : {
          lat: DELHI_NCR_PRESETS[0].lat,
          lng: DELHI_NCR_PRESETS[0].lng,
          label: DELHI_NCR_PRESETS[0].label,
          accuracyMeters: null,
          capturedAt: null,
        }
  );

  const [geoState, setGeoState] = useState(() => (isLiveUnlinked ? "unshared" : "idle"));
  const [fallbackActive, setFallbackActive] = useState(false);
  const [geoMessage, setGeoMessage] = useState("");
  const [watchEnabled, setWatchEnabled] = useState(false);
  const [activeFilter, setActiveFilter] = useState("ALL");
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  const [copiedCoords, setCopiedCoords] = useState(false);
  const [selectedShelterId, setSelectedShelterId] = useState(null);
  const [mapZoom, setMapZoom] = useState(() => (isLiveUnlinked ? NEUTRAL_FALLBACK_CENTER.zoom : 12));

  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const markersLayerRef = useRef(null);
  const vanLoopLayerRef = useRef(null);
  const vanRouteLayerRef = useRef(null);
  const vanLayerRef = useRef(null);
  const shelterMarkersRef = useRef(new Map());
  const vanMarkersRef = useRef(new Map());
  const rankedSheltersRef = useRef([]);
  const watchIdRef = useRef(null);
  const hasFittedBoundsRef = useRef(false);
  const targetZoomRef = useRef(isLiveUnlinked ? NEUTRAL_FALLBACK_CENTER.zoom : 12);
  const shouldRecenterRef = useRef(false);
  const manualPinHandlerRef = useRef(null);
  const prevUnlinkedRef = useRef(isLiveUnlinked);

  const stopWatch = useCallback(() => {
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setWatchEnabled(false);
  }, []);

  useEffect(() => {
    const timer = setInterval(() => {
      setNowSec(Math.floor(Date.now() / 1000));
    }, 10000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    };
  }, []);

  // Re-align map origin cleanly when toggling between live_unlinked and simulation modes
  useEffect(() => {
    if (prevUnlinkedRef.current === isLiveUnlinked) return;
    prevUnlinkedRef.current = isLiveUnlinked;

    if (isLiveUnlinked) {
      hasFittedBoundsRef.current = false;
      setFallbackActive(false);
      setGeoMessage("");
      setSelectedShelterId(null);
      if (originMode === "landmark_preset") {
        setSelectedPreset("");
        setOriginMode("unshared");
        setGeoState("unshared");
        targetZoomRef.current = NEUTRAL_FALLBACK_CENTER.zoom;
        shouldRecenterRef.current = true;
        setOrigin({
          lat: NEUTRAL_FALLBACK_CENTER.lat,
          lng: NEUTRAL_FALLBACK_CENTER.lng,
          label: NEUTRAL_FALLBACK_CENTER.label,
          accuracyMeters: null,
          capturedAt: null,
        });
      }
    } else {
      stopWatch();
      hasFittedBoundsRef.current = false;
      setFallbackActive(false);
      setGeoMessage("");
      const keepExistingDelhiOrigin =
        (originMode === "gps_live" || originMode === "manual_pin") &&
        isWithinDelhiNcr(origin.lat, origin.lng);
      if (!keepExistingDelhiOrigin) {
        const preset = DELHI_NCR_PRESETS[0];
        setSelectedPreset(preset.id);
        setOriginMode("landmark_preset");
        setGeoState("idle");
        targetZoomRef.current = 12;
        shouldRecenterRef.current = true;
        setOrigin({
          lat: preset.lat,
          lng: preset.lng,
          label: preset.label,
          accuracyMeters: null,
          capturedAt: null,
        });
      }
    }
  }, [isLiveUnlinked, origin.lat, origin.lng, originMode, stopWatch]);

  const isStale = Boolean(
    originMode === "gps_live" &&
      origin.capturedAt &&
      nowSec - origin.capturedAt > GPS_STALE_AFTER_SEC
  );
  const accuracyTier = originMode === "gps_live" ? getAccuracyTier(origin.accuracyMeters) : null;

  const fetchShelters = useCallback(
    ({ signal } = {}) =>
      getShelters({ lat: origin.lat, lng: origin.lng, note: "Map refresh", signal }),
    [origin.lat, origin.lng]
  );

  const { data, loading, error, refreshNow } = usePolling(fetchShelters, {
    intervalMs: 5000,
    enabled: !isLiveUnlinked,
  });

  useEffect(() => {
    if (!isLiveUnlinked) {
      refreshNow();
    }
  }, [isLiveUnlinked, origin.lat, origin.lng, refreshNow]);

  const rawShelters = isLiveUnlinked ? [] : data?.shelters || [];

  const rankedShelters = useMemo(
    () => rankSheltersForDispatch(rawShelters, origin.lat, origin.lng),
    [rawShelters, origin.lat, origin.lng]
  );
  rankedSheltersRef.current = rankedShelters;

  const nearestVerified = useMemo(
    () =>
      rankedShelters.find(
        (s) => s.verified_status === "VERIFIED" && Number(s.available_beds || 0) > 0
      ) || null,
    [rankedShelters]
  );

  const activeRouteShelter = useMemo(
    () =>
      (selectedShelterId
        ? rankedShelters.find((s) => s.shelter_id === selectedShelterId)
        : null) || nearestVerified,
    [nearestVerified, rankedShelters, selectedShelterId]
  );

  const filteredShelters = useMemo(
    () => rankedShelters.filter((s) => matchesShelterFilter(s, activeFilter)),
    [rankedShelters, activeFilter]
  );

  const filterCounts = useMemo(() => {
    const counts = {};
    DISPATCH_FILTERS.forEach((f) => {
      counts[f.key] = rankedShelters.filter((s) => matchesShelterFilter(s, f.key)).length;
    });
    return counts;
  }, [rankedShelters]);

  const fleet = useSimulatedFleet({ enabled: fleetEnabled });

  const vanNearest = useMemo(() => {
    if (!fleetEnabled || !fleet.selectedVan || rankedShelters.length === 0) return null;
    return pickNearestShelterForPoint(
      rankedShelters,
      fleet.selectedVan.position[0],
      fleet.selectedVan.position[1]
    );
  }, [fleet.selectedVan, fleetEnabled, rankedShelters]);

  const inspectedShelter = vanNearest?.shelter || activeRouteShelter || null;
  const showUnverifiedGuidance = Boolean(
    !isLiveUnlinked && inspectedShelter && inspectedShelter.verified_status === "UNVERIFIED"
  );

  manualPinHandlerRef.current = (rawLat, rawLng) => {
    if (!isLiveUnlinked) return;
    stopWatch();
    const lat = Number(rawLat.toFixed(4));
    const lng = Number(rawLng.toFixed(4));
    setSelectedPreset("");
    setOriginMode("manual_pin");
    setFallbackActive(false);
    setGeoState("manual_pin");
    setGeoMessage("");
    shouldRecenterRef.current = false;
    setOrigin({
      lat,
      lng,
      label: "Manual Pin",
      accuracyMeters: null,
      capturedAt: Math.floor(Date.now() / 1000),
    });
  };

  // Initialize Leaflet map once
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return undefined;

    const map = L.map(mapContainerRef.current, {
      center: [origin.lat, origin.lng],
      zoom: isLiveUnlinked ? NEUTRAL_FALLBACK_CENTER.zoom : 12,
    });

    L.tileLayer(TILE_URL, {
      attribution: TILE_ATTRIBUTION,
      maxZoom: 19,
    }).addTo(map);

    const loopLayer = L.layerGroup().addTo(map);
    const routeLayer = L.layerGroup().addTo(map);
    const layer = L.layerGroup().addTo(map);
    const vanLayer = L.layerGroup().addTo(map);
    map.on("click", (e) => {
      manualPinHandlerRef.current?.(e.latlng.lat, e.latlng.lng);
    });
    map.on("zoomend", () => {
      setMapZoom(map.getZoom());
    });

    mapInstanceRef.current = map;
    vanLoopLayerRef.current = loopLayer;
    vanRouteLayerRef.current = routeLayer;
    markersLayerRef.current = layer;
    vanLayerRef.current = vanLayer;

    return () => {
      map.remove();
      mapInstanceRef.current = null;
      vanLoopLayerRef.current = null;
      vanRouteLayerRef.current = null;
      markersLayerRef.current = null;
      vanLayerRef.current = null;
      shelterMarkersRef.current.clear();
      vanMarkersRef.current.clear();
    };
  }, []);

  // Recenter only on explicit location/preset/mode switch
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (map && shouldRecenterRef.current) {
      shouldRecenterRef.current = false;
      map.setView([origin.lat, origin.lng], targetZoomRef.current || 12);
    }
  }, [origin.lat, origin.lng]);

  const scatterLayout = useMemo(
    () => computeScatterLayout(rankedShelters, mapZoom),
    [rankedShelters, mapZoom]
  );

  const displayCoordByShelterId = useMemo(() => {
    const map = new Map();
    scatterLayout.items.forEach((item) => {
      map.set(item.shelter.shelter_id, [item.displayLat, item.displayLng]);
    });
    return map;
  }, [scatterLayout]);

  const badgeNumByShelterId = useMemo(() => {
    const map = new Map();
    scatterLayout.items.forEach((item) => {
      map.set(item.shelter.shelter_id, item.badgeNum);
    });
    return map;
  }, [scatterLayout]);

  // Render origin, circled dispatch zone, scattered shelter pins with leader lines, and origin route
  useEffect(() => {
    const map = mapInstanceRef.current;
    const layer = markersLayerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();
    shelterMarkersRef.current.clear();

    if (isLiveUnlinked && originMode === "gps_live" && origin.accuracyMeters > 0) {
      L.circle([origin.lat, origin.lng], {
        radius: Math.min(origin.accuracyMeters, 3000),
        color: "#1d4ed8",
        fillColor: "#3b82f6",
        fillOpacity: 0.08,
        weight: 1,
      }).addTo(layer);
    }

    if (originMode !== "unshared") {
      const originPopupLines = [
        `<strong>Origin (${escapeHtml(originMode.replace("_", " "))})</strong>`,
        escapeHtml(origin.label),
        `${origin.lat}, ${origin.lng}`,
      ];
      if (originMode === "gps_live" && origin.accuracyMeters) {
        originPopupLines.push(
          `Accuracy: ±${origin.accuracyMeters}m (${escapeHtml(formatTimeFromEpoch(origin.capturedAt))})`
        );
      }

      L.circleMarker([origin.lat, origin.lng], {
        radius: 7,
        color: "#1e3a8a",
        fillColor: originMode === "manual_pin" ? "#7c3aed" : "#1d4ed8",
        fillOpacity: 0.95,
        weight: 2,
      })
        .bindPopup(originPopupLines.join("<br/>"))
        .addTo(layer);
    }

    if (isLiveUnlinked) {
      return;
    }

    // Circled dispatch zone around clustered shelters so overlapping pins stay clearly grouped
    scatterLayout.zones.forEach((zone) => {
      L.circle([zone.centerLat, zone.centerLng], {
        radius: zone.radiusMeters,
        color: "#1d4ed8",
        fillColor: "#3b82f6",
        fillOpacity: 0.06,
        weight: 1.5,
        dashArray: "5 5",
        interactive: false,
      }).addTo(layer);
    });

    // Origin -> active shelter dashed line when no van is selected
    if (!fleet.selectedVanId && activeRouteShelter) {
      const routeMeta =
        SHELTER_STATUS_MAP[activeRouteShelter.display_status] || SHELTER_STATUS_MAP.UNVERIFIED;
      const targetCoords = displayCoordByShelterId.get(activeRouteShelter.shelter_id) || [
        activeRouteShelter.lat,
        activeRouteShelter.lng,
      ];
      L.polyline(
        [
          [origin.lat, origin.lng],
          targetCoords,
        ],
        {
          color: routeMeta.markerHex,
          weight: 2.5,
          dashArray: "6 6",
          opacity: 0.8,
        }
      ).addTo(layer);
    }

    const highlightedId = vanNearest?.shelter?.shelter_id || activeRouteShelter?.shelter_id || null;

    scatterLayout.items.forEach(({ shelter: s, badgeNum, displayLat, displayLng, scattered }) => {
      const styleMeta = SHELTER_STATUS_MAP[s.display_status] || SHELTER_STATUS_MAP.UNVERIFIED;
      const isHighlighted = highlightedId === s.shelter_id;

      if (scattered) {
        L.polyline(
          [
            [s.lat, s.lng],
            [displayLat, displayLng],
          ],
          {
            color: styleMeta.markerHex,
            weight: 1.5,
            dashArray: "2 4",
            opacity: 0.7,
            interactive: false,
          }
        ).addTo(layer);

        L.circleMarker([s.lat, s.lng], {
          radius: 3,
          color: "#ffffff",
          fillColor: styleMeta.markerHex,
          fillOpacity: 0.95,
          weight: 1.2,
          interactive: false,
        }).addTo(layer);
      }

      const icon = L.divIcon({
        className: "",
        iconSize: [48, 48],
        iconAnchor: [24, 24],
        popupAnchor: [0, -22],
        html: `
          <div class="rb-shelter-marker ${isHighlighted ? "rb-shelter-marker--active" : ""}" style="border-color:${styleMeta.markerHex};" title="#${badgeNum} ${escapeHtml(s.shelter_id)}: ${Number(s.available_beds)}/${Number(s.total_beds)} beds open">
            <span class="rb-shelter-pin-frame">
              <img src="/visuals/rb-shelter-pin.png" alt="" class="rb-shelter-pin-img" />
            </span>
            <span class="rb-shelter-count-badge" style="background:${styleMeta.markerHex};">
              ${badgeNum}
            </span>
          </div>
        `,
      });

      const popupHtml = `
        <div style="min-width:205px;font-family:sans-serif;font-size:13px;">
          <div style="font-weight:700;margin-bottom:4px;">#${badgeNum} · ${escapeHtml(s.name)}</div>
          <div style="margin-bottom:4px;">Status: <strong>${escapeHtml(styleMeta.label)}</strong></div>
          <div style="margin-bottom:4px;">Open Beds: <strong>${s.available_beds}/${s.total_beds}</strong></div>
          <div style="margin-bottom:4px;">Distance: <strong>${s.displayDistanceKm} km (${escapeHtml(
        s.bearing.cardinal
      )} ${s.bearing.degrees}&deg;)</strong></div>
          <div style="margin-bottom:8px;">Patrol ETA: <strong>${escapeHtml(s.etaBand.label)}</strong></div>
          <button type="button" data-shelter-nav="${escapeHtml(
            s.shelter_id
          )}" style="padding:5px 10px;background:#1d4ed8;color:#fff;border:none;border-radius:4px;cursor:pointer;font-weight:600;">
            Open Bed Grid
          </button>
        </div>
      `;

      const marker = L.marker([displayLat, displayLng], { icon }).bindPopup(popupHtml);
      marker.on("click", () => {
        fleet.clearSelectedVan();
        setSelectedShelterId(s.shelter_id);
      });
      marker.on("popupopen", (e) => {
        const btn = e.popup.getElement()?.querySelector("[data-shelter-nav]");
        if (btn) {
          btn.addEventListener(
            "click",
            () => {
              navigate(`/shelters/${s.shelter_id}`, { state: { from: "/map" } });
            },
            { once: true }
          );
        }
      });
      marker.addTo(layer);
      shelterMarkersRef.current.set(s.shelter_id, marker);
    });

    if (rankedShelters.length > 0 && !hasFittedBoundsRef.current) {
      const allPoints = [
        ...rankedShelters.map((s) => [s.lat, s.lng]),
        ...(fleetEnabled
          ? SIMULATED_VANS_INITIAL.flatMap((v) => v.patrolWaypoints || [v.position])
          : []),
      ];
      const bounds = L.latLngBounds(allPoints);
      map.fitBounds(bounds, { padding: [44, 44], maxZoom: 12 });
      hasFittedBoundsRef.current = true;
    }
  }, [
    isLiveUnlinked,
    fleetEnabled,
    fleet.selectedVanId,
    fleet.clearSelectedVan,
    vanNearest?.shelter?.shelter_id,
    rankedShelters,
    scatterLayout,
    displayCoordByShelterId,
    activeRouteShelter,
    origin,
    originMode,
    navigate,
  ]);

  // Subtle ambient patrol loops for simulated vans (SIMULATION Client-Side Motion)
  useEffect(() => {
    const loopLayer = vanLoopLayerRef.current;
    if (!loopLayer) return;
    loopLayer.clearLayers();

    if (isLiveUnlinked || !fleetEnabled) return;

    SIMULATED_VANS_INITIAL.forEach((van) => {
      if (!van.patrolWaypoints?.length) return;
      L.polyline([...van.patrolWaypoints, van.patrolWaypoints[0]], {
        color: "#1d4ed8",
        weight: 2,
        dashArray: "5 7",
        opacity: 0.36,
        interactive: false,
      }).addTo(loopLayer);
    });
  }, [isLiveUnlinked, fleetEnabled]);

  // Single highlighted dashed route polyline when a simulated van is clicked
  useEffect(() => {
    const routeLayer = vanRouteLayerRef.current;
    if (!routeLayer) return;
    routeLayer.clearLayers();

    if (isLiveUnlinked || !fleetEnabled || !fleet.selectedVan || !vanNearest?.shelter) return;

    const routeMeta =
      SHELTER_STATUS_MAP[vanNearest.shelter.display_status] || SHELTER_STATUS_MAP.UNVERIFIED;
    const targetCoords = displayCoordByShelterId.get(vanNearest.shelter.shelter_id) || [
      vanNearest.shelter.lat,
      vanNearest.shelter.lng,
    ];
    const vanDisplayPos = getVanAvoidanceCoords(
      fleet.selectedVan.position,
      scatterLayout.items,
      mapZoom
    );
    L.polyline(
      [vanDisplayPos, targetCoords],
      {
        color: routeMeta.markerHex,
        weight: 3.5,
        dashArray: "8 6",
        opacity: 0.95,
      }
    )
      .bindTooltip(
        `SIMULATION (Client-Side Motion): ${escapeHtml(fleet.selectedVan.label)} -> ${escapeHtml(
          vanNearest.shelter.shelter_id
        )}`
      )
      .addTo(routeLayer);
  }, [
    isLiveUnlinked,
    fleetEnabled,
    fleet.selectedVan,
    vanNearest,
    displayCoordByShelterId,
    scatterLayout.items,
    mapZoom,
  ]);

  // Persistent GPU-gliding 3D markers for ambient simulated patrol vans
  useEffect(() => {
    const vanLayer = vanLayerRef.current;
    if (!vanLayer) return;

    if (isLiveUnlinked || !fleetEnabled) {
      vanLayer.clearLayers();
      vanMarkersRef.current.clear();
      return;
    }

    fleet.vans.forEach((van) => {
      const isVanSelected = fleet.selectedVanId === van.id;
      const heading = Number(van.headingDeg || 0);
      // Side-profile 3D van artwork faces bottom-left (West); mirror horizontally when heading East (<= 180)
      const flipX = heading <= 180 ? -1 : 1;
      const visualPos = getVanAvoidanceCoords(van.position, scatterLayout.items, mapZoom);
      const existing = vanMarkersRef.current.get(van.id);

      if (existing) {
        existing._truePos = van.position;
        existing.setLatLng(visualPos);
        const el = existing.getElement();
        if (el) {
          const ring = el.querySelector(".rb-van-heading-ring");
          if (ring) {
            ring.style.transform = `rotate(${heading}deg)`;
          }
          const badge = el.querySelector(".rb-van-marker");
          if (badge) {
            badge.classList.toggle("rb-van-marker--selected", isVanSelected);
          }
          const img = el.querySelector(".rb-van-pin-img");
          if (img) {
            img.style.transform = `scaleX(${flipX})`;
          }
          const pulse = el.querySelector(".rb-van-pulse");
          if (pulse) {
            pulse.style.display = isVanSelected ? "block" : "none";
          }
        }
        return;
      }

      const vanIcon = L.divIcon({
        className: "rb-van-leaflet-icon",
        iconSize: [44, 44],
        iconAnchor: [22, 22],
        html: `
          <div class="rb-van-wrap" title="SIMULATION (Client-Side Motion): ${escapeHtml(van.label)} — click to route">
            <div class="rb-van-radar-ring"></div>
            <div class="rb-van-pulse" style="display:${isVanSelected ? "block" : "none"};"></div>
            <div class="rb-van-heading-ring" style="transform:rotate(${heading}deg);">
              <span class="rb-van-nav-cone"></span>
              <span class="rb-van-chevron"></span>
            </div>
            <div class="rb-van-marker ${isVanSelected ? "rb-van-marker--selected" : ""}">
              <img src="/visuals/rb-van-side-3d.png" alt="" class="rb-van-pin-img" style="transform:scaleX(${flipX});" />
            </div>
            <span class="rb-van-tag">${escapeHtml(van.shortCode)}</span>
          </div>
        `,
      });

      const vanMarker = L.marker(visualPos, { icon: vanIcon, zIndexOffset: 600 });
      vanMarker._truePos = van.position;
      vanMarker.on("click", () => {
        fleet.selectVan(van.id);
        const [tLat, tLng] = vanMarker._truePos || [
          vanMarker.getLatLng().lat,
          vanMarker.getLatLng().lng,
        ];
        const nearest = pickNearestShelterForPoint(rankedSheltersRef.current, tLat, tLng);
        if (nearest?.shelter) {
          setSelectedShelterId(nearest.shelter.shelter_id);
        }
      });
      vanMarker.bindTooltip(
        `SIMULATION (Client-Side Motion): ${escapeHtml(van.shortCode)} · ${escapeHtml(van.label)}`
      );
      vanMarker.addTo(vanLayer);
      vanMarkersRef.current.set(van.id, vanMarker);
    });
  }, [
    isLiveUnlinked,
    fleetEnabled,
    fleet.vans,
    fleet.selectedVanId,
    fleet.selectVan,
    scatterLayout.items,
    mapZoom,
  ]);

  const applyLandmarkPreset = (presetId) => {
    if (isLiveUnlinked) return;
    stopWatch();
    fleet.clearSelectedVan();
    const resolvedId = presetId || DELHI_NCR_PRESETS[0].id;
    const preset = DELHI_NCR_PRESETS.find((p) => p.id === resolvedId) || DELHI_NCR_PRESETS[0];
    setSelectedPreset(preset.id);
    setOriginMode("landmark_preset");
    setGeoState("idle");
    setFallbackActive(false);
    setGeoMessage("");
    targetZoomRef.current = 12;
    shouldRecenterRef.current = true;
    setOrigin({
      lat: preset.lat,
      lng: preset.lng,
      label: preset.label,
      accuracyMeters: null,
      capturedAt: null,
    });
  };

  const handlePresetChange = (e) => {
    applyLandmarkPreset(e.target.value);
  };

  const fallbackToDefault = useCallback(
    (nextState, message) => {
      stopWatch();
      setGeoState(nextState);
      setFallbackActive(true);
      setGeoMessage(message);
      setSelectedPreset("");
      if (isLiveUnlinked) {
        setOriginMode("unshared");
        targetZoomRef.current = NEUTRAL_FALLBACK_CENTER.zoom;
        shouldRecenterRef.current = true;
        setOrigin({
          lat: NEUTRAL_FALLBACK_CENTER.lat,
          lng: NEUTRAL_FALLBACK_CENTER.lng,
          label: NEUTRAL_FALLBACK_CENTER.label,
          accuracyMeters: null,
          capturedAt: null,
        });
      } else {
        setOriginMode("landmark_preset");
        targetZoomRef.current = 12;
        shouldRecenterRef.current = true;
        setOrigin({
          lat: DEFAULT_CENTER.lat,
          lng: DEFAULT_CENTER.lng,
          label: DEFAULT_CENTER.label,
          accuracyMeters: null,
          capturedAt: null,
        });
      }
    },
    [isLiveUnlinked, stopWatch]
  );

  const handleGpsPosition = useCallback(
    (pos) => {
      if (!isLiveUnlinked) return;
      const lat = Number(pos.coords.latitude.toFixed(4));
      const lng = Number(pos.coords.longitude.toFixed(4));
      const accuracyMeters = pos.coords.accuracy ? Math.round(pos.coords.accuracy) : null;
      const tier = getAccuracyTier(accuracyMeters);
      const capturedAt = Math.floor((pos.timestamp || Date.now()) / 1000);
      const timeLabel = formatTimeFromEpoch(capturedAt);
      setNowSec(Math.floor(Date.now() / 1000));

      setGeoState("granted");
      setOriginMode("gps_live");
      setSelectedPreset("");
      setFallbackActive(false);
      const tierHint =
        tier === "street"
          ? ""
          : " Desktop IP/Wi-Fi fixes are coarse — click the map to drop a street-level Manual Pin if needed.";
      setGeoMessage(
        `Live GPS locked [${tier}] (${lat}, ${lng}${accuracyMeters ? `, ±${accuracyMeters}m` : ""} at ${timeLabel}).${tierHint}`
      );
      targetZoomRef.current = 13;
      shouldRecenterRef.current = true;
      setOrigin({
        lat,
        lng,
        label: "Live GPS",
        accuracyMeters,
        capturedAt,
      });
    },
    [isLiveUnlinked]
  );

  const handleUseMyLocation = () => {
    if (!isLiveUnlinked) return;
    if (!navigator.geolocation) {
      fallbackToDefault(
        "unavailable",
        "Browser geolocation API is unavailable. Click the map to drop a Manual Pin or switch to Simulation Mode."
      );
      return;
    }

    setFallbackActive(false);
    setGeoState("requesting");
    setGeoMessage("Step 1/2: Requesting high-accuracy GPS fix (6s)...");

    navigator.geolocation.getCurrentPosition(
      handleGpsPosition,
      (firstErr) => {
        if (firstErr?.code === 1) {
          fallbackToDefault(
            "denied",
            "Location permission denied. Click the map to drop a Manual Pin or retry GPS."
          );
          return;
        }
        setGeoMessage("Step 2/2: Retrying with standard network/cached GPS (12s)...");
        navigator.geolocation.getCurrentPosition(
          handleGpsPosition,
          (secondErr) => {
            if (secondErr?.code === 1) {
              fallbackToDefault(
                "denied",
                "Location permission denied. Click the map to drop a Manual Pin or retry GPS."
              );
            } else if (secondErr?.code === 3) {
              fallbackToDefault(
                "timeout",
                "GPS timed out after high-accuracy (6s) and standard (12s) attempts. Drop a Manual Pin or retry."
              );
            } else {
              fallbackToDefault(
                "unavailable",
                "Device position is currently unavailable. Drop a Manual Pin on the map."
              );
            }
          },
          { enableHighAccuracy: false, timeout: 12000, maximumAge: 30000 }
        );
      },
      { enableHighAccuracy: true, timeout: 6000, maximumAge: 30000 }
    );
  };

  const handleToggleWatch = (checked) => {
    if (!isLiveUnlinked) return;
    if (!checked) {
      stopWatch();
      return;
    }
    if (!navigator.geolocation) {
      fallbackToDefault(
        "unavailable",
        "Browser geolocation API is unavailable. Cannot start active patrol tracking."
      );
      return;
    }

    stopWatch();
    setWatchEnabled(true);
    setFallbackActive(false);
    setGeoState("requesting");
    setGeoMessage("Active patrol tracking started (watchPosition)...");

    watchIdRef.current = navigator.geolocation.watchPosition(
      handleGpsPosition,
      (err) => {
        if (err?.code === 1) {
          fallbackToDefault("denied", "Active tracking stopped: location permission denied.");
        } else if (err?.code === 3) {
          fallbackToDefault("timeout", "Active tracking timed out.");
        } else {
          fallbackToDefault("unavailable", "Active tracking unavailable.");
        }
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 }
    );
  };

  const handleCopyCoords = async () => {
    if (originMode === "unshared") return;
    try {
      await navigator.clipboard.writeText(`${origin.lat}, ${origin.lng}`);
      setCopiedCoords(true);
      setTimeout(() => setCopiedCoords(false), 2000);
    } catch {
      setGeoMessage(`Coordinates: ${origin.lat}, ${origin.lng} (clipboard copy unavailable).`);
    }
  };

  const handleFocusNearestVerified = () => {
    const map = mapInstanceRef.current;
    if (!map || !nearestVerified) return;
    fleet.clearSelectedVan();
    setSelectedShelterId(nearestVerified.shelter_id);
    const bounds = L.latLngBounds([
      [origin.lat, origin.lng],
      [nearestVerified.lat, nearestVerified.lng],
    ]);
    map.fitBounds(bounds, { padding: [48, 48], maxZoom: 14 });
    const marker = shelterMarkersRef.current.get(nearestVerified.shelter_id);
    marker?.openPopup();
  };

  const confidenceBadge = (() => {
    if (originMode === "gps_live") {
      return {
        status: isStale ? "UNVERIFIED" : "VERIFIED",
        text: `Live GPS [${accuracyTier}] ±${origin.accuracyMeters ?? "?"}m (${formatTimeFromEpoch(
          origin.capturedAt
        )})${isStale ? " — Stale" : ""}`,
      };
    }
    if (originMode === "manual_pin") {
      return {
        status: "VERIFIED",
        text: `Manual Pin (${origin.lat}, ${origin.lng})`,
      };
    }
    if (originMode === "unshared") {
      return {
        status: "UNVERIFIED",
        text:
          geoState === "unshared"
            ? "Location Unshared — Share GPS or click map"
            : `Neutral Map (${geoState})`,
      };
    }
    return {
      status: "VERIFIED",
      text: `Dispatch Landmark: ${origin.label}`,
    };
  })();

  return (
    <>
      {authMode === "real" && isSimulationMode && (
        <Banner
          tone="warning"
          title="SIMULATION (Client-Side Motion) — Seeded Reference Fixtures Only"
          action={
            <Button size="sm" onClick={exitSimulationMode}>
              Exit Simulation Mode
            </Button>
          }
        >
          Viewing seeded reference shelters (SH-01..SH-06) and simulated patrol vans — NOT live official
          government or GNSS vehicle telemetry. Backend Cognito RBAC remains strictly enforced.
        </Banner>
      )}

      <Card
        className="rb-enter rb-enter--1"
        title={isLiveUnlinked ? "Real-Location Prototype Map (Unlinked)" : "Delhi-NCR Shelter Map"}
        subtitle={
          isLiveUnlinked
            ? "Real geolocation / Manual Pin active — no municipal shelter feed linked yet"
            : "Click any shelter or simulated van (SIMULATION Client-Side Motion) to inspect its nearest route"
        }
        actions={
          <div className="rb-row" style={{ flexWrap: "wrap" }}>
            {isLiveUnlinked ? (
              <>
                <Button onClick={handleUseMyLocation} disabled={geoState === "requesting"}>
                  {geoState === "requesting"
                    ? "Locating..."
                    : geoState === "denied" || geoState === "timeout" || geoState === "unavailable"
                    ? "Retry GPS"
                    : "Use My Location"}
                </Button>
                <label className="rb-row" style={{ fontSize: "12px", cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={watchEnabled}
                    onChange={(e) => handleToggleWatch(e.target.checked)}
                  />
                  <span>Active Patrol Track</span>
                </label>
                <Button variant="primary" onClick={enterSimulationMode}>
                  Switch to Simulation Mode
                </Button>
              </>
            ) : (
              <>
                <select
                  aria-label="Delhi-NCR location preset"
                  className="rb-select"
                  value={selectedPreset}
                  onChange={handlePresetChange}
                >
                  {DELHI_NCR_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
                <Button
                  variant="primary"
                  disabled={!nearestVerified}
                  onClick={handleFocusNearestVerified}
                >
                  {nearestVerified
                    ? `Nearest Verified (${nearestVerified.shelter_id})`
                    : "No Verified Open"}
                </Button>
                <Button onClick={refreshNow}>Refresh</Button>
              </>
            )}
          </div>
        }
      >
        {isLiveUnlinked && (geoMessage || (originMode === "gps_live" && isStale)) && (
          <div style={{ marginBottom: "12px" }}>
            <Banner
              tone={
                originMode === "gps_live" && !isStale
                  ? "success"
                  : geoState === "requesting"
                  ? "info"
                  : "warning"
              }
              title={
                originMode === "gps_live"
                  ? `GPS Active [${accuracyTier}] (±${origin.accuracyMeters ?? "?"}m, ${formatTimeFromEpoch(
                      origin.capturedAt
                    )}${isStale ? " — Stale" : ""})`
                  : geoState === "requesting"
                  ? "Locating Device..."
                  : `Location Status (${geoState})`
              }
              action={
                fallbackActive || isStale ? (
                  <Button size="sm" onClick={handleUseMyLocation}>
                    Retry GPS
                  </Button>
                ) : null
              }
            >
              {geoMessage ||
                "GPS fix is older than 2 minutes. Click Retry GPS or drop a Manual Pin."}
            </Banner>
          </div>
        )}

        {!isLiveUnlinked && error && (
          <div style={{ marginBottom: "12px" }}>
            <Banner tone="danger" title="Failed to Load Shelters">
              {error.message}
            </Banner>
          </div>
        )}

        {showUnverifiedGuidance && (
          <div style={{ marginBottom: "12px" }}>
            <Banner
              tone="warning"
              title={`Unverified Shelter Selected (${inspectedShelter.shelter_id})`}
              action={
                isWarden ? (
                  <Link className="rb-btn rb-btn-sm rb-btn-primary" to="/warden" state={{ from: "/map" }}>
                    Open Warden Console
                  </Link>
                ) : null
              }
            >
              Unverified shelter — inform Warden to verify before booking
            </Banner>
          </div>
        )}

        <div className="rb-grid-map">
          <div>
            <div className="rb-sticker-host">
              <div ref={mapContainerRef} className="rb-map-box" />
              <img
                src="/visuals/rb-van-sticker.png"
                alt=""
                aria-hidden="true"
                className="rb-pixel-sticker rb-pixel-sticker--tr rb-pixel-sticker--map"
              />
            </div>

            {!isLiveUnlinked && fleet.selectedVan && vanNearest?.shelter && (
              <div className="rb-map-sheet" role="region" aria-label="Selected simulated van route">
                <div className="rb-row" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
                  <div className="rb-row" style={{ flexWrap: "wrap" }}>
                    <StatusTag status="SIMULATION" text="SIMULATION (Client-Side Motion)" />
                    <strong>{fleet.selectedVan.label}</strong>
                    <span className="rb-muted">→</span>
                    <strong className="rb-mono">{vanNearest.shelter.shelter_id}</strong>
                    <strong>{vanNearest.shelter.name}</strong>
                  </div>
                  <div className="rb-row">
                    <StatusTag status={vanNearest.shelter.display_status} />
                    <Button size="sm" onClick={fleet.clearSelectedVan}>
                      Clear
                    </Button>
                  </div>
                </div>
                <div
                  className="rb-row rb-tabular"
                  style={{ justifyContent: "space-between", flexWrap: "wrap", fontSize: "12px" }}
                >
                  <span>
                    Distance: <strong className="rb-mono">{vanNearest.distanceKm} km</strong> (
                    {vanNearest.bearing.cardinal} {vanNearest.bearing.degrees}°) · Patrol ETA:{" "}
                    <strong title={vanNearest.etaBand.label}>
                      ~{vanNearest.etaBand.minMinutes}–{vanNearest.etaBand.maxMinutes} min
                    </strong>{" "}
                    · Open:{" "}
                    <strong>
                      {vanNearest.shelter.available_beds}/{vanNearest.shelter.total_beds}
                    </strong>
                  </span>
                  <Link
                    className="rb-btn rb-btn-sm rb-btn-primary"
                    to={`/shelters/${vanNearest.shelter.shelter_id}`}
                    state={{ from: "/map" }}
                  >
                    Open Bed Grid
                  </Link>
                </div>
              </div>
            )}

            <div
              className="rb-row"
              style={{ marginTop: "8px", justifyContent: "space-between", flexWrap: "wrap" }}
            >
              <div className="rb-row" style={{ flexWrap: "wrap" }}>
                <StatusTag status={confidenceBadge.status} text={confidenceBadge.text} />
                {isLiveUnlinked && originMode !== "unshared" && (
                  <Button size="sm" onClick={handleCopyCoords}>
                    {copiedCoords ? "Copied!" : "Copy Coords"}
                  </Button>
                )}
                {isLiveUnlinked ? (
                  <span className="rb-muted" style={{ fontSize: "12px" }}>
                    Click map to drop/move a <strong>Manual Pin</strong>.
                  </span>
                ) : (
                  <span className="rb-muted" style={{ fontSize: "12px" }}>
                    Vans: <strong>SIMULATION (Client-Side Motion)</strong> — click a van to route to its
                    nearest shelter.
                  </span>
                )}
              </div>
              {!isLiveUnlinked && (
                <div className="rb-row">
                  <StatusTag status="VERIFIED" />
                  <StatusTag status="UNVERIFIED" />
                  <StatusTag status="FULL" />
                </div>
              )}
            </div>
          </div>

          {isLiveUnlinked ? (
            <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              <Banner
                tone="warning"
                title="Prototype Notice — Unlinked Account"
                action={
                  <Button size="sm" variant="primary" onClick={enterSimulationMode}>
                    Switch to Simulation Mode
                  </Button>
                }
              >
                No official Rain Baseras or municipal shelter feeds are linked to your account yet.
              </Banner>

              <Card
                className="rb-frost-card rb-enter rb-enter--2"
                title="Real Location Telemetry"
                subtitle="Client-side coordinates only — no synthetic shelter inventory shown"
              >
                <div className="rb-snow-field" aria-hidden="true" />
                <div style={{ position: "relative", zIndex: 2, display: "flex", flexDirection: "column", gap: "8px", fontSize: "13px" }}>
                  <UnlinkedMapIllustration />
                  <div>
                    Origin Mode: <strong className="rb-mono">{originMode}</strong>
                  </div>
                  <div>
                    GPS State: <strong className="rb-mono">{geoState}</strong>
                  </div>
                  <div className="rb-row" style={{ gap: "8px", flexWrap: "wrap" }}>
                    <span>
                      Coordinates:{" "}
                      <strong className="rb-mono">
                        {originMode === "unshared" ? "Not shared yet" : `${origin.lat}, ${origin.lng}`}
                      </strong>
                    </span>
                    <Button
                      size="sm"
                      disabled={originMode === "unshared"}
                      onClick={handleCopyCoords}
                    >
                      {copiedCoords ? "Copied!" : "Copy Coords"}
                    </Button>
                  </div>
                  {originMode === "gps_live" && (
                    <>
                      <div>
                        Accuracy Tier:{" "}
                        <strong className="rb-mono">{accuracyTier}</strong> (
                        {origin.accuracyMeters ? `±${origin.accuracyMeters}m` : "unknown"})
                      </div>
                      <div>
                        Captured:{" "}
                        <strong className="rb-mono">{formatTimeFromEpoch(origin.capturedAt)}</strong>
                        {isStale ? " (Stale)" : ""}
                      </div>
                    </>
                  )}
                  <p className="rb-muted" style={{ margin: "6px 0 0", fontSize: "12px" }}>
                    Use <strong>Use My Location</strong> to center on your real GPS coordinates anywhere,
                    click the map to place a <strong>Manual Pin</strong>, or click{" "}
                    <strong>Switch to Simulation Mode</strong> to explore seeded Delhi-NCR reference
                    fixtures (SH-01..SH-06).
                  </p>
                </div>
              </Card>
            </div>
          ) : (
            <div>
              <div className="rb-row" style={{ marginBottom: "10px", flexWrap: "wrap" }}>
                {DISPATCH_FILTERS.map((f) => (
                  <Button
                    key={f.key}
                    size="sm"
                    variant={activeFilter === f.key ? "primary" : "secondary"}
                    onClick={() => setActiveFilter(f.key)}
                  >
                    {f.label} ({filterCounts[f.key] ?? 0})
                  </Button>
                ))}
              </div>

              <div className="rb-shelter-list">
                {loading && rankedShelters.length === 0 && (
                  <p className="rb-muted">Loading reference shelter fixtures...</p>
                )}
                {!loading && filteredShelters.length === 0 && (
                  <p className="rb-muted">No shelters match the selected filter.</p>
                )}
                {filteredShelters.map((s, idx) => {
                  const isHighlighted =
                    (vanNearest?.shelter?.shelter_id || activeRouteShelter?.shelter_id) ===
                    s.shelter_id;
                  const badgeNum =
                    badgeNumByShelterId.get(s.shelter_id) ??
                    getShelterDisplayNumber(s.shelter_id, idx);
                  const styleMeta =
                    SHELTER_STATUS_MAP[s.display_status] || SHELTER_STATUS_MAP.UNVERIFIED;
                  return (
                    <div
                      key={s.shelter_id}
                      className="rb-shelter-item"
                      onClick={() => {
                        fleet.clearSelectedVan();
                        setSelectedShelterId(s.shelter_id);
                      }}
                      style={{
                        cursor: "pointer",
                        borderColor: isHighlighted ? "var(--accent)" : undefined,
                      }}
                    >
                      <div className="rb-row" style={{ justifyContent: "space-between" }}>
                        <div>
                          <span
                            className="rb-shelter-num-pill"
                            style={{ background: styleMeta.markerHex }}
                          >
                            {badgeNum}
                          </span>
                          <span className="rb-eyebrow" style={{ marginRight: "6px" }}>
                            {s.shelter_id}
                          </span>
                          <strong className="rb-shelter-title">{s.name}</strong>
                        </div>
                        <StatusTag status={s.display_status} />
                      </div>

                      <div className="rb-row rb-tabular" style={{ justifyContent: "space-between", fontSize: "12px" }}>
                        <span className="rb-mono">
                          Open: <strong>{s.available_beds}</strong>/{s.total_beds} ·{" "}
                          S:{s.available_by_zone?.Senior ?? 0} F:{s.available_by_zone?.Family ?? 0} G:
                          {s.available_by_zone?.General ?? 0}
                        </span>
                        <span className="rb-mono">
                          <strong>{s.displayDistanceKm} km</strong> ({s.bearing.cardinal} {s.bearing.degrees}°)
                        </span>
                      </div>

                      <div className="rb-row rb-tabular" style={{ justifyContent: "space-between", fontSize: "12px" }}>
                        <span className="rb-muted rb-mono" title={s.etaBand.label}>
                          ETA: <strong>~{s.etaBand.minMinutes}–{s.etaBand.maxMinutes} min</strong> · Heartbeat:{" "}
                          {formatHeartbeatAge(s.last_verified_at)}
                        </span>
                        <Link
                          className="rb-btn rb-btn-sm rb-btn-primary"
                          to={`/shelters/${s.shelter_id}`}
                          state={{ from: "/map" }}
                          onClick={(e) => e.stopPropagation()}
                        >
                          Inspect Beds
                        </Link>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </Card>
    </>
  );
}
