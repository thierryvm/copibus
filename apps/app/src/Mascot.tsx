import { useEffect, useRef, useState } from "react";

export type MascotState = "repos" | "ecoute" | "parle" | "reflechit" | "encourage" | "alerte";

const STATES: readonly MascotState[] = ["repos", "ecoute", "parle", "reflechit", "encourage", "alerte"];

const GREETING = "Bonjour ! Je suis votre copilote. Le service du jour arrive dans la prochaine version.";

/** Mouth opening while idle-talking: closed is 0.25, open is a random value in [0.5, 1). */
export function nextMouthOpening(open: boolean, random: () => number = Math.random): number {
  return open ? 0.5 + random() * 0.5 : 0.25;
}

function pickFrenchVoice(synth: SpeechSynthesis): SpeechSynthesisVoice | undefined {
  const voices = synth.getVoices();
  return voices.find((v) => v.lang === "fr-BE") ?? voices.find((v) => v.lang.startsWith("fr"));
}

/**
 * Voice-assistant button. The picture changes with the state; while speaking, an LED mouth
 * drawn over the picture opens and closes, nudged by the speech engine's word boundaries.
 */
export function Mascot() {
  const [state, setState] = useState<MascotState>("repos");
  const mouthRef = useRef<HTMLElement>(null);
  const timerRef = useRef<number | undefined>(undefined);

  const setMouth = (value: number) => {
    mouthRef.current?.style.setProperty("--o", String(value));
  };

  const stopBabble = () => {
    window.clearTimeout(timerRef.current);
    timerRef.current = undefined;
    setMouth(0.25);
  };

  const startBabble = () => {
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

  useEffect(
    () => () => {
      window.clearTimeout(timerRef.current);
      (window.speechSynthesis as SpeechSynthesis | undefined)?.cancel();
    },
    [],
  );

  const onClick = () => {
    // Older browsers lack the Web Speech API: the type says otherwise, so widen it.
    const synth = window.speechSynthesis as SpeechSynthesis | undefined;
    if (!synth) {
      setState("alerte");
      window.setTimeout(() => setState("repos"), 1500);
      return;
    }
    if (synth.speaking) {
      synth.cancel();
      stopBabble();
      setState("repos");
      return;
    }
    const utterance = new SpeechSynthesisUtterance(GREETING);
    utterance.lang = "fr-BE";
    const voice = pickFrenchVoice(synth);
    if (voice) utterance.voice = voice;
    utterance.onstart = () => {
      setState("parle");
      startBabble();
    };
    utterance.onboundary = () => setMouth(nextMouthOpening(true));
    utterance.onend = utterance.onerror = () => {
      stopBabble();
      setState("repos");
    };
    setState("reflechit");
    synth.speak(utterance);
  };

  return (
    <button
      type="button"
      className={`mascot s-${state}`}
      aria-label="Assistante vocale"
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
  );
}
