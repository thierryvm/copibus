import { type Ref, useEffect, useId, useRef, useState } from "react";
import { chooseVoice, naturalPhrasing, prosody, spokenText, withSmile, type Speed, type Tone } from "@copibus/core";
import { readVoiceChoice } from "./settings.ts";

export type MascotState = "repos" | "ecoute" | "parle" | "reflechit" | "encourage" | "alerte";

/** Default name of the voice assistant. */
export const NAME = "EVE";

const GREETING = `Bonjour ! Moi, c'est Ève, ta copilote. Je te guide pendant ton service, étape par étape.`;

/** Mouth opening while idle-talking: closed is 0.25, open is a random value in [0.5, 1). */
export function nextMouthOpening(open: boolean, random: () => number = Math.random): number {
  return open ? 0.5 + random() * 0.5 : 0.25;
}

/** Voices that failed this session (an online voice without network): skipped until the app reloads. */
const failedVoices = new Set<string>();

/**
 * The voice Ève speaks with: the driver's choice (Moi, « Ève et la voix ») if this
 * device has it, else the most natural French voice it offers. A voice that failed
 * (online voice, no network) is skipped for the rest of the session.
 */
export function pickFrenchVoice(synth: SpeechSynthesis): SpeechSynthesisVoice | undefined {
  const voices = synth.getVoices().filter((v) => !failedVoices.has(v.voiceURI || v.name));
  return chooseVoice(voices, readVoiceChoice().voice);
}

/** Engine errors that mean the voice itself cannot speak (often an online voice without network). */
const VOICE_FAILURES = new Set(["network", "synthesis-failed", "synthesis-unavailable", "voice-unavailable"]);

/** Abbreviations that end with a dot inside a name (« St. Hubert »): never a sentence end. */
const ABBREVIATION = /(?:^|\s)(?:St|Ste|Sts|Av|Bd|Pl|Gén|Gen|Dr|Mgr|Mt|Ch|Rte|R|N|Me|Mme|M)\.$/u;

/**
 * Splits a text into sentences: one utterance each. Chrome stops a single
 * utterance after about 15 seconds, and a short one is less often lost.
 */
export function speechChunks(text: string): string[] {
  const parts = text
    .split(/(?<=[.!?…])\s+(?=\p{Lu})/u)
    .map((t) => t.trim())
    .filter((t) => t !== "");
  const chunks: string[] = [];
  for (const part of parts) {
    const last = chunks.at(-1);
    if (last !== undefined && ABBREVIATION.test(last)) chunks[chunks.length - 1] = `${last} ${part}`;
    else chunks.push(part);
  }
  return chunks;
}

/** Queued sentences beyond this are dropped: by then they are stale. */
const MAX_QUEUED = 4;
/** Nothing heard from the engine for this long while it claims to talk: it is stuck. */
const STALL_MS = 30_000;
/**
 * Utterances not yet finished. Kept referenced so the browser cannot collect
 * one mid-sentence (a known WebKit and Blink bug that silences the voice).
 */
const live = new Set<SpeechSynthesisUtterance>();
/** Last sign of life from the speech engine (a sentence queued, started or ended). */
let lastActivity = 0;

/** Rate and pitch for a tone, at the speed the driver chose. */
function voiceSettings(tone: Tone): { rate: number; pitch: number } {
  const speed: Speed = readVoiceChoice().speed;
  return prosody(tone, speed);
}

function utter(synth: SpeechSynthesis, text: string, tone: Tone = "info", spoken?: string, retried = false): void {
  // The screen keeps official names; the voice says them the way drivers do,
  // punctuated so the engine breathes where a person would.
  const said = spoken ?? naturalPhrasing(spokenText(text));
  const u = new SpeechSynthesisUtterance(said);
  u.lang = "fr-BE";
  const voice = pickFrenchVoice(synth);
  if (voice) {
    u.voice = voice;
    u.lang = voice.lang;
  }
  const { rate, pitch } = voiceSettings(tone);
  u.rate = rate;
  u.pitch = pitch;
  const done = () => {
    live.delete(u);
    lastActivity = Date.now();
  };
  u.onstart = () => {
    lastActivity = Date.now();
  };
  u.onend = done;
  u.onerror = (event?: SpeechSynthesisErrorEvent) => {
    done();
    // An online voice without network: never again this session, and this
    // sentence is said once more with the next voice, so nothing is lost.
    if (!retried && voice && event && VOICE_FAILURES.has(event.error)) {
      failedVoices.add(voice.voiceURI || voice.name);
      utter(synth, text, tone, said, true);
    }
  };
  live.add(u);
  lastActivity = Date.now();
  synth.speak(u);
}

/** Speaks now, cutting any sentence still playing. Called inside a tap, it also unlocks speech on iOS. */
export function sayNow(text: string, tone: Tone = "info"): void {
  const synth = window.speechSynthesis as SpeechSynthesis | undefined;
  if (!synth) return;
  synth.cancel();
  live.clear();
  for (const chunk of speechChunks(text)) utter(synth, chunk, tone);
}

/**
 * Speaks after whatever is playing, never cutting it: what Ève says while driving.
 * Only an alert (the bus left its route) uses sayNow and cuts.
 * Returns false when the text was not queued (no voice, or the queue is full),
 * so the caller can try again rather than mark it as said.
 */
export function sayAfter(text: string, now: number = Date.now(), tone: Tone = "info"): boolean {
  const synth = window.speechSynthesis as SpeechSynthesis | undefined;
  if (!synth) return false;
  if (live.size > 0 && !synth.speaking && !synth.pending) live.clear(); // ended without events
  if (live.size > 0 && now - lastActivity > STALL_MS) {
    // The engine claims to talk but has said nothing for a long while: restart it.
    synth.cancel();
    live.clear();
  }
  const chunks = speechChunks(text);
  if (live.size + chunks.length > MAX_QUEUED) return false;
  for (const chunk of chunks) utter(synth, chunk, tone);
  return true;
}

/**
 * Eve's living face, drawn over the validated body picture (repos.jpg, 360 px square).
 * The picture's own LED eyes and mouth are covered by a patch of visor colour, then redrawn
 * as SVG so they can blink, glance, talk and react; CSS picks the expression from the
 * `s-<state>` class of an ancestor. `mouthRef` receives the talking mouth, scaled by `--o`.
 *
 * Every part that CSS moves is drawn around its own (0, 0) inside a wrapper placed with the
 * transform attribute: CSS then scales and turns it around that point with the default
 * transform origin, the same in WebKit and Blink, and never touches the attribute transforms.
 */
export function EveFace({ mouthRef }: { mouthRef?: Ref<SVGEllipseElement> }) {
  const id = useId();
  const visor = `eve-v${id}`;
  const glow = `eve-g${id}`;
  const eye = (side: "l" | "r", x: number) => (
    <g transform={`translate(${x} 178)`}>
      <g className={`eve-eye eve-${side}`}>
        <g className="eve-lid">
          <ellipse className="eve-eo" rx="13" ry="15" stroke="none" />
        </g>
        <path className="eve-ea" d="M-14 5 q14 -18 28 0" strokeWidth="6" fill="none" />
      </g>
    </g>
  );
  return (
    <svg className="eve-face" viewBox="0 0 360 360" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id={visor}>
          <stop offset="0" stopColor="#020f26" />
          <stop offset="0.75" stopColor="#020f26" />
          <stop offset="1" stopColor="#020f26" stopOpacity="0" />
        </radialGradient>
        <filter id={glow} x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="2.2" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      {/* The face on the picture is tilted 5 degrees: draw on the same slant. */}
      <g transform="rotate(-5 205 185)">
        <ellipse cx="205" cy="186" rx="80" ry="38" fill={`url(#${visor})`} />
        <g filter={`url(#${glow})`} fill="#5fe6ff" stroke="#5fe6ff" strokeLinecap="round">
          <g className="eve-eyes">
            {eye("l", 168)}
            {eye("r", 243)}
          </g>
          {/* Brows only show for worry (alert) and doubt (thinking). */}
          <path className="eve-bw" d="M151 157 l26 -7 M234 150 l26 7" strokeWidth="5" fill="none" />
          <path className="eve-bt" d="M156 158 h24 M230 152 q13 -9 26 0" strokeWidth="5" fill="none" />
          <g transform="translate(206 192)">
            <path className="eve-ms" d="M-10 8 q10 8 20 0" strokeWidth="5" fill="none" />
            <ellipse ref={mouthRef} className="eve-mo" cy="8" rx="9" ry="8" stroke="none" />
            <ellipse className="eve-mw" cy="12" rx="4.5" ry="4" stroke="none" />
            <path className="eve-mh" d="M-9 12 l18 -3" strokeWidth="5" fill="none" />
          </g>
        </g>
      </g>
      {/* Small signs beside the head, one per state, in place of the pictures' symbols. */}
      <g className="eve-sign" fill="none" strokeLinecap="round" strokeWidth="9">
        <path className="eve-sg-parle" d="M300 150 q14 25 0 50 M322 135 q24 40 0 80" stroke="#5fe6ff" />
        <path className="eve-sg-ecoute" d="M292 92 l10 -18 M312 104 l18 -12 M316 128 l22 -2" stroke="#5fe6ff" />
        <path className="eve-sg-encourage" d="M292 92 l10 -18 M312 104 l18 -12 M316 128 l22 -2" stroke="#5fe6ff" />
        <path className="eve-sg-reflechit" d="M296 82 q0 -24 22 -24 q22 0 22 20 q0 14 -18 22 v12 M322 134 v1" stroke="#5fe6ff" />
        <path className="eve-sg-alerte" d="M318 62 l30 54 h-60 z M318 80 v16 M318 106 v1" stroke="#ff5a4e" strokeLinejoin="round" strokeWidth="7" />
      </g>
    </svg>
  );
}

/**
 * Voice-assistant button: Eve's living face (see EveFace); while speaking, the mouth opens
 * and closes, nudged by the speech engine's word boundaries.
 */
/** Longest the greeting may take before the speech engine is assumed stuck. */
const SPEECH_TIMEOUT_MS = 15000;
const ALERT_MS = 1500;

export function Mascot() {
  const [state, setState] = useState<MascotState>("repos");
  const [status, setStatus] = useState("");
  const mouthRef = useRef<SVGEllipseElement>(null);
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

  // Preview aid: `?eve=demo` in the address plays every expression in turn, to check them on a phone.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("eve") !== "demo") return;
    const order: MascotState[] = ["repos", "ecoute", "reflechit", "parle", "encourage", "alerte"];
    let i = 0;
    const id = window.setInterval(() => {
      i = (i + 1) % order.length;
      const next = order[i] ?? "repos";
      setState(next);
      if (next === "parle") startBabble();
      else stopBabble();
    }, 3500);
    return () => {
      window.clearInterval(id);
      stopBabble();
    };
    // Runs once: the helpers only touch refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
    const utterance = new SpeechSynthesisUtterance(naturalPhrasing(spokenText(withSmile("bonjour", GREETING))));
    utterance.lang = "fr-BE";
    const voice = pickFrenchVoice(synth);
    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang;
    }
    const { rate, pitch } = voiceSettings("detente");
    utterance.rate = rate;
    utterance.pitch = pitch;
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
          <img src="/mascotte/repos.jpg" alt="" draggable={false} />
          <EveFace mouthRef={mouthRef} />
        </span>
      </button>
      <span className="sr-only" role="status" aria-live="polite">
        {status}
      </span>
    </>
  );
}
