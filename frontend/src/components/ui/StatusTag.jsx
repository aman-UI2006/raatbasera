import React from "react";
import { BED_STATUS_MAP, SHELTER_STATUS_MAP } from "../../config/statusMap.js";

export default function StatusTag({ status, text }) {
  const entry = SHELTER_STATUS_MAP[status] ||
    BED_STATUS_MAP[status] ||
    (status === "SIMULATION"
      ? {
          label: "Simulation",
          symbol: "◈",
          cssColor: "var(--status-sim)",
          cssBg: "var(--status-sim-bg)",
        }
      : null) || {
      label: status || "Unknown",
      symbol: "·",
      cssColor: "var(--text-muted)",
      cssBg: "var(--bg-subtle)",
    };

  return (
    <span
      className="rb-tag"
      style={{
        color: entry.cssColor,
        backgroundColor: entry.cssBg,
      }}
    >
      <span aria-hidden="true">{entry.symbol}</span>
      <span>{text || entry.label}</span>
    </span>
  );
}
