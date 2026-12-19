export const TILE_URL =
  import.meta.env.VITE_MAP_TILE_URL ||
  "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

export const TILE_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

export const NEUTRAL_FALLBACK_CENTER = {
  id: "neutral-unlinked",
  label: "Neutral India Map (Unlinked)",
  lat: 22.5937,
  lng: 78.9629,
  zoom: 5,
};

export const DEFAULT_CENTER = {
  id: "delhi-default",
  label: "Delhi-NCR Center",
  lat: 28.6448,
  lng: 77.2167,
};

export const DELHI_NCR_PRESETS = [
  { id: "kashmiri-gate", label: "Kashmiri Gate", lat: 28.6675, lng: 77.2282 },
  { id: "old-delhi", label: "Old Delhi Station", lat: 28.6619, lng: 77.2274 },
  { id: "connaught-place", label: "Connaught Place", lat: 28.6315, lng: 77.2167 },
  { id: "sarai-kale-khan", label: "Sarai Kale Khan", lat: 28.5892, lng: 77.2565 },
];

export const MAX_DELHI_NCR_RADIUS_KM = 50;
export const PATROL_ROAD_FACTOR = 1.35;
export const GPS_STALE_AFTER_SEC = 120;

export const DISPATCH_FILTERS = [
  { key: "ALL", label: "All" },
  { key: "VERIFIED", label: "Verified Only" },
  { key: "Family", label: "Family" },
  { key: "Senior", label: "Senior" },
  { key: "General", label: "General" },
];

export function haversineKm(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return 6371 * c;
}

export function isWithinDelhiNcr(lat, lng) {
  return (
    haversineKm(lat, lng, DEFAULT_CENTER.lat, DEFAULT_CENTER.lng) <=
    MAX_DELHI_NCR_RADIUS_KM
  );
}

const CARDINAL_DIRS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

export function computeBearing(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const toDeg = (rad) => (rad * 180) / Math.PI;
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const dLambda = toRad(lng2 - lng1);
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  const deg = (Math.round(toDeg(Math.atan2(y, x))) + 360) % 360;
  const cardinal = CARDINAL_DIRS[Math.round(deg / 45) % 8];
  return { degrees: deg, cardinal };
}

export function estimatePatrolEtaBand(distanceKm) {
  const dist = Number(distanceKm ?? 0);
  if (!Number.isFinite(dist) || dist <= 0.05) {
    return { roadKm: 0, minMinutes: 1, maxMinutes: 2, label: "~1–2 min (×1.35 road est.)" };
  }
  const roadKm = dist * PATROL_ROAD_FACTOR;
  const minMinutes = Math.max(1, Math.round((roadKm / 28) * 60));
  const maxMinutes = Math.max(minMinutes + 1, Math.round((roadKm / 15) * 60));
  return {
    roadKm: Number(roadKm.toFixed(2)),
    minMinutes,
    maxMinutes,
    label: `~${minMinutes}–${maxMinutes} min (${roadKm.toFixed(1)} km ×1.35 est.)`,
  };
}

export function matchesShelterFilter(shelter, filterKey) {
  if (!shelter) return false;
  if (filterKey === "ALL") return true;
  if (filterKey === "VERIFIED") {
    return shelter.verified_status === "VERIFIED" && Number(shelter.available_beds || 0) > 0;
  }
  return Number(shelter.available_by_zone?.[filterKey] || 0) > 0;
}

export function rankSheltersForDispatch(shelters, originLat, originLng) {
  return [...(shelters || [])]
    .map((s) => {
      const clientDist = Number(haversineKm(originLat, originLng, s.lat, s.lng).toFixed(2));
      const distanceKm = clientDist;
      const bearing = computeBearing(originLat, originLng, s.lat, s.lng);
      const etaBand = estimatePatrolEtaBand(distanceKm);
      const hasOpen = Number(s.available_beds || 0) > 0;
      const readinessTier = !hasOpen ? 2 : s.verified_status === "VERIFIED" ? 0 : 1;
      return {
        ...s,
        displayDistanceKm: clientDist,
        distanceKm,
        bearing,
        etaBand,
        readinessTier,
      };
    })
    .sort((a, b) => {
      if (a.readinessTier !== b.readinessTier) return a.readinessTier - b.readinessTier;
      if (a.distanceKm !== b.distanceKm) return a.distanceKm - b.distanceKm;
      if (b.available_beds !== a.available_beds) return b.available_beds - a.available_beds;
      return String(a.shelter_id).localeCompare(String(b.shelter_id));
    });
}

export const SIMULATED_VANS_INITIAL = [
  {
    id: "van-1",
    label: "Van #1 (North Delhi Loop)",
    position: [28.706, 77.185],
    patrolWaypoints: [
      [28.706, 77.185],
      [28.704, 77.224],
      [28.686, 77.206],
      [28.690, 77.170],
    ],
    headingDeg: 95,
    speedKmh: 24,
  },
  {
    id: "van-2",
    label: "Van #2 (West Delhi Loop)",
    position: [28.650, 77.136],
    patrolWaypoints: [
      [28.650, 77.136],
      [28.656, 77.174],
      [28.622, 77.174],
      [28.618, 77.132],
    ],
    headingDeg: 78,
    speedKmh: 22,
  },
  {
    id: "van-3",
    label: "Van #3 (East Delhi Loop)",
    position: [28.678, 77.274],
    patrolWaypoints: [
      [28.678, 77.274],
      [28.674, 77.304],
      [28.620, 77.298],
      [28.624, 77.270],
    ],
    headingDeg: 92,
    speedKmh: 26,
  },
  {
    id: "van-4",
    label: "Van #4 (South Delhi Loop)",
    position: [28.554, 77.186],
    patrolWaypoints: [
      [28.554, 77.186],
      [28.550, 77.242],
      [28.532, 77.228],
      [28.538, 77.174],
    ],
    headingDeg: 96,
    speedKmh: 24,
  },
];

export function pickNearestShelterForPoint(shelters, lat, lng) {
  const list = shelters || [];
  if (list.length === 0) return null;

  let nearest = null;
  let nearestDist = Infinity;
  for (const s of list) {
    const d = haversineKm(lat, lng, s.lat, s.lng);
    if (d < nearestDist) {
      nearest = s;
      nearestDist = d;
    }
  }
  if (!nearest) return null;

  const distanceKm = Number(nearestDist.toFixed(2));
  const bearing = computeBearing(lat, lng, nearest.lat, nearest.lng);
  const etaBand = estimatePatrolEtaBand(distanceKm);
  return { shelter: nearest, distanceKm, bearing, etaBand };
}

export function scoreShelterForFleet(shelter, lat, lng, preferredZone = null) {
  const distanceKm = haversineKm(lat, lng, shelter.lat, shelter.lng);
  const bearing = computeBearing(lat, lng, shelter.lat, shelter.lng);
  const etaSec = Math.max(15, Math.round(((distanceKm * PATROL_ROAD_FACTOR) / 24) * 3600));
  const verifiedScore = shelter.verified_status === "VERIFIED" ? 1000 : 0;
  const availableBeds = Number(shelter.available_beds || 0);
  const openScore = availableBeds > 0 ? 500 + availableBeds * 10 : -500;
  const zoneBeds = preferredZone
    ? Number(shelter.available_by_zone?.[preferredZone] || 0)
    : Number(shelter.available_by_zone?.Senior || 0) +
      Number(shelter.available_by_zone?.Family || 0) +
      Number(shelter.available_by_zone?.General || 0);
  const zoneScore = preferredZone ? (zoneBeds > 0 ? 150 + zoneBeds * 15 : 0) : zoneBeds * 5;
  const score = verifiedScore + openScore + zoneScore - distanceKm * 25;
  return { score, distanceKm: Number(distanceKm.toFixed(2)), bearing, etaSec };
}

export function pickBestCandidateShelter(
  shelters,
  lat,
  lng,
  { excludeIds = [], preferredZone = null } = {}
) {
  const candidates = (shelters || []).filter(
    (s) =>
      s.verified_status === "VERIFIED" &&
      Number(s.available_beds || 0) > 0 &&
      !excludeIds.includes(s.shelter_id)
  );
  if (candidates.length === 0) return null;

  let best = null;
  let bestMeta = null;
  for (const s of candidates) {
    const meta = scoreShelterForFleet(s, lat, lng, preferredZone);
    if (!bestMeta || meta.score > bestMeta.score) {
      best = s;
      bestMeta = meta;
    }
  }
  return best ? { shelter: best, ...bestMeta } : null;
}
