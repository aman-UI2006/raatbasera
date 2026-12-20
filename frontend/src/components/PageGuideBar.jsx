import React, { useState } from "react";
import { useGuideSpeech } from "../utils/guideSpeech.js";
import Button from "./ui/Button.jsx";

/**
 * Shared dialect toggle + Listen-to-Guide control with animated pointer arrow.
 * @param {{
 *   isSpeaking: boolean,
 *   speechSupported: boolean,
 *   dialect?: "en-IN"|"hi-IN-hinglish",
 *   onDialectChange?: (d: "en-IN"|"hi-IN-hinglish") => void,
 *   onToggle: () => void,
 *   ariaLabel?: string
 * }} props
 */
export function ListenGuideButton({
  isSpeaking,
  speechSupported,
  dialect = "hi-IN-hinglish",
  onDialectChange,
  onToggle,
  ariaLabel = "Listen to audio guide",
}) {
  return (
    <span className="rb-guide-listen-wrap">
      {typeof onDialectChange === "function" && (
        <span className="rb-dialect-toggle" role="group" aria-label="Guide voice accent">
          <button
            type="button"
            className={`rb-dialect-btn ${dialect === "hi-IN-hinglish" ? "active" : ""}`.trim()}
            aria-pressed={dialect === "hi-IN-hinglish"}
            onClick={() => onDialectChange("hi-IN-hinglish")}
          >
            Hinglish
          </button>
          <button
            type="button"
            className={`rb-dialect-btn ${dialect === "en-IN" ? "active" : ""}`.trim()}
            aria-pressed={dialect === "en-IN"}
            onClick={() => onDialectChange("en-IN")}
          >
            EN-IN
          </button>
        </span>
      )}
      {!isSpeaking && speechSupported && (
        <svg
          className="rb-guide-pointer-arrow"
          width="18"
          height="14"
          viewBox="0 0 18 14"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M1.5 7H15.5M15.5 7L10.5 2M15.5 7L10.5 12"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}
      <Button
        size="sm"
        disabled={!speechSupported}
        aria-label={isSpeaking ? "Stop audio guide" : ariaLabel}
        className={`rb-guide-listen-btn ${isSpeaking ? "rb-guide-listen-btn--active" : ""}`.trim()}
        title={
          speechSupported
            ? "Play or stop the spoken walkthrough"
            : "Browser speech synthesis is unavailable"
        }
        onClick={onToggle}
      >
        {isSpeaking ? "Stop Guide" : "Listen to Guide"}
      </Button>
    </span>
  );
}

/**
 * Compact, dismissible route-guide strip with visible captions and EN-IN / Hinglish opt-in voice.
 * @param {{
 *   title: string,
 *   routeSlug?: string,
 *   guideSteps: Array<string|{caption:string, spokenText?:string, hinglishText?:string}>,
 *   action?: React.ReactNode
 * }} props
 */
export default function PageGuideBar({ title, routeSlug = "", guideSteps = [], action = null }) {
  const [dismissed, setDismissed] = useState(false);
  const [manualIdx, setManualIdx] = useState(0);
  const { dialect, setDialect, speechSupported, isSpeaking, activeStepIdx, toggle, stop } =
    useGuideSpeech(guideSteps, { routeSlug });

  if (dismissed || guideSteps.length === 0) {
    return null;
  }

  const displayIdx =
    activeStepIdx !== null
      ? Math.min(activeStepIdx, guideSteps.length - 1)
      : Math.min(manualIdx, guideSteps.length - 1);
  const currentStep = guideSteps[displayIdx];
  const currentCaption = typeof currentStep === "string" ? currentStep : currentStep?.caption || "";

  return (
    <section className="rb-page-guide-bar" aria-label={title}>
      <div className="rb-page-guide-main">
        <div className="rb-page-guide-meta">
          <strong className="rb-page-guide-title">{title}</strong>
          <span className="rb-page-guide-step rb-mono rb-tabular">
            Step {displayIdx + 1}/{guideSteps.length}
          </span>
          {action}
        </div>
        <div className="rb-page-guide-caption" aria-live="polite">
          {currentCaption}
        </div>
      </div>

      <div className="rb-page-guide-actions">
        {guideSteps.length > 1 && (
          <Button
            size="sm"
            aria-label="Next guide caption"
            onClick={() => {
              stop();
              setManualIdx((prev) => (prev + 1) % guideSteps.length);
            }}
          >
            Next Tip
          </Button>
        )}
        <ListenGuideButton
          isSpeaking={isSpeaking}
          speechSupported={speechSupported}
          dialect={dialect}
          onDialectChange={setDialect}
          onToggle={() => toggle(0)}
          ariaLabel={`Listen to ${title}`}
        />
        <Button
          size="sm"
          aria-label={`Dismiss ${title}`}
          onClick={() => {
            stop();
            setDismissed(true);
          }}
        >
          Dismiss
        </Button>
      </div>
    </section>
  );
}
