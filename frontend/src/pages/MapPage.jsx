import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { getShelters } from "../api/client.js";
import Banner from "../components/ui/Banner.jsx";
import Button from "../components/ui/Button.jsx";
import Card from "../components/ui/Card.jsx";
import StatusTag from "../components/ui/StatusTag.jsx";
import {
  DEFAULT_CENTER,
  DELHI_NCR_PRESETS,
  DISPATCH_FILTERS,
  GPS_STALE_AFTER_SEC,
  NEUTRAL_FALLBACK_CENTER,
  TILE_ATTRIBUTION,
  TILE_URL,
  isWithinDelhiNcr,
  matchesShelterFilter,
  rankSheltersForDispatch,
} from "../config/mapConfig.js";
import { SHELTER_STATUS_MAP, formatHeartbeatAge } from "../config/statusMap.js";
import { useAuth } from "../hooks/useAuth.js";
import { usePolling } from "../hooks/usePolling.js";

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

export function getAccuracyTier(accuracyMeters) {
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
    isLiveUnlinked,
    isSimulationMode,
    enterSimulationMode,
    exitSimulationMode,
  } = useAuth();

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

  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const markersLayerRef = useRef(null);
  const shelterMarkersRef = useRef(new Map());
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

  // Re-align map center cleanly when toggling between live_unlinked and simulation modes
  useEffect(() => {
    if (prevUnlinkedRef.current === isLiveUnlinked) return;
    prevUnlinkedRef.current = isLiveUnlinked;

    if (isLiveUnlinked) {
      hasFittedBoundsRef.current = false;
      setFallbackActive(false);
      setGeoMessage("");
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
  }, [isLiveUnlinked, origin.lat, origin.lng, originMode]);

  const isStale = Boolean(
    originMode === "gps_live" &&
      origin.capturedAt &&
      nowSec - origin.capturedAt > GPS_STALE_AFTER_SEC
  );
  const accuracyTier = originMode === "gps_live" ? getAccuracyTier(origin.accuracyMeters) : null;

  const fetchShelters = useCallback(
    ({ signal } = {}) => getShelters({ lat: origin.lat, lng: origin.lng, note: "Map refresh", signal }),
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

  const nearestVerified = useMemo(
    () =>
      rankedShelters.find(
        (s) => s.verified_status === "VERIFIED" && Number(s.available_beds || 0) > 0
      ) || null,
    [rankedShelters]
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

  manualPinHandlerRef.current = (rawLat, rawLng) => {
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

    const layer = L.layerGroup().addTo(map);
    map.on("click", (e) => {
      manualPinHandlerRef.current?.(e.latlng.lat, e.latlng.lng);
    });

    mapInstanceRef.current = map;
    markersLayerRef.current = layer;

    return () => {
      map.remove();
      mapInstanceRef.current = null;
      markersLayerRef.current = null;
      shelterMarkersRef.current.clear();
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

  // Render origin marker, GPS accuracy circle, dashed nearest-verified line, and shelter pins
  useEffect(() => {
    const map = mapInstanceRef.current;
    const layer = markersLayerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();
    shelterMarkersRef.current.clear();

    if (originMode === "gps_live" && origin.accuracyMeters > 0) {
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

    if (nearestVerified) {
      L.polyline(
        [
          [origin.lat, origin.lng],
          [nearestVerified.lat, nearestVerified.lng],
        ],
        {
          color: "#15803d",
          weight: 2.5,
          dashArray: "6 6",
          opacity: 0.85,
        }
      ).addTo(layer);
    }

    rankedShelters.forEach((s) => {
      const styleMeta = SHELTER_STATUS_MAP[s.display_status] || SHELTER_STATUS_MAP.UNVERIFIED;
      const icon = L.divIcon({
        className: "",
        iconSize: [28, 28],
        iconAnchor: [14, 14],
        html: `<div class="rb-marker-pin" style="background:${styleMeta.markerHex};">${Number(
          s.available_beds
        )}</div>`,
      });

      const popupHtml = `
        <div style="min-width:205px;font-family:sans-serif;font-size:13px;">
          <div style="font-weight:700;margin-bottom:4px;">${escapeHtml(s.name)}</div>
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

      const marker = L.marker([s.lat, s.lng], { icon }).bindPopup(popupHtml);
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
      const bounds = L.latLngBounds(rankedShelters.map((s) => [s.lat, s.lng]));
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 12 });
      hasFittedBoundsRef.current = true;
    }
  }, [isLiveUnlinked, rankedShelters, nearestVerified, origin, originMode, navigate]);

  const applyLandmarkPreset = (presetId) => {
    if (isLiveUnlinked) return;
    stopWatch();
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

  const handleUseSelectedLandmark = () => {
    applyLandmarkPreset(selectedPreset || DELHI_NCR_PRESETS[0].id);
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
      const lat = Number(pos.coords.latitude.toFixed(4));
      const lng = Number(pos.coords.longitude.toFixed(4));
      const accuracyMeters = pos.coords.accuracy ? Math.round(pos.coords.accuracy) : null;
      const tier = getAccuracyTier(accuracyMeters);
      const capturedAt = Math.floor((pos.timestamp || Date.now()) / 1000);
      const timeLabel = formatTimeFromEpoch(capturedAt);
      setNowSec(Math.floor(Date.now() / 1000));

      if (!isLiveUnlinked && !isWithinDelhiNcr(lat, lng)) {
        fallbackToDefault(
          "granted",
          `GPS fix (${lat}, ${lng}, ${tier}${accuracyMeters ? ` ±${accuracyMeters}m` : ""} at ${timeLabel}) is outside the 50 km Delhi-NCR patrol zone. Showing Delhi-NCR Center fallback.`
        );
        return;
      }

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
    [fallbackToDefault, isLiveUnlinked]
  );

  const handleUseMyLocation = () => {
    if (!navigator.geolocation) {
      fallbackToDefault(
        "unavailable",
        isLiveUnlinked
          ? "Browser geolocation API is unavailable. Click the map to drop a Manual Pin or switch to Simulation Mode."
          : "Browser geolocation API is unavailable. Using Delhi-NCR Center fallback."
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
            isLiveUnlinked
              ? "Location permission denied. Click the map to drop a Manual Pin or retry GPS."
              : "Location permission was denied. Using Delhi-NCR Center fallback."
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
                isLiveUnlinked
                  ? "Location permission denied. Click the map to drop a Manual Pin or retry GPS."
                  : "Location permission was denied. Using Delhi-NCR Center fallback."
              );
            } else if (secondErr?.code === 3) {
              fallbackToDefault(
                "timeout",
                isLiveUnlinked
                  ? "GPS timed out after high-accuracy (6s) and standard (12s) attempts. Drop a Manual Pin or retry."
                  : "GPS timed out after high-accuracy (6s) and standard (12s) attempts. Using Delhi-NCR Center fallback."
              );
            } else {
              fallbackToDefault(
                "unavailable",
                isLiveUnlinked
                  ? "Device position is currently unavailable. Drop a Manual Pin on the map."
                  : "Device position is currently unavailable. Using Delhi-NCR Center fallback."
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

  const handleFocusNearestVerified = () => {
    const map = mapInstanceRef.current;
    if (!map || !nearestVerified) return;
    const bounds = L.latLngBounds([
      [origin.lat, origin.lng],
      [nearestVerified.lat, nearestVerified.lng],
    ]);
    map.fitBounds(bounds, { padding: [48, 48], maxZoom: 14 });
    const marker = shelterMarkersRef.current.get(nearestVerified.shelter_id);
    marker?.openPopup();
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
    if (fallbackActive) {
      return {
        status: "UNVERIFIED",
        text: `Fallback: ${origin.label} (GPS ${geoState})`,
      };
    }
    return {
      status: "VERIFIED",
      text: `Landmark Preset: ${origin.label} (GPS not requested)`,
    };
  })();

  return (
    <>
      {authMode === "real" && isSimulationMode && (
        <Banner
          tone="warning"
          title="SIMULATION — Seeded Delhi-NCR Reference Fixtures Only"
          action={
            <Button size="sm" onClick={exitSimulationMode}>
              Exit Simulation Mode
            </Button>
          }
        >
          Viewing seeded reference shelters (SH-01..SH-06) for prototype evaluation — NOT live official
          government or municipal shelter inventory. Backend Cognito RBAC remains strictly enforced.
        </Banner>
      )}

      <Card
        title={isLiveUnlinked ? "Real-Location Prototype Map (Unlinked)" : "Delhi-NCR Shelter Map"}
        subtitle={
          isLiveUnlinked
            ? "Real geolocation / Manual Pin active — no municipal shelter feed linked yet"
            : authMode === "real"
            ? "SIMULATION: Seeded DynamoDB reference fixtures; polling every 5s"
            : "Live DynamoDB bed counts computed dynamically; polling every 5s"
        }
        actions={
          <div className="rb-row" style={{ flexWrap: "wrap" }}>
            {!isLiveUnlinked && (
              <>
                <select
                  aria-label="Delhi-NCR location preset"
                  className="rb-select"
                  value={selectedPreset}
                  onChange={handlePresetChange}
                >
                  <option value="" disabled>
                    {originMode === "manual_pin"
                      ? "Manual Map Pin"
                      : originMode === "gps_live"
                      ? "Live GPS Origin"
                      : "Delhi-NCR Center (Fallback)"}
                  </option>
                  {DELHI_NCR_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
                <Button onClick={handleUseSelectedLandmark} disabled={geoState === "requesting"}>
                  Use Selected Landmark
                </Button>
              </>
            )}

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

            {isLiveUnlinked ? (
              <Button variant="primary" onClick={enterSimulationMode}>
                Switch to Simulation Mode
              </Button>
            ) : (
              <>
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
        {(geoMessage || (originMode === "gps_live" && isStale)) && (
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
                  <div className="rb-row">
                    <Button size="sm" onClick={handleUseMyLocation}>
                      Retry GPS
                    </Button>
                    {!isLiveUnlinked && (
                      <Button size="sm" variant="primary" onClick={handleUseSelectedLandmark}>
                        Use Selected Landmark
                      </Button>
                    )}
                  </div>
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

        <div className="rb-grid-map">
          <div>
            <div ref={mapContainerRef} className="rb-map-box" />
            <div
              className="rb-row"
              style={{ marginTop: "8px", justifyContent: "space-between", flexWrap: "wrap" }}
            >
              <div className="rb-row" style={{ flexWrap: "wrap" }}>
                <StatusTag status={confidenceBadge.status} text={confidenceBadge.text} />
                {originMode !== "unshared" && (
                  <Button size="sm" onClick={handleCopyCoords}>
                    {copiedCoords ? "Copied!" : "Copy Coords"}
                  </Button>
                )}
                <span className="rb-muted" style={{ fontSize: "12px" }}>
                  Click map to drop/move a <strong>Manual Pin</strong>.
                </span>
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
                title="Real Location Telemetry"
                subtitle="Client-side coordinates only — no synthetic shelter inventory shown"
              >
                <div style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "13px" }}>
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
                {filteredShelters.map((s) => (
                  <div key={s.shelter_id} className="rb-shelter-item">
                    <div className="rb-row" style={{ justifyContent: "space-between" }}>
                      <div>
                        <strong className="rb-mono">{s.shelter_id}</strong>{" "}
                        <strong>{s.name}</strong>
                      </div>
                      <StatusTag status={s.display_status} />
                    </div>

                    <div className="rb-row" style={{ justifyContent: "space-between", fontSize: "12px" }}>
                      <span>
                        Open: <strong>{s.available_beds}</strong> / {s.total_beds} (S:{" "}
                        {s.available_by_zone?.Senior ?? 0} / F: {s.available_by_zone?.Family ?? 0} / G:{" "}
                        {s.available_by_zone?.General ?? 0})
                      </span>
                      <span className="rb-mono">
                        <strong>{s.displayDistanceKm} km</strong> ({s.bearing.cardinal} {s.bearing.degrees}°)
                      </span>
                    </div>

                    <div className="rb-row" style={{ justifyContent: "space-between", fontSize: "12px" }}>
                      <span className="rb-muted">
                        ETA: {s.etaBand.label} | Heartbeat: {formatHeartbeatAge(s.last_verified_at)}
                      </span>
                      <Link
                        className="rb-btn rb-btn-sm rb-btn-primary"
                        to={`/shelters/${s.shelter_id}`}
                        state={{ from: "/map" }}
                      >
                        Inspect Beds
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </Card>
    </>
  );
}
