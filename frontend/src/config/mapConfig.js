export const TILE_URL =
  import.meta.env.VITE_MAP_TILE_URL ||
  "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

export const TILE_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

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
