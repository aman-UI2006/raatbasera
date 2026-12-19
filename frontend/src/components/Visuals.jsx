import React from "react";

export function WinterRescueEmblem({ size = 28 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <rect x="1.5" y="1.5" width="33" height="33" rx="7" fill="#0f172a" stroke="#334155" strokeWidth="1.5" />
      <path d="M7 18L18 9L29 18" stroke="#f8fafc" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M11 16.5V26.5H25V16.5" stroke="#cbd5e1" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="18" cy="20.5" r="2.6" fill="#10b981" />
      <path d="M18 5.5V7.5M12.5 7.5L13.8 9M23.5 7.5L22.2 9" stroke="#fbbf24" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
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
