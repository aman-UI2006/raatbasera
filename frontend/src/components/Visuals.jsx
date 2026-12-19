import React from "react";

export function WinterRescueEmblem({ size = 36 }) {
  return (
    <span
      aria-hidden="true"
      style={{
        width: `${size}px`,
        height: `${size}px`,
        borderRadius: "50%",
        overflow: "hidden",
        border: "2px solid var(--offset-shadow)",
        background: "#ffffff",
        boxShadow: "2px 2px 0 var(--offset-shadow)",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      }}
    >
      <img
        src="/visuals/rb-logo.png"
        alt=""
        width={size}
        height={size}
        style={{
          width: "100%",
          height: "100%",
          objectFit: "cover",
          transform: "scale(1.22)",
          display: "block",
        }}
      />
    </span>
  );
}

export function UnlinkedMapIllustration() {
  return (
    <svg
      width="100%"
      height="110"
      viewBox="0 0 360 110"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label="Unlinked prototype map diagram showing real device coordinates without municipal feeds"
    >
      <rect x="1" y="1" width="358" height="108" rx="8" fill="#f8fafc" stroke="#cbd5e1" />
      <path d="M24 28H336M24 56H336M24 84H336" stroke="#e2e8f0" strokeWidth="1" strokeDasharray="4 4" />
      <path d="M90 14V96M180 14V96M270 14V96" stroke="#e2e8f0" strokeWidth="1" strokeDasharray="4 4" />
      <circle cx="110" cy="55" r="26" fill="#eff6ff" stroke="#93c5fd" strokeDasharray="4 3" />
      <circle cx="110" cy="55" r="8" fill="#1d4ed8" stroke="#ffffff" strokeWidth="2" />
      <rect x="172" y="27" width="164" height="56" rx="6" fill="#ffffff" stroke="#e2e8f0" />
      <text x="184" y="47" fontFamily="Inter,system-ui,sans-serif" fontSize="11" fontWeight="700" fill="#0f172a">
        Real GPS / Manual Pin Ready
      </text>
      <text x="184" y="64" fontFamily="ui-monospace,monospace" fontSize="10" fill="#64748b">
        Municipal feed: UNLINKED
      </text>
      <circle cx="188" cy="75" r="3" fill="#d97706" />
      <text x="196" y="78" fontFamily="Inter,system-ui,sans-serif" fontSize="10" fill="#92400e">
        Switch to Simulation for fixtures
      </text>
    </svg>
  );
}

export function VanMiniIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M3 7.5A1.5 1.5 0 0 1 4.5 6H14.5L19.5 10.5V16.5A1 1 0 0 1 18.5 17.5H17.5M3 7.5V16.5A1 1 0 0 0 4 17.5H5.5M3 7.5H13.5V12.5H20"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="7.5" cy="17.5" r="2" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="15.5" cy="17.5" r="2" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  );
}

export function WardenLanternIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M9 5H15M10 5V3.5A1.5 1.5 0 0 1 11.5 2H12.5A1.5 1.5 0 0 1 14 3.5V5M7.5 8.5H16.5L17.5 17.5H6.5L7.5 8.5ZM5.5 20.5H18.5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="13" r="1.8" fill="currentColor" />
    </svg>
  );
}

export function CurvedArrowIcon() {
  return (
    <svg width="26" height="22" viewBox="0 0 26 22" fill="none" aria-hidden="true">
      <path
        d="M4 3C13 3 20 8 20 18M20 18L15.5 14M20 18L24 13.5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
