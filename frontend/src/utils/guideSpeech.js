import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";

const STEP_PAUSE_MS = 300;
const SENTENCE_PAUSE_MS = 190;
const DIALECT_STORAGE_KEY = "raatbasera_guide_dialect_v2";
const ENABLE_HINGLISH_MP3 = import.meta.env.VITE_ENABLE_HINGLISH_AUDIO === "true";

const AVOIDED_VOICE_TERMS = [
  "espeak",
  "festival",
  "mbrola",
  "pico",
  "rhvoice",
  "kalpana",
  "hemant",
  "hazel",
  "george",
  "susan",
  "david",
  "zira",
  "mark",
];

const EN_IN_VOICE_RULES = [
  { term: "microsoft neerja online (natural)", score: 285 },
  { term: "microsoft prabhat online (natural)", score: 270 },
  { term: "google english india", score: 265 },
  { term: "microsoft sonia online (natural)", score: 245 },
  { term: "google uk english female", score: 240 },
  { term: "microsoft ryan online (natural)", score: 230 },
  { term: "microsoft libby online (natural)", score: 225 },
  { term: "veena", score: 225 },
  { term: "rishi", score: 220 },
  { term: "neerja", score: 220 },
  { term: "google uk english male", score: 215 },
  { term: "prabhat", score: 210 },
  { term: "lekha", score: 195 },
  { term: "serena", score: 185 },
  { term: "daniel", score: 180 },
  { term: "microsoft aria online (natural)", score: 165 },
  { term: "microsoft jenny online (natural)", score: 160 },
  { term: "google us english", score: 155 },
  { term: "online (natural)", score: 125 },
  { term: "natural", score: 105 },
  { term: "neural", score: 95 },
  { term: "google", score: 90 },
  { term: "samantha", score: 85 },
  { term: "karen", score: 74 },
  { term: "ava", score: 72 },
  { term: "heera", score: 35 },
  { term: "ravi", score: 35 },
  { term: "microsoft", score: 20 },
];

const HINGLISH_VOICE_RULES = [
  { term: "google हिन्दी", score: 220 },
  { term: "microsoft swara online (natural)", score: 215 },
  { term: "microsoft neerja online (natural)", score: 205 },
  { term: "microsoft madhur online (natural)", score: 195 },
  { term: "swara", score: 160 },
  { term: "neerja", score: 155 },
  { term: "lekha", score: 145 },
  { term: "madhur", score: 140 },
  { term: "rishi", score: 135 },
  { term: "veena", score: 135 },
  { term: "prabhat", score: 130 },
  { term: "google", score: 115 },
  { term: "online (natural)", score: 110 },
  { term: "natural", score: 95 },
  { term: "neural", score: 90 },
  { term: "microsoft", score: 25 },
];

function loadStoredDialect() {
  try {
    const saved = localStorage.getItem(DIALECT_STORAGE_KEY);
    return saved === "en-IN" ? "en-IN" : "hi-IN-hinglish";
  } catch {
    return "hi-IN-hinglish";
  }
}

/**
 * Checks whether either HTML5 Audio or Web Speech Synthesis is available.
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
 * Immediately cancels any active or queued browser speech synthesis.
 */
export function cancelGuideSpeech() {
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
}

/**
 * Ranks available SpeechSynthesisVoice instances for Indian English ("en-IN")
 * or Hinglish ("hi-IN-hinglish"), preferring natural/neural Indian voices first.
 * @param {SpeechSynthesisVoice[]} voices
 * @param {"en-IN"|"hi-IN-hinglish"} [dialect]
 * @returns {SpeechSynthesisVoice|null}
 */
export function selectBestHumanVoice(voices, dialect = "hi-IN-hinglish") {
  if (!Array.isArray(voices) || voices.length === 0) return null;

  const isHinglish = dialect === "hi-IN-hinglish";
  const rules = isHinglish ? HINGLISH_VOICE_RULES : EN_IN_VOICE_RULES;

  let bestVoice = null;
  let bestScore = -Infinity;

  for (const voice of voices) {
    const name = String(voice?.name || "").toLowerCase();
    const lang = String(voice?.lang || "").toLowerCase();

    const isEnglish = lang.startsWith("en");
    const isHindi = lang.startsWith("hi");
    if (!isEnglish && !(isHinglish && isHindi)) continue;

    const isNaturalOrCloud =
      voice.localService === false ||
      name.includes("natural") ||
      name.includes("online") ||
      name.includes("neural") ||
      name.includes("google") ||
      name.includes("enhanced") ||
      name.includes("premium") ||
      name.includes("neerja") ||
      name.includes("prabhat") ||
      name.includes("swara") ||
      name.includes("rishi") ||
      name.includes("veena") ||
      name.includes("samantha");

    let score = 0;
    if (AVOIDED_VOICE_TERMS.some((bad) => name.includes(bad))) {
      score -= 200;
    }
    for (const rule of rules) {
      if (name.includes(rule.term)) {
        score += rule.score;
      }
    }

    if (isHinglish) {
      if (isNaturalOrCloud) {
        if (lang === "hi-in") score += 920;
        else if (lang === "en-in" || name.includes("india")) score += 860;
        else if (lang === "en-gb" || lang === "en-us") score += 500;
        else score += 200;
      } else {
        if (lang === "hi-in") score += 260;
        else if (lang === "en-in") score += 220;
        else score += 40;
      }
    } else {
      // Prefer natural/neural Indian English (en-IN) & refined British English (en-GB) over legacy offline OS voices
      const isIndianEnglish = lang === "en-in" || name.includes("india");
      if (isNaturalOrCloud) {
        if (isIndianEnglish) score += 920;
        else if (lang === "en-gb") score += 860;
        else if (lang === "en-au" || lang === "en-ie") score += 720;
        else if (lang === "en-us") score += 660;
        else score += 520;
      } else {
        if (isIndianEnglish) score += 280;
        else if (lang === "en-gb") score += 200;
        else if (lang === "en-us") score += 130;
        else score += 60;
      }
    }

    if (voice.localService === false) score += 25;
    if (voice.default) score += 4;

    if (score > bestScore) {
      bestScore = score;
      bestVoice = voice;
    }
  }

  return bestVoice;
}

const EN_DIGITS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const HI_DIGITS = ["shunya", "ek", "do", "teen", "chaar", "paanch", "chhah", "saat", "aath", "nau"];

/**
 * Expands shelter IDs such as "SH-01" into natural spoken phrases ("shelter one" / "shelter ek").
 * @param {string} shelterId
 * @param {"en-IN"|"hi-IN-hinglish"} [dialect]
 * @returns {string}
 */
export function speakableShelterId(shelterId, dialect = "en-IN") {
  const match = String(shelterId || "").match(/^SH-?0*(\d+)$/i);
  if (!match) return String(shelterId || "this shelter");
  const num = Number.parseInt(match[1], 10);
  const words = dialect === "hi-IN-hinglish" ? HI_DIGITS : EN_DIGITS;
  if (num >= 0 && num <= 9) {
    return `shelter ${words[num]}`;
  }
  return `shelter ${num}`;
}

/**
 * Normalizes technical shorthand into natural spoken phrases for en-IN or Hinglish.
 * @param {string} text
 * @param {"en-IN"|"hi-IN-hinglish"} [dialect]
 * @returns {string}
 */
export function normalizeForSpeech(text, dialect = "hi-IN-hinglish") {
  const isHinglish = dialect === "hi-IN-hinglish";
  let normalized = String(text || "")
    .replace(/\bRaatBasera\b/gi, "Raat Basera")
    .replace(/\bDynamoDB\b/gi, "Dynamo DB")
    .replace(/\bSH-?0*(\d+)\b/gi, (_, n) => speakableShelterId(`SH-${n}`, dialect))
    .replace(/>\s*2h\b/gi, isHinglish ? "do ghante se zyada" : "more than two hours")
    .replace(/<\s*2h\b/gi, isHinglish ? "do ghante ke andar" : "within two hours")
    .replace(/\b2-?hr\b/gi, isHinglish ? "do ghante ka" : "two-hour")
    .replace(/\btwelve-bed\b/gi, "twelve bed")
    .replace(/\bfour-digit\b/gi, isHinglish ? "chaar digit" : "four digit")
    .replace(/\brole-based\b/gi, "role based")
    .replace(/\bround-trip\b/gi, "round trip")
    .replace(/\bSame-Millisecond\b/gi, "Same Millisecond")
    .replace(/\bOwn-Session\b/gi, "Own Session")
    .replace(/\b15s\b/gi, isHinglish ? "pandrah second" : "fifteen seconds")
    .replace(/\b15m\b/gi, isHinglish ? "pandrah minute" : "fifteen minutes")
    .replace(/\b4s\b/gi, isHinglish ? "chaar second" : "four seconds")
    .replace(/\bPOST\s*\/holds\b/gi, isHinglish ? "hold request" : "hold requests")
    .replace(/\bPOST\s*\/checkin\b/gi, "warden check in")
    .replace(/\bGET\s*\/holds\b/gi, "active holds lookup")
    .replace(/\bGET\s*\/beds\b/gi, "bed grid lookup")
    .replace(/\bTransactWriteItems\b/gi, isHinglish ? "atomic database lock" : "atomic database transaction")
    .replace(/\bRBAC\b/g, isHinglish ? "role based access" : "role-based access control")
    .replace(/\bJWTs?\b/g, isHinglish ? "secure session token" : "authenticated session token")
    .replace(/\b200\s*OK\b/gi, isHinglish ? "two hundred OK" : "two hundred success")
    .replace(/\bfour-oh-nine\b/gi, "four oh nine")
    .replace(/\bfour-oh-three\b/gi, "four oh three")
    .replace(/\b409\b/g, isHinglish ? "char sau nau conflict" : "four oh nine")
    .replace(/\b403\b/g, "four oh three forbidden")
    .replace(/\bchar-sau-nau\b/gi, "char sau nau")
    .replace(/\bDelhi\s+N\s+C\s+R\b/g, "Delhi NCR")
    .replace(/\bDelhi-NCR\b/g, "Delhi NCR")
    .replace(/\s*->\s*/g, isHinglish ? ", phir " : ", then ");

  normalized = normalized
    .replace(/\s*[—–]\s*/g, ", ")
    .replace(/\s+-\s+/g, ", ")
    .replace(/\s*\/\s*/g, ", ")
    .replace(/[[\]<>]/g, "")
    .replace(/,\s*,+/g, ",")
    .replace(/\s{2,}/g, " ")
    .trim();

  return normalized;
}

function splitIntoSpokenSentences(text, preserveShortFlow = true) {
  const cleaned = String(text || "").trim();
  if (!cleaned) return [];
  if (preserveShortFlow && cleaned.length <= 170) {
    return [cleaned];
  }
  const parts = cleaned
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts : [cleaned];
}

function disposeAudio(audioEl) {
  if (!audioEl) return;
  audioEl.onended = null;
  audioEl.onerror = null;
  try {
    audioEl.pause();
    audioEl.removeAttribute("src");
    audioEl.load();
  } catch {
    // Ignore teardown errors
  }
}

/**
 * React hook providing EN-IN & Hinglish opt-in guide playback.
 * When "hi-IN-hinglish" is active and routeSlug is given, tries `/audio/hinglish/<route>-step-<n>.mp3`
 * first and falls back smoothly to ranked Indian speechSynthesis on 404/error.
 * @param {Array<string|{ caption: string, spokenText?: string, hinglishText?: string }>} steps
 * @param {{ routeSlug?: string }} [options]
 */
export function useGuideSpeech(steps = [], { routeSlug = "" } = {}) {
  const location = useLocation();
  const [dialect, setDialectState] = useState(loadStoredDialect);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [activeStepIdx, setActiveStepIdx] = useState(null);

  const ttsSupported = isSpeechSupported();
  const htmlAudioSupported = typeof Audio === "function";
  const speechSupported = ttsSupported || (dialect === "hi-IN-hinglish" && htmlAudioSupported && Boolean(routeSlug));

  const voicesRef = useRef([]);
  const sessionRef = useRef(0);
  const pauseTimerRef = useRef(null);
  const activeAudioRef = useRef(null);
  const activeUtteranceRef = useRef(null);

  const normalizedSteps = steps.map((item) => {
    if (typeof item === "string") {
      return {
        caption: item,
        spokenEn: normalizeForSpeech(item, "en-IN"),
        spokenHinglish: normalizeForSpeech(item, "hi-IN-hinglish"),
      };
    }
    return {
      caption: item.caption,
      spokenEn: normalizeForSpeech(item.spokenText || item.caption, "en-IN"),
      spokenHinglish: normalizeForSpeech(item.hinglishText || item.spokenText || item.caption, "hi-IN-hinglish"),
    };
  });

  const stepsKey = `${location.pathname}::${dialect}::${normalizedSteps
    .map((s) => `${s.caption}__${s.spokenEn}__${s.spokenHinglish}`)
    .join("||")}`;

  const clearTimersAndAudio = useCallback(() => {
    if (pauseTimerRef.current) {
      window.clearTimeout(pauseTimerRef.current);
      pauseTimerRef.current = null;
    }
    if (activeAudioRef.current) {
      disposeAudio(activeAudioRef.current);
      activeAudioRef.current = null;
    }
    activeUtteranceRef.current = null;
  }, []);

  const stop = useCallback(() => {
    sessionRef.current += 1;
    clearTimersAndAudio();
    cancelGuideSpeech();
    setIsSpeaking(false);
    setActiveStepIdx(null);
  }, [clearTimersAndAudio]);

  const setDialect = useCallback(
    (nextDialect) => {
      if (nextDialect !== "en-IN" && nextDialect !== "hi-IN-hinglish") return;
      stop();
      setDialectState(nextDialect);
      try {
        localStorage.setItem(DIALECT_STORAGE_KEY, nextDialect);
      } catch {
        // Ignore storage errors
      }
    },
    [stop]
  );

  useEffect(() => {
    if (!ttsSupported) return undefined;
    const synth = window.speechSynthesis;
    const refreshVoices = () => {
      voicesRef.current = synth.getVoices() || [];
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
  }, [ttsSupported]);

  useEffect(() => {
    stop();
  }, [stepsKey, stop]);

  useEffect(() => {
    return () => {
      sessionRef.current += 1;
      clearTimersAndAudio();
      cancelGuideSpeech();
    };
  }, [clearTimersAndAudio]);

  const toggle = useCallback(
    (startIndex = 0) => {
      if (!speechSupported || normalizedSteps.length === 0) return;
      if (isSpeaking) {
        stop();
        return;
      }

      const sessionId = sessionRef.current + 1;
      sessionRef.current = sessionId;
      clearTimersAndAudio();
      cancelGuideSpeech();

      const voices = voicesRef.current.length
        ? voicesRef.current
        : ttsSupported
        ? window.speechSynthesis.getVoices() || []
        : [];
      const chosenVoice = selectBestHumanVoice(voices, dialect);

      setIsSpeaking(true);

      const scheduleNextStep = (nextIdx) => {
        if (sessionRef.current !== sessionId) return;
        if (nextIdx >= normalizedSteps.length) {
          setIsSpeaking(false);
          setActiveStepIdx(null);
          return;
        }
        clearTimersAndAudio();
        pauseTimerRef.current = window.setTimeout(() => {
          pauseTimerRef.current = null;
          playStep(nextIdx);
        }, STEP_PAUSE_MS);
      };

      const speakWithTts = (idx) => {
        if (sessionRef.current !== sessionId) return;
        if (!ttsSupported) {
          setIsSpeaking(false);
          setActiveStepIdx(null);
          return;
        }
        const step = normalizedSteps[idx];
        const isHinglish = dialect === "hi-IN-hinglish";
        const line = isHinglish ? step.spokenHinglish : step.spokenEn;
        const sentences = splitIntoSpokenSentences(line);

        const speakSentence = (sentenceIdx) => {
          if (sessionRef.current !== sessionId) return;
          if (sentenceIdx >= sentences.length) {
            scheduleNextStep(idx + 1);
            return;
          }

          const utterance = new window.SpeechSynthesisUtterance(sentences[sentenceIdx]);
          activeUtteranceRef.current = utterance;
          if (chosenVoice) {
            utterance.voice = chosenVoice;
            utterance.lang = chosenVoice.lang || (isHinglish ? "hi-IN" : "en-IN");
          } else {
            utterance.lang = isHinglish ? "hi-IN" : "en-IN";
          }
          utterance.rate = isHinglish ? 1.04 : 0.97;
          utterance.pitch = isHinglish ? 1.01 : 0.99;
          utterance.volume = 1.0;

          utterance.onstart = () => {
            if (sessionRef.current === sessionId) {
              setActiveStepIdx(idx);
            }
          };
          utterance.onend = () => {
            if (activeUtteranceRef.current === utterance) {
              activeUtteranceRef.current = null;
            }
            if (sessionRef.current !== sessionId) return;
            if (sentenceIdx + 1 < sentences.length) {
              clearTimersAndAudio();
              pauseTimerRef.current = window.setTimeout(() => {
                pauseTimerRef.current = null;
                speakSentence(sentenceIdx + 1);
              }, SENTENCE_PAUSE_MS);
            } else {
              scheduleNextStep(idx + 1);
            }
          };
          utterance.onerror = () => {
            if (activeUtteranceRef.current === utterance) {
              activeUtteranceRef.current = null;
            }
            if (sessionRef.current === sessionId) {
              clearTimersAndAudio();
              setIsSpeaking(false);
              setActiveStepIdx(null);
            }
          };

          setActiveStepIdx(idx);
          window.speechSynthesis.speak(utterance);
        };

        speakSentence(0);
      };

      const playStep = (idx) => {
        if (sessionRef.current !== sessionId || idx >= normalizedSteps.length) {
          if (sessionRef.current === sessionId) {
            setIsSpeaking(false);
            setActiveStepIdx(null);
          }
          return;
        }

        if (ENABLE_HINGLISH_MP3 && dialect === "hi-IN-hinglish" && routeSlug && htmlAudioSupported) {
          const mp3Path = `/audio/hinglish/${routeSlug}-step-${idx + 1}.mp3`;
          const audio = new Audio(mp3Path);
          audio.preload = "auto";
          activeAudioRef.current = audio;
          let settled = false;

          const fallbackToTts = () => {
            if (settled || sessionRef.current !== sessionId) return;
            settled = true;
            if (activeAudioRef.current === audio) {
              disposeAudio(audio);
              activeAudioRef.current = null;
            }
            speakWithTts(idx);
          };

          audio.onended = () => {
            if (settled || sessionRef.current !== sessionId) return;
            settled = true;
            if (activeAudioRef.current === audio) {
              disposeAudio(audio);
              activeAudioRef.current = null;
            }
            scheduleNextStep(idx + 1);
          };
          audio.onerror = fallbackToTts;

          setActiveStepIdx(idx);
          const playPromise = audio.play();
          if (playPromise && typeof playPromise.catch === "function") {
            playPromise.catch(fallbackToTts);
          }
          return;
        }

        speakWithTts(idx);
      };

      const safeStart = Math.max(0, Math.min(startIndex, normalizedSteps.length - 1));
      playStep(safeStart);
    },
    [
      clearTimersAndAudio,
      dialect,
      htmlAudioSupported,
      isSpeaking,
      normalizedSteps,
      routeSlug,
      speechSupported,
      stop,
      ttsSupported,
    ]
  );

  return {
    dialect,
    setDialect,
    speechSupported,
    isSpeaking,
    activeStepIdx,
    toggle,
    stop,
  };
}
