import React, { useEffect, useRef, useState } from "react";
import { BED_STATUS_MAP } from "../../config/statusMap.js";

function CheckMarkIcon() {
  return (
    <svg
      className="rb-bed-check-icon"
      width="12"
      height="12"
      viewBox="0 0 12 12"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M2.5 6.2L4.9 8.6L9.5 3.4"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function TopDownCotFallbackSvg() {
  return (
    <svg
      className="rb-bed-topdown-svg"
      viewBox="0 0 120 72"
      width="64"
      height="38"
      fill="none"
      aria-hidden="true"
    >
      <rect x="6" y="8" width="108" height="56" rx="8" fill="#E2E8F0" stroke="#334155" strokeWidth="2.5" />
      <rect x="13" y="15" width="22" height="42" rx="5" fill="#1E293B" stroke="#0F172A" strokeWidth="1.5" />
      <rect x="40" y="13" width="44" height="46" rx="4" fill="#334155" stroke="#0F172A" strokeWidth="1.5" />
      <rect x="82" y="13" width="24" height="46" rx="4" fill="#D97706" stroke="#0F172A" strokeWidth="1.5" />
    </svg>
  );
}

/**
 * Compact single-surface bed tile with 2-row layout (ID + compact status indicator,
 * centered top-down bed graphic), accessible aria-label/title, and GPU-composited states.
 * @param {{
 *   bed: object,
 *   selected?: boolean,
 *   disabled?: boolean,
 *   readOnly?: boolean,
 *   onToggle?: (label: string) => void
 * }} props
 */
export default function BedTile({
  bed,
  selected = false,
  disabled = false,
  readOnly = false,
  onToggle,
}) {
  const meta = BED_STATUS_MAP[bed.status] || BED_STATUS_MAP.OCCUPIED;
  const clickable = !readOnly && bed.status === "AVAILABLE" && !disabled;
  const zoneKey = String(bed.zone || "General").toLowerCase();
  const stateKey = selected ? "selected" : String(bed.status || "OCCUPIED").toLowerCase();

  const [flashing, setFlashing] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const mountedRef = useRef(false);
  const prevStateRef = useRef(`${bed.status}::${bed.hold_id || ""}`);
  const flashTimerRef = useRef(null);

  useEffect(() => {
    const nextSignature = `${bed.status}::${bed.hold_id || ""}`;
    if (!mountedRef.current) {
      mountedRef.current = true;
      prevStateRef.current = nextSignature;
      return;
    }

    if (prevStateRef.current !== nextSignature) {
      prevStateRef.current = nextSignature;
      setFlashing(false);
      window.clearTimeout(flashTimerRef.current);
      // Trigger one clean animation frame reset before re-adding flash class
      const rafId = window.requestAnimationFrame(() => {
        setFlashing(true);
        flashTimerRef.current = window.setTimeout(() => {
          setFlashing(false);
          flashTimerRef.current = null;
        }, 680);
      });
      return () => window.cancelAnimationFrame(rafId);
    }
    return undefined;
  }, [bed.status, bed.hold_id]);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current) {
        window.clearTimeout(flashTimerRef.current);
      }
    };
  }, []);

  const pillLabel = selected ? "Selected" : meta.label;
  let subtext = "Open bed";
  if (selected) {
    subtext = "Ready to hold";
  } else if (bed.status === "AVAILABLE") {
    subtext = readOnly ? "Open bed" : "Tap to select";
  } else if (bed.status === "HELD") {
    if (readOnly) {
      subtext = bed.hold_id ? `Hold ${bed.hold_id}` : "Active hold";
    } else {
      subtext = bed.is_mine
        ? `Your hold${bed.pickup_code ? ` (${bed.pickup_code})` : ""}`
        : "Held by another van";
    }
  } else if (bed.status === "OCCUPIED") {
    subtext = "Checked in";
  }

  const showPulseDot = selected || bed.status === "HELD";
  const tileClasses = [
    "rb-bed-tile",
    `rb-bed-tile--zone-${zoneKey}`,
    `rb-bed-tile--${stateKey}`,
    selected ? "selected" : "",
    readOnly ? "rb-bed-tile--readonly" : "",
    flashing ? "rb-bed-tile--flash" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const innerContent = (
    <>
      <div className="rb-bed-top">
        <span className="rb-bed-id rb-tabular">{bed.label}</span>
        <span className={`rb-bed-status rb-bed-status--${stateKey}`}>
          {selected ? (
            <CheckMarkIcon />
          ) : (
            <span
              className={`rb-bed-pill-dot ${showPulseDot ? "rb-bed-pill-dot--pulse" : ""}`.trim()}
              aria-hidden="true"
            />
          )}
          <span>{pillLabel}</span>
        </span>
      </div>
      <div className="rb-bed-main">
        {imgFailed ? (
          <TopDownCotFallbackSvg />
        ) : (
          <img
            src="/visuals/rb-bed-top-blue.png"
            alt=""
            width="64"
            height="38"
            loading="lazy"
            decoding="async"
            className="rb-bed-topdown-img"
            onError={() => setImgFailed(true)}
          />
        )}
      </div>
    </>
  );

  const ariaLabel = `${bed.label} (${bed.zone || "Shelter"} zone): ${pillLabel}, ${subtext}`;

  if (readOnly) {
    return (
      <div className={tileClasses} aria-label={ariaLabel} title={ariaLabel}>
        {innerContent}
      </div>
    );
  }

  return (
    <button
      type="button"
      disabled={!clickable}
      aria-pressed={selected ? true : clickable ? false : undefined}
      aria-label={ariaLabel}
      title={ariaLabel}
      onClick={() => clickable && onToggle?.(bed.label)}
      className={tileClasses}
    >
      {innerContent}
    </button>
  );
}
