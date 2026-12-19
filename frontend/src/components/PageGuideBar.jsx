import React, { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import Button from "./ui/Button.jsx";

/**
 * Compact, dismissible route-guide strip with opt-in, feature-guarded Web Speech synthesis.
 * Never autoplays on mount and always cancels active speech on unmount, dismiss, or route change.
 * @param {{ title: string, guideSteps: string[], action?: React.ReactNode }} props
 */
export default function PageGuideBar({ title, guideSteps = [], action = null }) {
  const location = useLocation();
  const [dismissed, setDismissed] = useState(false);
  const [stepIdx, setStepIdx] = useState(0);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const speechSessionRef = useRef(0);

  const speechSupported =
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    typeof window.SpeechSynthesisUtterance === "function";

  const stopSpeech = useCallback(() => {
    speechSessionRef.current += 1;
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
  }, []);

  const stepsKey = `${location.pathname}::${guideSteps.join("||")}`;

  useEffect(() => {
    stopSpeech();
    setStepIdx(0);
  }, [stepsKey, stopSpeech]);

  useEffect(() => {
    return () => {
      speechSessionRef.current += 1;
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const handleToggleSpeech = useCallback(() => {
    if (!speechSupported || guideSteps.length === 0) return;
    if (isSpeaking) {
      stopSpeech();
      return;
    }

    const sessionId = speechSessionRef.current + 1;
    speechSessionRef.current = sessionId;
    window.speechSynthesis.cancel();
    setIsSpeaking(true);

    const speakFrom = (idx) => {
      if (speechSessionRef.current !== sessionId || idx >= guideSteps.length) {
        if (speechSessionRef.current === sessionId) {
          setIsSpeaking(false);
        }
        return;
      }

      const utterance = new window.SpeechSynthesisUtterance(guideSteps[idx]);
      utterance.rate = 1;
      utterance.onstart = () => {
        if (speechSessionRef.current === sessionId) {
          setStepIdx(idx);
        }
      };
      utterance.onend = () => speakFrom(idx + 1);
      utterance.onerror = () => {
        if (speechSessionRef.current === sessionId) {
          setIsSpeaking(false);
        }
      };
      setStepIdx(idx);
      window.speechSynthesis.speak(utterance);
    };

    speakFrom(0);
  }, [guideSteps, isSpeaking, speechSupported, stopSpeech]);

  if (dismissed || guideSteps.length === 0) {
    return null;
  }

  const safeIdx = Math.min(stepIdx, guideSteps.length - 1);

  return (
    <section className="rb-page-guide-bar" aria-label={title}>
      <div className="rb-page-guide-main">
        <div className="rb-page-guide-meta">
          <strong className="rb-page-guide-title">{title}</strong>
          <span className="rb-page-guide-step rb-mono rb-tabular">
            Step {safeIdx + 1}/{guideSteps.length}
          </span>
          {action}
        </div>
        <div className="rb-page-guide-caption" aria-live="polite">
          {guideSteps[safeIdx]}
        </div>
      </div>

      <div className="rb-page-guide-actions">
        {guideSteps.length > 1 && (
          <Button
            size="sm"
            aria-label="Next guide caption"
            onClick={() => {
              stopSpeech();
              setStepIdx((prev) => (prev + 1) % guideSteps.length);
            }}
          >
            Next Tip
          </Button>
        )}
        <Button
          size="sm"
          disabled={!speechSupported}
          title={
            speechSupported
              ? "Listen to or stop the route audio guide"
              : "Browser speech synthesis unavailable"
          }
          onClick={handleToggleSpeech}
        >
          {isSpeaking ? "Stop" : "Listen"}
        </Button>
        <Button
          size="sm"
          aria-label={`Dismiss ${title}`}
          onClick={() => {
            stopSpeech();
            setDismissed(true);
          }}
        >
          Dismiss
        </Button>
      </div>
    </section>
  );
}
