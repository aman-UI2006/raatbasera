export const BED_STATUS_MAP = {
  AVAILABLE: {
    label: "Available",
    symbol: "○",
    cssColor: "var(--bed-available)",
    cssBg: "var(--bed-available-bg)",
  },
  HELD: {
    label: "Held",
    symbol: "◔",
    cssColor: "var(--bed-held)",
    cssBg: "var(--bed-held-bg)",
  },
  OCCUPIED: {
    label: "Occupied",
    symbol: "●",
    cssColor: "var(--bed-occupied)",
    cssBg: "var(--bed-occupied-bg)",
  },
};

export const SHELTER_STATUS_MAP = {
  VERIFIED: {
    label: "Verified",
    symbol: "●",
    cssColor: "var(--status-verified)",
    cssBg: "var(--status-verified-bg)",
    markerHex: "#15803d",
  },
  UNVERIFIED: {
    label: "Unverified",
    symbol: "◔",
    cssColor: "var(--status-unverified)",
    cssBg: "var(--status-unverified-bg)",
    markerHex: "#b45309",
  },
  FULL: {
    label: "Full",
    symbol: "×",
    cssColor: "var(--status-full)",
    cssBg: "var(--status-full-bg)",
    markerHex: "#b91c1c",
  },
};

export const ZONES = [
  { key: "Senior", label: "Senior Zone (S-01 to S-04)" },
  { key: "Family", label: "Family Zone (F-01 to F-04)" },
  { key: "General", label: "General Zone (G-01 to G-04)" },
];

export function formatHeartbeatAge(epochSec) {
  if (!epochSec) return "Never verified";
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - Number(epochSec));
  if (diff < 60) return "Just now";
  const mins = Math.floor(diff / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hrs}h ${remMins}m ago` : `${hrs}h ago`;
}
