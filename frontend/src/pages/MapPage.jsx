import React, { useCallback, useEffect, useRef, useState } from "react";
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
  TILE_ATTRIBUTION,
  TILE_URL,
  isWithinDelhiNcr,
} from "../config/mapConfig.js";
import { SHELTER_STATUS_MAP, formatHeartbeatAge } from "../config/statusMap.js";
import { usePolling } from "../hooks/usePolling.js";

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export default function MapPage() {
  const navigate = useNavigate();
  const [selectedPreset, setSelectedPreset] = useState(DELHI_NCR_PRESETS[0].id);
  const [location, setLocation] = useState({
    lat: DELHI_NCR_PRESETS[0].lat,
    lng: DELHI_NCR_PRESETS[0].lng,
    label: DELHI_NCR_PRESETS[0].label,
  });
  const [geoState, setGeoState] = useState("idle");
  const [originSource, setOriginSource] = useState("preset");
  const [geoMeta, setGeoMeta] = useState({ accuracyM: null, timestamp: "", message: "" });

  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const markersLayerRef = useRef(null);
  const hasFittedBoundsRef = useRef(false);
  const shouldRecenterRef = useRef(false);

  const fetchShelters = useCallback(
    () => getShelters({ lat: location.lat, lng: location.lng, note: "Map refresh" }),
    [location.lat, location.lng]
  );

  const { data, loading, error, refreshNow } = usePolling(fetchShelters, {
    intervalMs: 5000,
    enabled: true,
  });

  const shelters = data?.shelters || [];

  useEffect(() => {
    refreshNow();
  }, [location.lat, location.lng, refreshNow]);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return undefined;

    const map = L.map(mapContainerRef.current, {
      center: [location.lat, location.lng],
      zoom: 12,
    });

    L.tileLayer(TILE_URL, {
      attribution: TILE_ATTRIBUTION,
      maxZoom: 19,
    }).addTo(map);

    const layer = L.layerGroup().addTo(map);
    mapInstanceRef.current = map;
    markersLayerRef.current = layer;

    return () => {
      map.remove();
      mapInstanceRef.current = null;
      markersLayerRef.current = null;
    };
  }, []);

  // Recenter only on explicit preset or Use My Location selection
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (map && shouldRecenterRef.current) {
      shouldRecenterRef.current = false;
      map.setView([location.lat, location.lng], 12);
    }
  }, [location.lat, location.lng]);

  // Render shelter markers + popup navigation
  useEffect(() => {
    const map = mapInstanceRef.current;
    const layer = markersLayerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();

    L.circleMarker([location.lat, location.lng], {
      radius: 6,
      color: "#1d4ed8",
      fillColor: "#1d4ed8",
      fillOpacity: 0.9,
      weight: 2,
    })
      .bindPopup(`<strong>Search Origin</strong><br/>${escapeHtml(location.label)}`)
      .addTo(layer);

    shelters.forEach((s) => {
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
        <div style="min-width:190px;font-family:sans-serif;font-size:13px;">
          <div style="font-weight:700;margin-bottom:4px;">${escapeHtml(s.name)}</div>
          <div style="margin-bottom:4px;">Status: <strong>${escapeHtml(styleMeta.label)}</strong></div>
          <div style="margin-bottom:4px;">Open Beds: <strong>${s.available_beds}/${s.total_beds}</strong></div>
          <div style="margin-bottom:8px;">Distance: <strong>${
            s.distance_km !== null ? `${s.distance_km} km` : "N/A"
          }</strong></div>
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
    });

    if (shelters.length > 0 && !hasFittedBoundsRef.current) {
      const bounds = L.latLngBounds(shelters.map((s) => [s.lat, s.lng]));
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 12 });
      hasFittedBoundsRef.current = true;
    }
  }, [shelters, location.lat, location.lng, location.label, navigate]);

  const applyLandmarkPreset = (presetId) => {
    const resolvedId = presetId || DELHI_NCR_PRESETS[0].id;
    const preset = DELHI_NCR_PRESETS.find((p) => p.id === resolvedId) || DELHI_NCR_PRESETS[0];
    setSelectedPreset(preset.id);
    setGeoState("idle");
    setOriginSource("preset");
    setGeoMeta({ accuracyM: null, timestamp: "", message: "" });
    shouldRecenterRef.current = true;
    setLocation({ lat: preset.lat, lng: preset.lng, label: preset.label });
  };

  const handlePresetChange = (e) => {
    applyLandmarkPreset(e.target.value);
  };

  const handleUseSelectedLandmark = () => {
    applyLandmarkPreset(selectedPreset || DELHI_NCR_PRESETS[0].id);
  };

  const handleUseMyLocation = () => {
    if (!navigator.geolocation) {
      setGeoState("unavailable");
      setOriginSource("fallback");
      setGeoMeta({
        accuracyM: null,
        timestamp: "",
        message: "Browser geolocation API is unavailable. Using Delhi-NCR Center fallback.",
      });
      shouldRecenterRef.current = true;
      setLocation({ lat: DEFAULT_CENTER.lat, lng: DEFAULT_CENTER.lng, label: DEFAULT_CENTER.label });
      return;
    }

    setGeoState("requesting");
    setGeoMeta({
      accuracyM: null,
      timestamp: "",
      message: "Requesting high-accuracy GPS fix...",
    });

    const onSuccess = (pos) => {
      const lat = Number(pos.coords.latitude.toFixed(4));
      const lng = Number(pos.coords.longitude.toFixed(4));
      const accuracyM = pos.coords.accuracy ? Math.round(pos.coords.accuracy) : null;
      const timestamp = new Date(pos.timestamp || Date.now()).toLocaleTimeString();
      setGeoState("granted");

      if (!isWithinDelhiNcr(lat, lng)) {
        setOriginSource("fallback");
        setGeoMeta({
          accuracyM,
          timestamp,
          message: `GPS fix (${lat}, ${lng}${accuracyM ? `, ±${accuracyM}m` : ""} at ${timestamp}) is outside the 50 km Delhi-NCR patrol zone. Showing Delhi-NCR Center fallback.`,
        });
        shouldRecenterRef.current = true;
        setLocation({
          lat: DEFAULT_CENTER.lat,
          lng: DEFAULT_CENTER.lng,
          label: DEFAULT_CENTER.label,
        });
        return;
      }

      setOriginSource("gps");
      setGeoMeta({
        accuracyM,
        timestamp,
        message: `Live GPS locked (${lat}, ${lng}${accuracyM ? `, ±${accuracyM}m` : ""} at ${timestamp}).`,
      });
      setSelectedPreset("");
      shouldRecenterRef.current = true;
      setLocation({ lat, lng, label: `Live GPS (±${accuracyM ?? "?"}m)` });
    };

    const fallbackToDefault = (nextState, message) => {
      setGeoState(nextState);
      setOriginSource("fallback");
      setGeoMeta({ accuracyM: null, timestamp: "", message });
      shouldRecenterRef.current = true;
      setLocation({
        lat: DEFAULT_CENTER.lat,
        lng: DEFAULT_CENTER.lng,
        label: DEFAULT_CENTER.label,
      });
    };

    navigator.geolocation.getCurrentPosition(
      onSuccess,
      (firstErr) => {
        if (firstErr?.code === 1) {
          fallbackToDefault(
            "denied",
            "Location permission was denied. Using Delhi-NCR Center fallback."
          );
          return;
        }
        // Retry once with coarse/cached accuracy when high-accuracy times out or is unavailable
        navigator.geolocation.getCurrentPosition(
          onSuccess,
          (secondErr) => {
            if (secondErr?.code === 1) {
              fallbackToDefault(
                "denied",
                "Location permission was denied. Using Delhi-NCR Center fallback."
              );
            } else if (secondErr?.code === 3) {
              fallbackToDefault(
                "timeout",
                "GPS request timed out after high-accuracy and standard retries. Using Delhi-NCR Center fallback."
              );
            } else {
              fallbackToDefault(
                "unavailable",
                "Device position is currently unavailable. Using Delhi-NCR Center fallback."
              );
            }
          },
          { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 }
        );
      },
      { enableHighAccuracy: true, timeout: 6000, maximumAge: 0 }
    );
  };

  return (
    <>
      <Card
        title="Delhi-NCR Shelter Map"
        subtitle="Live DynamoDB bed counts computed dynamically; polling every 5s"
        actions={
          <div className="rb-row">
            <select
              aria-label="Delhi-NCR location preset"
              className="rb-select"
              value={selectedPreset}
              onChange={handlePresetChange}
            >
              <option value="" disabled>
                Live GPS Location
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
            <Button onClick={handleUseMyLocation} disabled={geoState === "requesting"}>
              {geoState === "requesting"
                ? "Locating..."
                : geoState === "denied" || geoState === "timeout" || geoState === "unavailable"
                ? "Retry GPS"
                : "Use My Location"}
            </Button>
            <Button onClick={refreshNow}>Refresh</Button>
          </div>
        }
      >
        {(geoMeta.message || originSource === "gps") && (
          <div style={{ marginBottom: "12px" }}>
            <Banner
              tone={
                originSource === "gps"
                  ? "success"
                  : geoState === "requesting"
                  ? "info"
                  : "warning"
              }
              title={
                originSource === "gps"
                  ? `GPS Active (accuracy: ±${geoMeta.accuracyM ?? "?"}m, ${geoMeta.timestamp})`
                  : geoState === "requesting"
                  ? "Locating Device..."
                  : `GPS Fallback (${geoState})`
              }
              action={
                originSource === "fallback" ? (
                  <div className="rb-row">
                    <Button size="sm" onClick={handleUseMyLocation}>
                      Retry GPS
                    </Button>
                    <Button size="sm" variant="primary" onClick={handleUseSelectedLandmark}>
                      Use Selected Landmark
                    </Button>
                  </div>
                ) : null
              }
            >
              {geoMeta.message}
            </Banner>
          </div>
        )}
        {error && (
          <div style={{ marginBottom: "12px" }}>
            <Banner tone="danger" title="Failed to Load Shelters">
              {error.message}
            </Banner>
          </div>
        )}

        <div className="rb-grid-map">
          <div>
            <div ref={mapContainerRef} className="rb-map-box" />
            <div className="rb-row" style={{ marginTop: "8px", justifyContent: "space-between" }}>
              <span className="rb-muted" style={{ fontSize: "12px" }}>
                Origin ({originSource}): <strong>{location.label}</strong> ({location.lat}, {location.lng}) | GPS:{" "}
                <strong className="rb-mono">{geoState}</strong>
              </span>
              <div className="rb-row">
                <StatusTag status="VERIFIED" />
                <StatusTag status="UNVERIFIED" />
                <StatusTag status="FULL" />
              </div>
            </div>
          </div>

          <div className="rb-shelter-list">
            {loading && shelters.length === 0 && (
              <p className="rb-muted">Loading live shelter availability...</p>
            )}
            {shelters.map((s) => (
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
                  <span className="rb-muted">
                    {s.distance_km !== null ? `${s.distance_km} km` : ""}
                  </span>
                </div>

                <div className="rb-row" style={{ justifyContent: "space-between" }}>
                  <span className="rb-muted" style={{ fontSize: "12px" }}>
                    Heartbeat: {formatHeartbeatAge(s.last_verified_at)}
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
      </Card>
    </>
  );
}
