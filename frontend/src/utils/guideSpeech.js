import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";

const STEP_PAUSE_MS = 320;

const AVOIDED_VOICE_TERMS = ["espeak", "festival", "mbrola", "pico", "rhvoice"];

const PREFERRED_VOICE_RULES = [
  { term: "online (natural)", score: 120 },
  { term: "natural", score: 100 },
  { term: "neural", score: 95 },
  { term: "google", score: 85 },
  { term: "aria", score: 80 },
  { term: "jenny", score: 80 },
  { term: "neerja", score: 82 },
  { term: "prabhat", score: 78 },
  { term: "samantha", score: 75 },
  { term: "karen", score: 72 },
  { term: "rishi", score: 72 },
  { term: "veena", score: 72 },
  { term: "ava", score: 70 },
  { term: "microsoft", score: 45 },
];

/**
 * Checks whether the browser supports the Web Speech Synthesis API.
 * @returns {boolean}
 */
export function isSpeechSupported() {
  return (
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    typeof window.SpeechSynthesisUtterance === "function"
  );
}

/**
 * Immediately cancels any active or queued browser speech.
 */
export function cancelGuideSpeech() {
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
}

/**
 * Ranks available SpeechSynthesisVoice instances so warm human/neural English voices
 * are chosen ahead of robotic defaults.
 * @param {SpeechSynthesisVoice[]} voices
 * @returns {SpeechSynthesisVoice|null}
 */
export function selectBestHumanVoice(voices) {
  if (!Array.isArray(voices) || voices.length === 0) return null;

  let bestVoice = null;
  let bestScore = -Infinity;

  for (const voice of voices) {
    const name = String(voice?.name || "").toLowerCase();
    const lang = String(voice?.lang || "").toLowerCase();

    if (!lang.startsWith("en")) continue;

    let score = 0;
    if (AVOIDED_VOICE_TERMS.some((bad) => name.includes(bad))) {
      score -= 150;
    }
    for (const rule of PREFERRED_VOICE_RULES) {
      if (name.includes(rule.term)) {
        score += rule.score;
      }
    }

    if (lang === "en-in") score += 26;
    else if (lang === "en-us") score += 22;
    else if (lang === "en-gb") score += 18;
    else score += 6;

    if (voice.localService === false) {
      score += 12;
    }
    if (voice.default) {
      score += 4;
    }

    if (score > bestScore) {
      bestScore = score;
      bestVoice = voice;
    }
  }

  return bestVoice;
}

const DIGIT_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];

/**
 * Expands shelter IDs such as "SH-01" into natural spoken phrases ("shelter one").
 * @param {string} shelterId
 * @returns {string}
 */
export function speakableShelterId(shelterId) {
  const match = String(shelterId || "").match(/^SH-?0*(\d+)$/i);
  if (!match) return String(shelterId || "this shelter");
  const num = Number.parseInt(match[1], 10);
  if (num >= 0 && num <= 9) {
    return `shelter ${DIGIT_WORDS[num]}`;
  }
  return `shelter ${num}`;
}

/**
 * Normalizes technical tokens and shorthand into warm, natural spoken English.
 * @param {string} text
 * @returns {string}
 */
export function normalizeForSpeech(text) {
  return String(text || "")
    .replace(/\bSH-?0*(\d+)\b/gi, (_, n) => speakableShelterId(`SH-${n}`))
    .replace(/>\s*2h\b/gi, "more than two hours")
    .replace(/<\s*2h\b/gi, "less than two hours")
    .replace(/\b2-?hr\b/gi, "two-hour")
    .replace(/\b15s\b/gi, "fifteen seconds")
    .replace(/\b15m\b/gi, "fifteen minutes")
    .replace(/\b4s\b/gi, "four seconds")
    .replace(/\bPOST\s*\/holds\b/gi, "hold requests")
    .replace(/\bPOST\s*\/checkin\b/gi, "warden check-in")
    .replace(/\bGET\s*\/holds\b/gi, "active holds lookup")
    .replace(/\bGET\s*\/beds\b/gi, "bed grid lookup")
    .replace(/\bTransactWriteItems\b/gi, "atomic database transaction")
    .replace(/\bRBAC\b/g, "role-based access")
    .replace(/\bJWTs?\b/g, "secure session tokens")
    .replace(/\b200\s*OK\b/gi, "two hundred success")
    .replace(/\b409\b/g, "four-oh-nine conflict")
    .replace(/\b403\b/g, "four-oh-three forbidden")
    .replace(/\bDelhi-NCR\b/g, "Delhi N C R")
    .replace(/\s*->\s*/g, ", then ");
}

/**
 * React hook providing opt-in, voice-ranked, natural-cadence speech playback across steps.
 * Never autoplays on mount and always cancels cleanly on unmount, stop, or route change.
 * @param {Array<string|{ caption: string, spokenText?: string }>} steps
 */
export function useGuideSpeech(steps = []) {
  const location = useLocation();
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [activeStepIdx, setActiveStepIdx] = useState(null);
  const speechSupported = isSpeechSupported();

  const bestVoiceRef = useRef(null);
  const sessionRef = useRef(0);
  const pauseTimerRef = useRef(null);

  const normalizedSteps = steps.map((item) =>
    typeof item === "string"
      ? { caption: item, spokenText: normalizeForSpeech(item) }
      : {
          caption: item.caption,
          spokenText: item.spokenText || normalizeForSpeech(item.caption),
        }
  );

  const stepsKey = `${location.pathname}::${normalizedSteps
    .map((s) => `${s.caption}__${s.spokenText}`)
    .join("||")}`;

  const clearPauseTimer = useCallback(() => {
    if (pauseTimerRef.current) {
      window.clearTimeout(pauseTimerRef.current);
      pauseTimerRef.current = null;
    }
  }, []);

  const stop = useCallback(() => {
    sessionRef.current += 1;
    clearPauseTimer();
    cancelGuideSpeech();
    setIsSpeaking(false);
    setActiveStepIdx(null);
  }, [clearPauseTimer]);

  useEffect(() => {
    if (!speechSupported) return undefined;
    const synth = window.speechSynthesis;
    const refreshVoices = () => {
      bestVoiceRef.current = selectBestHumanVoice(synth.getVoices());
    };
    refreshVoices();
    if (typeof synth.addEventListener === "function") {
      synth.addEventListener("voiceschanged", refreshVoices);
      return () => synth.removeEventListener("voiceschanged", refreshVoices);
    }
    const prevHandler = synth.onvoiceschanged;
    synth.onvoiceschanged = refreshVoices;
    return () => {
      if (synth.onvoiceschanged === refreshVoices) {
        synth.onvoiceschanged = prevHandler || null;
      }
    };
  }, [speechSupported]);

  useEffect(() => {
    stop();
  }, [stepsKey, stop]);

  useEffect(() => {
    return () => {
      sessionRef.current += 1;
      if (pauseTimerRef.current) {
        window.clearTimeout(pauseTimerRef.current);
        pauseTimerRef.current = null;
      }
      cancelGuideSpeech();
    };
  }, []);

  const toggle = useCallback(
    (startIndex = 0) => {
      if (!speechSupported || normalizedSteps.length === 0) return;
      if (isSpeaking) {
        stop();
        return;
      }

      const sessionId = sessionRef.current + 1;
      sessionRef.current = sessionId;
      clearPauseTimer();
      cancelGuideSpeech();

      if (!bestVoiceRef.current) {
        bestVoiceRef.current = selectBestHumanVoice(window.speechSynthesis.getVoices());
      }

      setIsSpeaking(true);

      const speakStep = (idx) => {
        if (sessionRef.current !== sessionId || idx >= normalizedSteps.length) {
          if (sessionRef.current === sessionId) {
            setIsSpeaking(false);
            setActiveStepIdx(null);
          }
          return;
        }

        const step = normalizedSteps[idx];
        const utterance = new window.SpeechSynthesisUtterance(step.spokenText);
        if (bestVoiceRef.current) {
          utterance.voice = bestVoiceRef.current;
          utterance.lang = bestVoiceRef.current.lang || "en-US";
        } else {
          utterance.lang = "en-US";
        }
        utterance.rate = 0.96;
        utterance.pitch = 1.0;
        utterance.volume = 1.0;

        utterance.onstart = () => {
          if (sessionRef.current === sessionId) {
            setActiveStepIdx(idx);
          }
        };
        utterance.onend = () => {
          if (sessionRef.current !== sessionId) return;
          if (idx + 1 >= normalizedSteps.length) {
            setIsSpeaking(false);
            setActiveStepIdx(null);
            return;
          }
          clearPauseTimer();
          pauseTimerRef.current = window.setTimeout(() => {
            pauseTimerRef.current = null;
            speakStep(idx + 1);
          }, STEP_PAUSE_MS);
        };
        utterance.onerror = () => {
          if (sessionRef.current === sessionId) {
            clearPauseTimer();
            setIsSpeaking(false);
            setActiveStepIdx(null);
          }
        };

        setActiveStepIdx(idx);
        window.speechSynthesis.speak(utterance);
      };

      const safeStart = Math.max(0, Math.min(startIndex, normalizedSteps.length - 1));
      speakStep(safeStart);
    },
    [clearPauseTimer, isSpeaking, normalizedSteps, speechSupported, stop]
  );

  return {
    speechSupported,
    isSpeaking,
    activeStepIdx,
    toggle,
    stop,
  };
}
