import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { getShelters } from "../api/client.js";
import Banner from "../components/ui/Banner.jsx";
import Button from "../components/ui/Button.jsx";
import Card from "../components/ui/Card.jsx";
import StatusTag from "../components/ui/StatusTag.jsx";
import { ListenGuideButton } from "../components/PageGuideBar.jsx";
import { UnlinkedMapIllustration } from "../components/Visuals.jsx";
import { useGuideSpeech } from "../utils/guideSpeech.js";
import {
  DEFAULT_CENTER,
  DELHI_NCR_PRESETS,
  DISPATCH_FILTERS,
  GPS_STALE_AFTER_SEC,
  NEUTRAL_FALLBACK_CENTER,
  SIMULATED_VANS_INITIAL,
  TILE_ATTRIBUTION,
  TILE_URL,
  isWithinDelhiNcr,
  matchesShelterFilter,
  pickNearestShelterForPoint,
  rankSheltersForDispatch,
} from "../config/mapConfig.js";
import {
  buildShelterMarkerIcon,
  buildShelterPopupHtml,
  buildVanMarkerIcon,
  computeDelhiShelterPositions,
  escapeHtml,
  formatTimeFromEpoch,
  getAccuracyTier,
  getShelterDisplayNumber,
} from "../config/mapHelpers.js";
import { SHELTER_STATUS_MAP, formatHeartbeatAge } from "../config/statusMap.js";
import { useAuth } from "../hooks/useAuth.js";
import { usePolling } from "../hooks/usePolling.js";
import { useSimulatedFleet } from "../hooks/useSimulatedFleet.js";

export default function MapPage() {
  const navigate = useNavigate();
  const {
    authMode,
    isWarden,
    isLiveUnlinked,
    isSimulationMode,
    enterSimulationMode,
    exitSimulationMode,
    signOut,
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
  const [dispatchCollapsed, setDispatchCollapsed] = useState(false);
  const [unverifiedBannerDismissed, setUnverifiedBannerDismissed] = useState(false);
  const [guideManualIdx, setGuideManualIdx] = useState(0);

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
  const copiedTimerRef = useRef(null);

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
      if (copiedTimerRef.current) {
        window.clearTimeout(copiedTimerRef.current);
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

  const shelterCacheKey = !isLiveUnlinked
    ? `/shelters?lat=${encodeURIComponent(origin.lat)}&lng=${encodeURIComponent(origin.lng)}`
    : "";

  const fetchShelters = useCallback(
    ({ signal } = {}) =>
      getShelters({ lat: origin.lat, lng: origin.lng, note: "Map refresh", signal }),
    [origin.lat, origin.lng]
  );

  const { data, loading, error, refreshNow } = usePolling(fetchShelters, {
    intervalMs: 5000,
    enabled: !isLiveUnlinked,
    cacheKey: shelterCacheKey,
  });

  const rawShelters = isLiveUnlinked ? [] : data?.shelters || [];

  const rankedShelters = useMemo(
    () => rankSheltersForDispatch(rawShelters, origin.lat, origin.lng),
    [rawShelters, origin.lat, origin.lng]
  );
  rankedSheltersRef.current = rankedShelters;

  const verifiedCount = useMemo(
    () => rankedShelters.filter((s) => s.verified_status === "VERIFIED").length,
    [rankedShelters]
  );
  const allSheltersUnverified = Boolean(
    !isLiveUnlinked && !loading && rankedShelters.length > 0 && verifiedCount === 0
  );

  const guideSteps = useMemo(
    () => [
      {
        caption:
          "(a) Map Overview: Live Delhi-NCR shelter statuses (Verified, Unverified, Full) and simulated patrol vans.",
        spokenText:
          "Welcome to the RaatBasera dispatch map. Here you can view live Delhi N C R shelter statuses—Verified in green, Unverified in amber, or Full—alongside simulated patrol vans.",
        hinglishText:
          "RaatBasera dispatch map mein aapka swagat hai. Yahan Delhi N C R ke shelters ka live status—Verified green mein, Unverified amber mein, ya Full—aur moving patrol vans dikhte hain.",
      },
      verifiedCount > 0
        ? {
            caption:
              "(b) Freshness Check: Verified shelters (<2h heartbeat) accept bed holds; >2h stale shelters stay Unverified.",
            spokenText:
              "Shelters with a Warden heartbeat within two hours stay Verified in green and accept bed holds. Any shelter past two hours becomes Unverified so vans never arrive to locked doors.",
            hinglishText:
              "Jin shelters ka do ghante ke andar Warden heartbeat aaya hai woh green Verified hain aur holds le sakte hain. Do ghante se purane shelters Unverified rehte hain.",
          }
        : {
            caption:
              "(b) Why Unverified: Shelters turn Unverified after >2h without a Warden heartbeat, blocking new holds.",
            spokenText:
              "Right now, all shelters are marked Unverified because no Warden capacity heartbeat has arrived in more than two hours. This safety check prevents vans from locking beds at stale locations.",
            hinglishText:
              "Abhi sabhi shelters Unverified hain kyunki do ghante se zyada ho gaye aur Warden ka heartbeat nahi aaya. Isse koi bhi van band ya stale shelter par bed lock nahi karegi.",
          },
      verifiedCount > 0
        ? {
            caption:
              "(c) Next Step: Click any simulated van or Verified shelter card to inspect its 12-bed grid and place a hold.",
            spokenText:
              "Click any moving patrol van on the map to route to its nearest shelter, or click a Verified shelter card to inspect its twelve-bed grid and lock beds atomically.",
            hinglishText:
              "Map par kisi bhi patrol van par click karein taaki uska sabse paas wala shelter dikhe, ya kisi Verified shelter par click karke barah-bed grid mein bed book karein.",
          }
        : isWarden || authMode === "sandbox"
        ? {
            caption:
              "(c) Next Step: Open Warden Console as a Warden (or switch to Warden sandbox) and tap Confirm Open (2-Hr Heartbeat).",
            spokenText:
              "To test atomic bed holds, open the Warden Console—or switch to the Shelter Warden sandbox account—and tap Confirm Open to send a fresh two-hour heartbeat.",
            hinglishText:
              "Atomic bed holds test karne ke liye Warden Console kholiye, ya Sign In par Shelter Warden sandbox chuniye, aur Confirm Open button dabaiye.",
          }
        : {
            caption:
              "(c) Next Step: A provisioned Warden must confirm shelter capacity (<2h heartbeat) in Warden Console.",
            spokenText:
              "To unlock bed holds on a live account, an authorized shelter Warden needs to confirm capacity in their Warden Console with a fresh two-hour heartbeat.",
            hinglishText:
              "Live account par holds chalu karne ke liye authorised shelter Warden ko apne console se do ghante ka heartbeat confirm karna hoga.",
          },
    ],
    [authMode, isWarden, verifiedCount]
  );

  const {
    dialect,
    setDialect,
    speechSupported,
    isSpeaking: isSpeakingGuide,
    activeStepIdx: guideCaptionIdx,
    toggle: toggleGuideSpeech,
    stop: stopGuideSpeech,
  } = useGuideSpeech(guideSteps, { routeSlug: "map" });

  useEffect(() => {
    if (isLiveUnlinked || unverifiedBannerDismissed) {
      stopGuideSpeech();
    }
  }, [isLiveUnlinked, stopGuideSpeech, unverifiedBannerDismissed]);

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

  const fleet = useSimulatedFleet({ enabled: fleetEnabled });

  const vanNearest = useMemo(() => {
    if (!fleetEnabled || !fleet.selectedVan || rankedShelters.length === 0) return null;
    return pickNearestShelterForPoint(
      rankedShelters,
      fleet.selectedVan.position[0],
      fleet.selectedVan.position[1]
    );
  }, [fleet.selectedVan, fleetEnabled, rankedShelters]);

  useEffect(() => {
    setDispatchCollapsed(false);
  }, [fleet.selectedVanId]);

  const filteredShelters = useMemo(() => {
    const base = rankedShelters.filter((s) => matchesShelterFilter(s, activeFilter));
    const matchedId = !isLiveUnlinked && fleet.selectedVan ? vanNearest?.shelter?.shelter_id : null;
    if (!matchedId) return base;
    const matchIdx = base.findIndex((s) => s.shelter_id === matchedId);
    if (matchIdx <= 0) return base;
    return [base[matchIdx], ...base.slice(0, matchIdx), ...base.slice(matchIdx + 1)];
  }, [rankedShelters, activeFilter, isLiveUnlinked, fleet.selectedVan, vanNearest?.shelter?.shelter_id]);

  const filterCounts = useMemo(() => {
    const counts = {};
    DISPATCH_FILTERS.forEach((f) => {
      counts[f.key] = rankedShelters.filter((s) => matchesShelterFilter(s, f.key)).length;
    });
    return counts;
  }, [rankedShelters]);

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
      minZoom: 4,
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

  const shelterPositions = useMemo(
    () => computeDelhiShelterPositions(rankedShelters),
    [rankedShelters]
  );

  const displayCoordByShelterId = useMemo(() => {
    const map = new Map();
    shelterPositions.forEach((item) => {
      map.set(item.shelter.shelter_id, [item.displayLat, item.displayLng]);
    });
    return map;
  }, [shelterPositions]);

  const badgeNumByShelterId = useMemo(() => {
    const map = new Map();
    shelterPositions.forEach((item) => {
      map.set(item.shelter.shelter_id, item.badgeNum);
    });
    return map;
  }, [shelterPositions]);

  // Render origin, fixed Delhi-pinned shelter markers, and active origin route (zero cluster circles)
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

    shelterPositions.forEach(({ shelter: s, badgeNum, displayLat, displayLng }) => {
      const styleMeta = SHELTER_STATUS_MAP[s.display_status] || SHELTER_STATUS_MAP.UNVERIFIED;
      const isHighlighted = highlightedId === s.shelter_id;

      const icon = buildShelterMarkerIcon({
        shelter: s,
        badgeNum,
        styleMeta,
        highlighted: isHighlighted,
      });
      const popupHtml = buildShelterPopupHtml(s, badgeNum, styleMeta);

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
    shelterPositions,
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
    L.polyline(
      [fleet.selectedVan.position, targetCoords],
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
      const visualPos = van.position;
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

      const vanIcon = buildVanMarkerIcon({
        van,
        selected: isVanSelected,
        heading,
        flipX,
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
      if (copiedTimerRef.current) {
        window.clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = window.setTimeout(() => {
        setCopiedCoords(false);
        copiedTimerRef.current = null;
      }, 2000);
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

        {!isLiveUnlinked && !unverifiedBannerDismissed && (
          <div
            className={`rb-unverified-guide-strip ${
              allSheltersUnverified ? "" : "rb-unverified-guide-strip--info"
            }`.trim()}
            role="status"
            aria-label={allSheltersUnverified ? "Unverified shelter guidance" : "Dispatch map guide"}
          >
            <div className="rb-unverified-guide-top">
              <div>
                <div className="rb-row" style={{ gap: "8px", flexWrap: "wrap" }}>
                  <span className="rb-banner-title">
                    {allSheltersUnverified
                      ? "All shelters are currently unverified (>2h heartbeat). Verify one in Warden Console to test atomic bed holds."
                      : verifiedCount > 0
                      ? `Delhi-NCR Dispatch Map Guide · ${verifiedCount}/${rankedShelters.length} Verified Shelters Ready`
                      : "Delhi-NCR Dispatch Map Guide"}
                  </span>
                  <span className="rb-page-guide-step rb-mono rb-tabular">
                    Step {(guideCaptionIdx !== null ? guideCaptionIdx : guideManualIdx) + 1}/{guideSteps.length}
                  </span>
                </div>
                <div className="rb-voice-caption-line" aria-live="polite">
                  {guideCaptionIdx !== null
                    ? guideSteps[guideCaptionIdx]?.caption
                    : guideSteps[guideManualIdx]?.caption}
                </div>
              </div>
              <div className="rb-unverified-guide-actions">
                <Button
                  size="sm"
                  aria-label="Next map guide tip"
                  onClick={() => {
                    stopGuideSpeech();
                    setGuideManualIdx((prev) => (prev + 1) % guideSteps.length);
                  }}
                >
                  Next Tip
                </Button>
                <ListenGuideButton
                  isSpeaking={isSpeakingGuide}
                  speechSupported={speechSupported}
                  dialect={dialect}
                  onDialectChange={setDialect}
                  onToggle={() => toggleGuideSpeech(0)}
                  ariaLabel="Listen to dispatch map guide"
                />
                {isWarden ? (
                  <Link
                    className="rb-btn rb-btn-sm rb-btn-primary"
                    to="/warden"
                    state={{ from: "/map" }}
                    onClick={stopGuideSpeech}
                  >
                    Open Warden Console →
                  </Link>
                ) : allSheltersUnverified ? (
                  authMode === "sandbox" ? (
                    <Link
                      className="rb-btn rb-btn-sm rb-btn-primary"
                      to="/login"
                      onClick={stopGuideSpeech}
                    >
                      Sign in as Warden →
                    </Link>
                  ) : (
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => {
                        stopGuideSpeech();
                        signOut();
                        navigate("/login", { replace: true });
                      }}
                    >
                      Sign in as Warden →
                    </Button>
                  )
                ) : null}
                <Button
                  size="sm"
                  aria-label="Dismiss map guide"
                  onClick={() => {
                    stopGuideSpeech();
                    setUnverifiedBannerDismissed(true);
                  }}
                >
                  Dismiss
                </Button>
              </div>
            </div>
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
            <div className="rb-map-stage">
              <div ref={mapContainerRef} className="rb-map-box" />

              {!isLiveUnlinked && fleet.selectedVan && vanNearest?.shelter && (
                <div
                  className={`rb-map-sheet ${dispatchCollapsed ? "rb-map-sheet--collapsed" : ""}`.trim()}
                  role="region"
                  aria-label="Selected simulated van route"
                >
                  <div className="rb-map-sheet-head">
                    <div className="rb-row" style={{ gap: "6px", flexWrap: "wrap" }}>
                      <StatusTag status="SIMULATION" text="SIMULATION" />
                      <strong className="rb-tabular">{fleet.selectedVan.label}</strong>
                      <span className="rb-muted">→</span>
                      <strong className="rb-mono">{vanNearest.shelter.shelter_id}</strong>
                    </div>
                    <div className="rb-row" style={{ gap: "6px" }}>
                      <Button
                        size="sm"
                        aria-expanded={!dispatchCollapsed}
                        aria-label={dispatchCollapsed ? "Expand dispatch card" : "Collapse dispatch card"}
                        onClick={() => setDispatchCollapsed((prev) => !prev)}
                      >
                        {dispatchCollapsed ? "Expand" : "Hide"}
                      </Button>
                      <Button size="sm" onClick={fleet.clearSelectedVan}>
                        Clear
                      </Button>
                    </div>
                  </div>
                  {!dispatchCollapsed && (
                    <>
                      <div className="rb-row" style={{ justifyContent: "space-between", gap: "6px" }}>
                        <strong className="rb-map-sheet-shelter">{vanNearest.shelter.name}</strong>
                        <StatusTag status={vanNearest.shelter.display_status} />
                      </div>
                      <div className="rb-map-sheet-meta rb-tabular">
                        <span>
                          Dist: <strong className="rb-mono">{vanNearest.distanceKm} km</strong> (
                          {vanNearest.bearing.cardinal} {vanNearest.bearing.degrees}°)
                        </span>
                        <span>
                          ETA:{" "}
                          <strong title={vanNearest.etaBand.label}>
                            ~{vanNearest.etaBand.minMinutes}–{vanNearest.etaBand.maxMinutes} min
                          </strong>
                        </span>
                        <span>
                          Open:{" "}
                          <strong>
                            {vanNearest.shelter.available_beds}/{vanNearest.shelter.total_beds}
                          </strong>
                        </span>
                      </div>
                      <div className="rb-row" style={{ justifyContent: "space-between", gap: "8px" }}>
                        <span className="rb-muted" style={{ fontSize: "10.5px" }}>
                          SIMULATION (Client-Side Motion)
                        </span>
                        <Link
                          className="rb-btn rb-btn-sm rb-btn-primary"
                          to={`/shelters/${vanNearest.shelter.shelter_id}`}
                          state={{ from: "/map" }}
                        >
                          Open Bed Grid
                        </Link>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>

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
                  const isVanMatch =
                    !isLiveUnlinked &&
                    Boolean(fleet.selectedVan) &&
                    vanNearest?.shelter?.shelter_id === s.shelter_id;
                  const isHighlighted =
                    isVanMatch ||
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
                      role="button"
                      tabIndex={0}
                      aria-label={`Select shelter ${s.shelter_id} ${s.name}`}
                      className={`rb-shelter-item ${isVanMatch ? "rb-shelter-item--van-match" : ""}`.trim()}
                      onClick={() => {
                        fleet.clearSelectedVan();
                        setSelectedShelterId(s.shelter_id);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          fleet.clearSelectedVan();
                          setSelectedShelterId(s.shelter_id);
                        }
                      }}
                      style={{
                        cursor: "pointer",
                        borderColor: isHighlighted ? "var(--accent)" : undefined,
                      }}
                    >
                      <div className="rb-row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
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
                          {isVanMatch && (
                            <span className="rb-nearest-van-tag rb-mono rb-tabular">
                              Nearest to {fleet.selectedVan.label}
                            </span>
                          )}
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
