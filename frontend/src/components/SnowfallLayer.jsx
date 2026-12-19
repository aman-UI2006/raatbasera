import React, { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";

const SHADES = {
  cobalt: { stroke: "#1d4ed8", fill: "#93c5fd" },
  glacier: { stroke: "#0284c7", fill: "#bae6fd" },
  indigo: { stroke: "#4338ca", fill: "#c7d2fe" },
  slate: { stroke: "#334155", fill: "#cbd5e1" },
  amber: { stroke: "#d97706", fill: "#fde68a" },
};

// Curated 20-flake multi-tier distribution (GPU transform + opacity only)
const FLAKES = [
  { id: 1, left: "4%", size: 16, kind: "crystal", shade: "cobalt", tier: "far", duration: "23s", delay: "-3s", drift: "18px", spin: "160deg" },
  { id: 2, left: "9%", size: 28, kind: "crystal", shade: "glacier", tier: "near", duration: "14s", delay: "-9s", drift: "-24px", spin: "-150deg" },
  { id: 3, left: "14%", size: 13, kind: "sparkle", shade: "amber", tier: "mid", duration: "17s", delay: "-1s", drift: "16px", spin: "210deg" },
  { id: 4, left: "19%", size: 22, kind: "crystal", shade: "indigo", tier: "mid", duration: "18s", delay: "-12s", drift: "-20px", spin: "175deg" },
  { id: 5, left: "24%", size: 30, kind: "crystal", shade: "slate", tier: "near", duration: "13.5s", delay: "-15s", drift: "-26px", spin: "145deg" },
  { id: 6, left: "29%", size: 18, kind: "sparkle", shade: "glacier", tier: "mid", duration: "16.5s", delay: "-4s", drift: "22px", spin: "-170deg" },
  { id: 7, left: "34%", size: 14, kind: "crystal", shade: "amber", tier: "far", duration: "22s", delay: "-18s", drift: "-15px", spin: "130deg" },
  { id: 8, left: "39%", size: 26, kind: "crystal", shade: "cobalt", tier: "near", duration: "15s", delay: "-7s", drift: "24px", spin: "-160deg" },
  { id: 9, left: "44%", size: 15, kind: "sparkle", shade: "indigo", tier: "mid", duration: "19s", delay: "-11s", drift: "-18px", spin: "200deg" },
  { id: 10, left: "49%", size: 24, kind: "sparkle", shade: "amber", tier: "near", duration: "14.5s", delay: "-10s", drift: "-22px", spin: "180deg" },
  { id: 11, left: "54%", size: 20, kind: "crystal", shade: "slate", tier: "mid", duration: "17.5s", delay: "-14s", drift: "20px", spin: "-165deg" },
  { id: 12, left: "59%", size: 32, kind: "crystal", shade: "glacier", tier: "near", duration: "13s", delay: "-5s", drift: "26px", spin: "-155deg" },
  { id: 13, left: "64%", size: 17, kind: "crystal", shade: "indigo", tier: "mid", duration: "18.5s", delay: "-16s", drift: "-19px", spin: "170deg" },
  { id: 14, left: "69%", size: 13, kind: "sparkle", shade: "amber", tier: "far", duration: "21.5s", delay: "-8s", drift: "15px", spin: "-205deg" },
  { id: 15, left: "74%", size: 27, kind: "crystal", shade: "cobalt", tier: "near", duration: "14.2s", delay: "-13s", drift: "-25px", spin: "150deg" },
  { id: 16, left: "79%", size: 19, kind: "sparkle", shade: "slate", tier: "mid", duration: "16.8s", delay: "-3.5s", drift: "21px", spin: "-185deg" },
  { id: 17, left: "84%", size: 25, kind: "crystal", shade: "indigo", tier: "near", duration: "15.2s", delay: "-6.5s", drift: "23px", spin: "-145deg" },
  { id: 18, left: "89%", size: 16, kind: "sparkle", shade: "amber", tier: "mid", duration: "17.2s", delay: "-12.5s", drift: "-18px", spin: "195deg" },
  { id: 19, left: "93%", size: 21, kind: "crystal", shade: "cobalt", tier: "mid", duration: "19.2s", delay: "-4.5s", drift: "19px", spin: "-175deg" },
  { id: 20, left: "96%", size: 29, kind: "crystal", shade: "glacier", tier: "near", duration: "13.8s", delay: "-9.5s", drift: "-22px", spin: "160deg" },
  { id: 21, left: "2%", size: 17, kind: "sparkle", shade: "amber", tier: "near", duration: "13.2s", delay: "-2.5s", drift: "16px", spin: "210deg" },
  { id: 22, left: "16%", size: 24, kind: "crystal", shade: "glacier", tier: "near", duration: "14.4s", delay: "-8.2s", drift: "-18px", spin: "-165deg" },
  { id: 23, left: "41%", size: 19, kind: "sparkle", shade: "cobalt", tier: "near", duration: "12.8s", delay: "-5.8s", drift: "20px", spin: "195deg" },
  { id: 24, left: "57%", size: 16, kind: "sparkle", shade: "indigo", tier: "mid", duration: "15.6s", delay: "-10.4s", drift: "-16px", spin: "-210deg" },
  { id: 25, left: "78%", size: 25, kind: "crystal", shade: "amber", tier: "near", duration: "13.6s", delay: "-4.2s", drift: "22px", spin: "170deg" },
  { id: 26, left: "98%", size: 18, kind: "sparkle", shade: "glacier", tier: "near", duration: "12.5s", delay: "-7.1s", drift: "-18px", spin: "-195deg" },
];

const ARM_ANGLES = [0, 60, 120, 180, 240, 300];

function FrostSnowflakeSvg({ size, stroke, fill }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      {ARM_ANGLES.map((angle) => (
        <g key={angle} transform={`rotate(${angle} 16 16)`}>
          <path
            d="M16 16V4.5M16 9.5L12.6 6.8M16 9.5L19.4 6.8M16 12.6L13.7 10.9M16 12.6L18.3 10.9"
            stroke={stroke}
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M16 16V4.5M16 9.5L12.6 6.8M16 9.5L19.4 6.8M16 12.6L13.7 10.9M16 12.6L18.3 10.9"
            stroke={fill}
            strokeWidth="1.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      ))}
      <circle cx="16" cy="16" r="2.3" fill={fill} stroke={stroke} strokeWidth="1.2" />
    </svg>
  );
}

function FourPointSparkleSvg({ size, stroke, fill }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 2L14.5 9.5L22 12L14.5 14.5L12 22L9.5 14.5L2 12L9.5 9.5L12 2Z"
        fill={fill}
        stroke={stroke}
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="12" r="1.6" fill={stroke} />
    </svg>
  );
}

export default function SnowfallLayer() {
  const location = useLocation();
  const [reducedMotion, setReducedMotion] = useState(() =>
    typeof window !== "undefined" &&
    Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches)
  );
  const [tabHidden, setTabHidden] = useState(
    () => typeof document !== "undefined" && document.visibilityState === "hidden"
  );

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return undefined;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = (evt) => setReducedMotion(evt.matches);
    setReducedMotion(mq.matches);
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);

  useEffect(() => {
    if (typeof document === "undefined") return undefined;
    const onVis = () => setTabHidden(document.visibilityState === "hidden");
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  if (reducedMotion) return null;

  const isMapRoute = location.pathname === "/map";
  const isLoginRoute = location.pathname === "/login";

  return (
    <div
      className={`rb-global-snow ${isMapRoute ? "rb-global-snow--subtle" : ""} ${
        isLoginRoute ? "rb-global-snow--login" : ""
      } ${
        tabHidden ? "rb-global-snow--paused" : ""
      }`.trim()}
      aria-hidden="true"
    >
      {FLAKES.map((flake) => {
        const palette = SHADES[flake.shade] || SHADES.cobalt;
        return (
          <span
            key={flake.id}
            className={`rb-flake rb-flake--${flake.tier}`}
            style={{
              left: flake.left,
              "--flake-duration": flake.duration,
              "--flake-delay": flake.delay,
              "--flake-drift": flake.drift,
              "--flake-spin": flake.spin,
            }}
          >
            {flake.kind === "sparkle" ? (
              <FourPointSparkleSvg size={flake.size} stroke={palette.stroke} fill={palette.fill} />
            ) : (
              <FrostSnowflakeSvg size={flake.size} stroke={palette.stroke} fill={palette.fill} />
            )}
          </span>
        );
      })}
    </div>
  );
}
