import React, { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";

// Deterministic distribution across 3 depth tiers (opacity 0.18 - 0.34)
const FLAKES = [
  { id: 1, left: "5%", size: 14, tier: "far", duration: "24s", delay: "-4s", drift: "18px", spin: "160deg" },
  { id: 2, left: "12%", size: 22, tier: "near", duration: "14s", delay: "-9s", drift: "-22px", spin: "-140deg" },
  { id: 3, left: "19%", size: 18, tier: "mid", duration: "18s", delay: "-2s", drift: "24px", spin: "180deg" },
  { id: 4, left: "26%", size: 13, tier: "far", duration: "25s", delay: "-14s", drift: "-14px", spin: "120deg" },
  { id: 5, left: "33%", size: 20, tier: "mid", duration: "17s", delay: "-7s", drift: "20px", spin: "-170deg" },
  { id: 6, left: "41%", size: 24, tier: "near", duration: "15s", delay: "-12s", drift: "-26px", spin: "150deg" },
  { id: 7, left: "48%", size: 15, tier: "far", duration: "23s", delay: "-19s", drift: "16px", spin: "-130deg" },
  { id: 8, left: "55%", size: 19, tier: "mid", duration: "19s", delay: "-5s", drift: "-18px", spin: "165deg" },
  { id: 9, left: "62%", size: 23, tier: "near", duration: "13.5s", delay: "-3s", drift: "22px", spin: "-155deg" },
  { id: 10, left: "69%", size: 14, tier: "far", duration: "26s", delay: "-11s", drift: "-15px", spin: "140deg" },
  { id: 11, left: "76%", size: 18, tier: "mid", duration: "16.5s", delay: "-15s", drift: "24px", spin: "-180deg" },
  { id: 12, left: "83%", size: 24, tier: "near", duration: "14.5s", delay: "-6s", drift: "-20px", spin: "145deg" },
  { id: 13, left: "90%", size: 15, tier: "far", duration: "22s", delay: "-17s", drift: "14px", spin: "-125deg" },
  { id: 14, left: "95%", size: 19, tier: "mid", duration: "18.5s", delay: "-8s", drift: "-22px", spin: "175deg" },
  { id: 15, left: "8%", size: 17, tier: "mid", duration: "20s", delay: "-16s", drift: "18px", spin: "135deg" },
  { id: 16, left: "73%", size: 13, tier: "far", duration: "24.5s", delay: "-21s", drift: "-16px", spin: "-145deg" },
];

const ARM_ANGLES = [0, 60, 120, 180, 240, 300];

function FrostSnowflakeSvg({ size }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      {ARM_ANGLES.map((angle) => (
        <g key={angle} transform={`rotate(${angle} 16 16)`}>
          <path
            d="M16 16V4.5M16 9.5L12.6 6.8M16 9.5L19.4 6.8M16 12.6L13.7 10.9M16 12.6L18.3 10.9"
            stroke="#3b67a6"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M16 16V4.5M16 9.5L12.6 6.8M16 9.5L19.4 6.8M16 12.6L13.7 10.9M16 12.6L18.3 10.9"
            stroke="#bfdbfe"
            strokeWidth="1.05"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      ))}
      <circle cx="16" cy="16" r="2.2" fill="#dbeafe" stroke="#3b67a6" strokeWidth="1.1" />
    </svg>
  );
}

export default function SnowfallLayer() {
  const location = useLocation();
  const [reducedMotion, setReducedMotion] = useState(() =>
    typeof window !== "undefined" &&
    Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches)
  );

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return undefined;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = (evt) => setReducedMotion(evt.matches);
    setReducedMotion(mq.matches);
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);

  if (reducedMotion) return null;

  const isMapRoute = location.pathname === "/map";

  return (
    <div
      className={`rb-global-snow ${isMapRoute ? "rb-global-snow--subtle" : ""}`.trim()}
      aria-hidden="true"
    >
      {FLAKES.map((flake) => (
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
          <FrostSnowflakeSvg size={flake.size} />
        </span>
      ))}
    </div>
  );
}
