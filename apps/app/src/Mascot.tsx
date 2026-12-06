import { useEffect, useRef, useState } from "react";

export type MascotState = "repos" | "ecoute" | "parle" | "reflechit" | "encourage" | "alerte";

const STATES: readonly MascotState[] = ["repos", "ecoute", "parle", "reflechit", "encourage", "alerte"];

/** Default name of the voice assistant. */
export const NAME = "EVE";

const GREETING = `Bonjour ! Je suis ${NAME}, votre copilote. Je vous guiderai bientôt pendant votre service.`;

/** Mouth opening while idle-talking: closed is 0.25, open is a random value in [0.5, 1). */
export function nextMouthOpening(open: boolean, random: () => number = Math.random): number {
  return open ? 0.5 + random() * 0.5 : 0.25;
}

function pickFrenchVoice(synth: SpeechSynthesis): SpeechSynthesisVoice | undefined {
  const voices = synth.getVoices();
  return voices.find((v) => v.lang === "fr-BE") ?? voices.find((v) => v.lang.startsWith("fr"));
}

/** Speaks now, cutting any sentence still playing. Called inside a tap, it also unlocks speech on iOS. */
export function sayNow(text: string): void {
  const synth = window.speechSynthesis as SpeechSynthesis | undefined;
  if (!synth) return;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "fr-BE";
  const voice = pickFrenchVoice(synth);
  if (voice) {
    u.voice = voice;
    u.lang = voice.lang;
  }
  synth.speak(u);
}

/**
 * Voice-assistant button. The picture changes with the state; while speaking, an LED mouth
 * drawn over the picture opens and closes, nudged by the speech engine's word boundaries.
 */
/** Longest the greeting may take before the speech engine is assumed stuck. */
const SPEECH_TIMEOUT_MS = 15000;
const ALERT_MS = 1500;

export function Mascot() {
  const [state, setState] = useState<MascotState>("repos");
  const [status, setStatus] = useState("");
  const mouthRef = useRef<HTMLElement>(null);
  const timerRef = useRef<number | undefined>(undefined);
  const alertRef = useRef<number | undefined>(undefined);
  const watchdogRef = useRef<number | undefined>(undefined);
  // The utterance in flight: handlers of an older one must not touch the state.
  const currentRef = useRef<SpeechSynthesisUtterance | null>(null);

  const setMouth = (value: number) => {
    mouthRef.current?.style.setProperty("--o", String(value));
  };

  const stopBabble = () => {
    window.clearTimeout(timerRef.current);
    timerRef.current = undefined;
    setMouth(0.25);
  };

  const startBabble = () => {
    window.clearTimeout(timerRef.current);
    let tick = 0;
    let open = false;
    const step = () => {
      tick += 1;
      open = !open;
      setMouth(nextMouthOpening(open));
      const pause = tick % 7 === 0;
      const delay = pause ? 420 : open ? 90 + Math.random() * 90 : 70 + Math.random() * 80;
      if (pause) setMouth(0.25);
      timerRef.current = window.setTimeout(step, delay);
    };
    step();
  };

  const showAlert = (message: string) => {
    setStatus(message);
    setState("alerte");
    window.clearTimeout(alertRef.current);
    alertRef.current = window.setTimeout(() => setState("repos"), ALERT_MS);
  };

  /** Ends the utterance in flight, if any; `failed` reports it as an error. */
  const finish = (failed: boolean) => {
    currentRef.current = null;
    window.clearTimeout(watchdogRef.current);
    stopBabble();
    if (failed) showAlert(`${NAME} n'a pas pu parler sur cet appareil.`);
    else setState("repos");
  };

  useEffect(
    () => () => {
      window.clearTimeout(timerRef.current);
      window.clearTimeout(alertRef.current);
      window.clearTimeout(watchdogRef.current);
      currentRef.current = null;
      (window.speechSynthesis as SpeechSynthesis | undefined)?.cancel();
    },
    [],
  );

  const onClick = () => {
    // Older browsers lack the Web Speech API: the type says otherwise, so widen it.
    const synth = window.speechSynthesis as SpeechSynthesis | undefined;
    if (!synth) {
      showAlert(`La voix de ${NAME} n'est pas disponible sur cet appareil.`);
      return;
    }
    // Queued or speaking: a second press stops it (synth.speaking is still false while queued).
    if (currentRef.current) {
      synth.cancel();
      finish(false);
      return;
    }
    window.clearTimeout(alertRef.current);
    setStatus("");
    const utterance = new SpeechSynthesisUtterance(GREETING);
    utterance.lang = "fr-BE";
    const voice = pickFrenchVoice(synth);
    if (voice) utterance.voice = voice;
    const mine = () => currentRef.current === utterance;
    utterance.onstart = () => {
      if (!mine()) return;
      setState("parle");
      startBabble();
    };
    utterance.onboundary = () => {
      if (mine()) setMouth(nextMouthOpening(true));
    };
    utterance.onend = () => {
      if (mine()) finish(false);
    };
    utterance.onerror = (event) => {
      if (!mine()) return;
      // A cancel we asked for is not a failure.
      finish(event.error !== "canceled" && event.error !== "interrupted");
    };
    currentRef.current = utterance;
    watchdogRef.current = window.setTimeout(() => {
      if (!mine()) return;
      synth.cancel();
      finish(true);
    }, SPEECH_TIMEOUT_MS);
    setState("reflechit");
    synth.speak(utterance);
  };

  return (
    <>
      <button
        type="button"
        className={`mascot s-${state}`}
        aria-label={`${NAME}, assistante vocale`}
        aria-pressed={state === "parle"}
        onClick={onClick}
      >
        <span className="frame">
          {STATES.map((s) => (
            <img
              key={s}
              src={`/mascotte/${s}.jpg`}
              alt=""
              data-s={s}
              className={s === state ? undefined : "off"}
              draggable={false}
            />
          ))}
          <span className="mouth" aria-hidden="true">
            <i ref={mouthRef} />
          </span>
        </span>
      </button>
      <span className="sr-only" role="status" aria-live="polite">
        {status}
      </span>
    </>
  );
}
