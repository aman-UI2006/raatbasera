import React from "react";
import { BED_STATUS_MAP } from "../../config/statusMap.js";

export default function BedTile({ bed, selected = false, disabled = false, onToggle }) {
  const meta = BED_STATUS_MAP[bed.status] || BED_STATUS_MAP.OCCUPIED;
  const clickable = bed.status === "AVAILABLE" && !disabled;

  let subtext = meta.label;
  if (bed.status === "HELD") {
    subtext = bed.is_mine
      ? `Your Hold${bed.pickup_code ? ` (${bed.pickup_code})` : ""}`
      : "Held by another van";
  }

  return (
    <button
      type="button"
      disabled={!clickable}
      aria-pressed={clickable ? selected : undefined}
      aria-label={`${bed.label} (${bed.zone || "Shelter"} zone): ${subtext}${
        selected ? ", selected" : ""
      }`}
      onClick={() => clickable && onToggle?.(bed.label)}
      className={`rb-bed-tile ${selected ? "selected" : ""}`.trim()}
      style={{
        color: "var(--text-primary)",
        backgroundColor: meta.cssBg,
        borderColor: selected ? "var(--accent)" : meta.cssColor,
      }}
    >
      <div className="rb-bed-top">
        <span className="rb-tabular">{bed.label}</span>
        <span style={{ color: meta.cssColor }} aria-hidden="true">
          {meta.symbol}
        </span>
      </div>
      <div className="rb-bed-sub">{subtext}</div>
    </button>
  );
}
