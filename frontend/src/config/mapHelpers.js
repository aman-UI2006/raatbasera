import L from "leaflet";
import { haversineKm } from "./mapConfig.js";

/**
 * Escapes HTML special characters before interpolating metadata into Leaflet popups/tooltips.
 * @param {unknown} value
 * @returns {string}
 */
export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Formats an epoch-second timestamp into the browser's local time string.
 * @param {number|null|undefined} epochSec
 * @returns {string}
 */
export function formatTimeFromEpoch(epochSec) {
  if (!epochSec) return "";
  return new Date(Number(epochSec) * 1000).toLocaleTimeString();
}

/**
 * Extracts numeric badge index from a shelter ID such as "SH-01".
 * @param {string} shelterId
 * @param {number} fallbackIndex
 * @returns {number}
 */
export function getShelterDisplayNumber(shelterId, fallbackIndex) {
  const digits = String(shelterId || "").replace(/\D/g, "");
  const num = Number.parseInt(digits, 10);
  return Number.isFinite(num) && num > 0 ? num : fallbackIndex + 1;
}

/**
 * Classifies device geolocation accuracy into street, neighborhood, or approximate tiers.
 * @param {number|null|undefined} accuracyMeters
 * @returns {"street"|"neighborhood"|"approximate"}
 */
export function getAccuracyTier(accuracyMeters) {
  const acc = Number(accuracyMeters);
  if (!Number.isFinite(acc) || acc <= 0) return "approximate";
  if (acc <= 100) return "street";
  if (acc <= 2000) return "neighborhood";
  return "approximate";
}

/**
 * Computes fixed, zoom-independent Delhi coordinates for shelters so close pairs (<2.2 km)
 * do not overlap at city zoom while staying anchored strictly inside Delhi when zoomed out.
 * @param {Array<object>} shelters
 * @returns {Array<{shelter: object, badgeNum: number, displayLat: number, displayLng: number}>}
 */
export function computeDelhiShelterPositions(shelters) {
  if (!shelters || shelters.length === 0) return [];

  const MIN_SEP_KM = 2.2;
  const items = [...shelters]
    .sort((a, b) => String(a.shelter_id).localeCompare(String(b.shelter_id)))
    .map((s, idx) => ({
      shelter: s,
      badgeNum: getShelterDisplayNumber(s.shelter_id, idx),
      displayLat: Number(s.lat),
      displayLng: Number(s.lng),
    }));

  for (let pass = 0; pass < 3; pass += 1) {
    for (let i = 0; i < items.length; i += 1) {
      for (let j = i + 1; j < items.length; j += 1) {
        const a = items[i];
        const b = items[j];
        const distKm = haversineKm(a.displayLat, a.displayLng, b.displayLat, b.displayLng);
        if (distKm >= MIN_SEP_KM) continue;

        const dLat = b.displayLat - a.displayLat;
        const dLng = b.displayLng - a.displayLng;
        const angle =
          Math.abs(dLat) + Math.abs(dLng) > 1e-6
            ? Math.atan2(dLat, dLng)
            : (Math.PI / 4) * ((i + j) % 4 + 1);

        const pushKm = (MIN_SEP_KM - distKm) / 2 + 0.08;
        const deltaLat = (Math.sin(angle) * pushKm) / 111.0;
        const deltaLng =
          (Math.cos(angle) * pushKm) / (111.0 * Math.cos((a.displayLat * Math.PI) / 180));

        a.displayLat = Number((a.displayLat - deltaLat).toFixed(6));
        a.displayLng = Number((a.displayLng - deltaLng).toFixed(6));
        b.displayLat = Number((b.displayLat + deltaLat).toFixed(6));
        b.displayLng = Number((b.displayLng + deltaLng).toFixed(6));
      }
    }
  }

  return items;
}

/**
 * Builds the Leaflet divIcon for a Delhi shelter marker with explicit dimensions to avoid CLS.
 * @param {{ shelter: object, badgeNum: number, styleMeta: object, highlighted: boolean }} opts
 */
export function buildShelterMarkerIcon({ shelter, badgeNum, styleMeta, highlighted }) {
  return L.divIcon({
    className: "",
    iconSize: [48, 48],
    iconAnchor: [24, 24],
    popupAnchor: [0, -22],
    html: `
      <div class="rb-shelter-marker ${highlighted ? "rb-shelter-marker--active" : ""}" style="border-color:${escapeHtml(styleMeta.markerHex)};" title="#${badgeNum} ${escapeHtml(shelter.shelter_id)}: ${Number(shelter.available_beds)}/${Number(shelter.total_beds)} beds open">
        <span class="rb-shelter-pin-frame">
          <img src="/visuals/rb-shelter-pin.png" alt="" width="34" height="34" class="rb-shelter-pin-img" />
        </span>
        <span class="rb-shelter-count-badge" style="background:${escapeHtml(styleMeta.markerHex)};">
          ${badgeNum}
        </span>
      </div>
    `,
  });
}

/**
 * Builds escaped HTML popup content for a shelter marker.
 * @param {object} shelter
 * @param {number} badgeNum
 * @param {object} styleMeta
 * @returns {string}
 */
export function buildShelterPopupHtml(shelter, badgeNum, styleMeta) {
  return `
    <div style="min-width:205px;font-family:sans-serif;font-size:13px;">
      <div style="font-weight:700;margin-bottom:4px;">#${badgeNum} · ${escapeHtml(shelter.name)}</div>
      <div style="margin-bottom:4px;">Status: <strong>${escapeHtml(styleMeta.label)}</strong></div>
      <div style="margin-bottom:4px;">Open Beds: <strong>${Number(shelter.available_beds)}/${Number(shelter.total_beds)}</strong></div>
      <div style="margin-bottom:4px;">Distance: <strong>${escapeHtml(shelter.displayDistanceKm)} km (${escapeHtml(
        shelter.bearing.cardinal
      )} ${Number(shelter.bearing.degrees)}&deg;)</strong></div>
      <div style="margin-bottom:8px;">Patrol ETA: <strong>${escapeHtml(shelter.etaBand.label)}</strong></div>
      <button type="button" data-shelter-nav="${escapeHtml(
        shelter.shelter_id
      )}" style="padding:5px 10px;background:#1d4ed8;color:#fff;border:none;border-radius:4px;cursor:pointer;font-weight:600;">
        Open Bed Grid
      </button>
    </div>
  `;
}

/**
 * Builds the Leaflet divIcon for a simulated patrol van marker with heading and flipX.
 * @param {{ van: object, selected: boolean, heading: number, flipX: number }} opts
 */
export function buildVanMarkerIcon({ van, selected, heading, flipX }) {
  return L.divIcon({
    className: "rb-van-leaflet-icon",
    iconSize: [44, 44],
    iconAnchor: [22, 22],
    html: `
      <div class="rb-van-wrap" title="SIMULATION (Client-Side Motion): ${escapeHtml(van.label)} — click to route">
        <div class="rb-van-radar-ring"></div>
        <div class="rb-van-pulse" style="display:${selected ? "block" : "none"};"></div>
        <div class="rb-van-heading-ring" style="transform:rotate(${heading}deg);">
          <span class="rb-van-nav-cone"></span>
          <span class="rb-van-chevron"></span>
        </div>
        <div class="rb-van-marker ${selected ? "rb-van-marker--selected" : ""}">
          <img src="/visuals/rb-van-side-3d.png" alt="" width="38" height="38" class="rb-van-pin-img" style="transform:scaleX(${flipX});" />
        </div>
        <span class="rb-van-tag">${escapeHtml(van.shortCode)}</span>
      </div>
    `,
  });
}
