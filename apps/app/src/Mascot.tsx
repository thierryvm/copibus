import { type Ref, type RefObject, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { SMILE_CHANCES, chooseVoice, idleMood, naturalPhrasing, prosody, spokenText, withSmile, type EveMood, type SmileMoment, type Speed, type Tone } from "@copibus/core";
import { readPresence, readVoiceChoice } from "./settings.ts";
import { cloudPending, cloudSay, hushCloud, prepareClip, unlockCloudAudio } from "./cloudVoice.ts";
import { logVoiceCut, type CutCause } from "./voiceLog.ts";

export type MascotState = EveMood;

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

/**
 * Engine errors that mean something else took the sound mid-sentence (our own
 * cancels empty `live` first, so they never come here): said once more, whole.
 */
const SOUND_TAKEN = new Set(["interrupted", "canceled", "audio-busy", "audio-hardware"]);
/** No voice speaks a character faster than this: a sentence ended sooner was cut. */
const MIN_MS_PER_CHAR = 25;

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
/** A quiet engine for this long, with sentences still listed, has dropped their events. */
const IDLE_GAP_MS = 1_500;
/**
 * Utterances not yet finished. Kept referenced so the browser cannot collect
 * one mid-sentence (a known WebKit and Blink bug that silences the voice).
 */
const live = new Set<SpeechSynthesisUtterance>();
/** What each unfinished sentence is, for the journal of voice cuts. */
const liveMeta = new WeakMap<SpeechSynthesisUtterance, { text: string; engine: string; started: boolean }>();

/** Notes every unfinished sentence in the journal of voice cuts. */
function logLive(cause: CutCause, detail?: string, onlyStarted = false): void {
  for (const u of live) {
    const m = liveMeta.get(u);
    if (m && (m.started || !onlyStarted)) logVoiceCut({ text: m.text, engine: m.engine, cause, ...(detail !== undefined ? { detail } : {}) });
  }
}

/** Last sign of life from the speech engine (a sentence queued, started or ended). */
let lastActivity = 0;

/**
 * What the voice is saying right now, shared by every face of Ève in the app:
 * the tone of the sentence being spoken, or null when she is silent.
 */
let speaking: Tone | null = null;
const listeners = new Set<() => void>();
function setSpeaking(next: Tone | null): void {
  if (speaking === next) return;
  speaking = next;
  for (const l of listeners) l();
}
function subscribeSpeaking(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
/** A light word after a calm message, as often as the driver wants Ève present (Moi). */
export function smile(moment: SmileMoment, text: string): string {
  return withSmile(moment, text, Math.random, SMILE_CHANCES[readPresence()]);
}

/** When Ève last said anything (ms since epoch; 0 if never this session). */
export function lastSpokeAt(): number {
  return lastActivity;
}

/** The tone Ève is speaking in now (null when silent); re-renders when it changes. */
export function useEveSpeaking(): Tone | null {
  return useSyncExternalStore(subscribeSpeaking, () => speaking, () => null);
}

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
  const meta = { text: said, engine: `phone:${voice?.name ?? "default"}`, started: false };
  liveMeta.set(u, meta);
  let startedAt = 0;
  const done = () => {
    live.delete(u);
    lastActivity = Date.now();
    if (live.size === 0) setSpeaking(null);
  };
  u.onstart = () => {
    meta.started = true;
    startedAt = Date.now();
    lastActivity = Date.now();
    if (live.has(u)) setSpeaking(tone);
  };
  u.onend = () => {
    // A sentence that ends without ever starting was not heard.
    if (live.has(u) && !meta.started) logVoiceCut({ text: said, engine: meta.engine, cause: "ended-without-start" });
    // Noted only, not said again: some engines report the start late.
    else if (live.has(u) && Date.now() - startedAt < said.length * MIN_MS_PER_CHAR) {
      logVoiceCut({ text: said, engine: meta.engine, cause: "ended-early", detail: `${Date.now() - startedAt} ms` });
    }
    done();
  };
  u.onerror = (event?: SpeechSynthesisErrorEvent) => {
    // Our own cancel already noted its sentence (the journal) and emptied the set.
    const wasLive = live.has(u);
    const voiceFailed = !!voice && !!event && VOICE_FAILURES.has(event.error);
    const willRetry = wasLive && !retried && (voiceFailed || (!!event && SOUND_TAKEN.has(event.error)));
    if (wasLive) logVoiceCut({ text: said, engine: meta.engine, cause: "engine-error", detail: event?.error ?? "unknown", retried: willRetry });
    done();
    // The sentence is said once more, so nothing is lost. An online voice
    // without network is not used again this session: the next one says it.
    if (willRetry) {
      if (voiceFailed) failedVoices.add(voice.voiceURI || voice.name);
      utter(synth, text, tone, said, true);
    }
  };
  live.add(u);
  lastActivity = Date.now();
  // After an interruption (a call, Siri) iOS can leave the engine paused:
  // every later sentence then waited in silence.
  if (synth.paused) {
    logVoiceCut({ text: said, engine: meta.engine, cause: "system-paused", detail: "resumed before speaking", retried: true });
    synth.resume();
  }
  synth.speak(u);
}

/**
 * Tries the online neural voice first; it falls back on its own to the phone voice
 * when the clip cannot be fetched or played. Returns false when it did not take the line.
 */
function sayInCloud(text: string, tone: Tone, synth: SpeechSynthesis | undefined, now: number, valid?: () => boolean): boolean {
  return cloudSay(
    naturalPhrasing(spokenText(text)),
    {
      rate: voiceSettings(tone).rate,
      onStart: () => {
        lastActivity = Date.now();
        setSpeaking(tone);
      },
      onDone: () => {
        lastActivity = Date.now();
        if (cloudPending() === 0 && live.size === 0) setSpeaking(null);
      },
      fallback: () => {
        if (synth && (!valid || valid())) for (const chunk of speechChunks(text)) utter(synth, chunk, tone);
      },
      ...(valid ? { valid } : {}),
    },
    now,
  );
}

/** Gets a line ready that Ève will most likely say soon, word for word the same. */
export function prepareLine(text: string, tone: Tone = "info"): void {
  prepareClip(naturalPhrasing(spokenText(text)), voiceSettings(tone).rate);
}

let phoneVoiceUnlocked = false;

/**
 * Called inside a tap. iOS lets the phone's voice start later on its own only
 * once it has spoken during a gesture; when the natural voice took that first
 * line, the phone's voice was never unlocked, so every fallback afterwards was
 * silent (simulation, 2026-12-20). An empty utterance unlocks it.
 *
 * Empty, never a blank at volume 0: iOS lowers every other sound while its
 * speech engine is open, and can leave it lowered afterwards. The blank opened
 * it right as Charline started, so Ève came back very low at each launch
 * (Thierry, 2026-12-22). WebKit lifts the lock inside speak() and ends an empty
 * text on the spot, without opening the engine.
 */
export function unlockPhoneVoice(synth: SpeechSynthesis | undefined): void {
  if (phoneVoiceUnlocked || !synth || typeof SpeechSynthesisUtterance === "undefined") return;
  phoneVoiceUnlocked = true;
  synth.speak(new SpeechSynthesisUtterance(""));
}

/**
 * Called inside a tap that gives Ève her voice back (Silence off, simulation
 * resumed). After a cut, iOS could leave both voices locked or the speech
 * engine paused, and she never spoke again (2026-12-20): unlock both afresh.
 */
export function wakeEve(): void {
  const synth = window.speechSynthesis as SpeechSynthesis | undefined;
  synth?.resume();
  unlockCloudAudio(true);
  phoneVoiceUnlocked = false;
  unlockPhoneVoice(synth);
}

/** Silences Ève at once, whichever voice is speaking. `why` tells the journal of voice cuts who asked. */
export function hushEve(why = "hush"): void {
  hushCloud(why);
  const synth = window.speechSynthesis as SpeechSynthesis | undefined;
  logLive("cut-by-app", why, true);
  // Emptied before the cancel: its errors must not look like a system cut.
  live.clear();
  synth?.cancel();
  setSpeaking(null);
}

/** Speaks now, cutting any sentence still playing. Called inside a tap, it also unlocks speech on iOS. */
export function sayNow(text: string, tone: Tone = "info"): void {
  const synth = window.speechSynthesis as SpeechSynthesis | undefined;
  hushEve(`for "${text.slice(0, 40)}"`);
  unlockCloudAudio();
  if (sayInCloud(text, tone, synth, Date.now())) {
    unlockPhoneVoice(synth);
    return;
  }
  if (!synth) return;
  for (const chunk of speechChunks(text)) utter(synth, chunk, tone);
}

/**
 * Speaks after whatever is playing, never cutting it: what Ève says while driving.
 * Only an alert (the bus left its route) uses sayNow and cuts.
 * Returns false when the text was not queued (no voice, or the queue is full),
 * so the caller can try again rather than mark it as said.
 */
export function sayAfter(text: string, now: number = Date.now(), tone: Tone = "info", valid?: () => boolean): boolean {
  // Pointless by now (a stop already passed in a fast simulation): handled, never said.
  if (valid && !valid()) return true;
  const synth = window.speechSynthesis as SpeechSynthesis | undefined;
  // Between two sentences iOS briefly reports neither speaking nor pending:
  // only a quiet engine for a moment means the sentences ended without events
  // (otherwise the natural voice started over the phone's, which cut it).
  if (synth && live.size > 0 && !synth.speaking && !synth.pending && now - lastActivity > IDLE_GAP_MS) {
    logLive("events-lost");
    live.clear(); // ended without events
    setSpeaking(null);
  }
  if (synth && live.size > 0 && now - lastActivity > STALL_MS) {
    // The engine claims to talk but has said nothing for a long while: restart it.
    logLive("engine-stalled", `${Math.round((now - lastActivity) / 1000)} s`);
    live.clear();
    synth.cancel();
    setSpeaking(null);
  }
  if (live.size === 0) {
    // The phone voice is quiet, so the online voice may take the line.
    // A cloud line counts as one queued sentence.
    if (cloudPending() + 1 > MAX_QUEUED) return false;
    if (sayInCloud(text, tone, synth, now, valid)) return true;
  }
  // Never talk over a cloud clip with the phone voice: let the caller retry.
  if (!synth || cloudPending() > 0) return false;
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
          {/* Rosy cheeks: joy only. */}
          <g className="eve-blush" fill="#ff8fb1" stroke="none" filter="none">
            <ellipse cx="150" cy="200" rx="11" ry="6" />
            <ellipse cx="262" cy="200" rx="11" ry="6" />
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
 * Moves the talking mouth while `active`: quick opens and closes with a short
 * breath every few syllables. Returns the ref to give EveFace, and a `nudge`
 * to open it on a word boundary.
 */
function useBabble(active: boolean): { mouthRef: RefObject<SVGEllipseElement | null>; nudge: () => void } {
  const mouthRef = useRef<SVGEllipseElement>(null);
  const setMouth = (value: number) => mouthRef.current?.style.setProperty("--o", String(value));
  useEffect(() => {
    if (!active) {
      setMouth(0.25);
      return;
    }
    let timer: number | undefined;
    let tick = 0;
    let open = false;
    const step = () => {
      tick += 1;
      open = !open;
      setMouth(nextMouthOpening(open));
      const pause = tick % 7 === 0;
      const delay = pause ? 420 : open ? 90 + Math.random() * 90 : 70 + Math.random() * 80;
      if (pause) setMouth(0.25);
      timer = window.setTimeout(step, delay);
    };
    step();
    return () => {
      window.clearTimeout(timer);
      setMouth(0.25);
    };
  }, [active]);
  return { mouthRef, nudge: () => setMouth(nextMouthOpening(true)) };
}

/**
 * Ève's living face in a small frame, for screens other than the header button
 * (the drive screen): the expression is `mood`, the mouth talks with the voice.
 * Decorative: never a control while driving.
 */
export function EveAvatar({ mood, talking = mood === "parle", className = "" }: { mood: EveMood; talking?: boolean; className?: string }) {
  const { mouthRef } = useBabble(talking);
  return (
    <span className={`eve-avatar s-${mood}${talking ? " eve-talking" : ""} ${className}`.trim()} aria-hidden="true">
      <img src="/mascotte/repos.jpg" alt="" draggable={false} />
      {/* Keyed on the mood: each change of expression gets a small pop. */}
      <span key={mood} className="eve-swap">
        <EveFace mouthRef={mouthRef} />
      </span>
    </span>
  );
}

/**
 * Voice-assistant button: Eve's living face (see EveFace); while speaking, the mouth opens
 * and closes, nudged by the speech engine's word boundaries. Whatever screen makes Ève
 * speak, this face talks too.
 */
/** Longest the greeting may take before the speech engine is assumed stuck. */
const SPEECH_TIMEOUT_MS = 15000;
const ALERT_MS = 1500;

export function Mascot() {
  // Own state: the greeting, the demo and failures. "repos" hands over to the shared voice.
  const [state, setState] = useState<MascotState>("repos");
  const [status, setStatus] = useState("");
  const voice = useEveSpeaking();
  const shown: MascotState = state === "repos" ? idleMood(voice) : state;
  // The greeting is said in her happy face; the mouth moves whenever she speaks.
  const [greeting, setGreeting] = useState(false);
  const talking = shown === "parle" || greeting || (state === "repos" && voice !== null);
  const { mouthRef, nudge } = useBabble(talking);
  const alertRef = useRef<number | undefined>(undefined);
  const watchdogRef = useRef<number | undefined>(undefined);
  // The utterance in flight: handlers of an older one must not touch the state.
  const currentRef = useRef<object | null>(null);

  const showAlert = (message: string) => {
    setStatus(message);
    setState("alerte");
    window.clearTimeout(alertRef.current);
    alertRef.current = window.setTimeout(() => setState("repos"), ALERT_MS);
  };

  /** Ends the utterance in flight, if any; `failed` reports it as an error. */
  const finish = (failed: boolean) => {
    currentRef.current = null;
    setGreeting(false);
    window.clearTimeout(watchdogRef.current);
    if (failed) showAlert(`${NAME} n'a pas pu parler sur cet appareil.`);
    else setState("repos");
  };

  useEffect(
    () => () => {
      window.clearTimeout(alertRef.current);
      window.clearTimeout(watchdogRef.current);
      currentRef.current = null;
      hushEve("header closed");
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
      setState(order[i] ?? "repos");
    }, 3500);
    return () => window.clearInterval(id);
  }, []);

  const onClick = () => {
    // Older browsers lack the Web Speech API: the type says otherwise, so widen it.
    const synth = window.speechSynthesis as SpeechSynthesis | undefined;
    // Queued or speaking: a second press stops it (synth.speaking is still false while queued).
    if (currentRef.current) {
      hushEve("tap on her face");
      finish(false);
      return;
    }
    window.clearTimeout(alertRef.current);
    setStatus("");
    const text = naturalPhrasing(spokenText(smile("bonjour", GREETING)));
    const { rate, pitch } = voiceSettings("detente");
    hushEve("tap on her face");
    unlockCloudAudio();
    // The cloud voice first; the phone's voice when it cannot or when it fails.
    const token = {};
    const mineCloud = () => currentRef.current === token;
    const inCloud = cloudSay(
      text,
      {
        rate,
        onStart: () => {
          if (!mineCloud()) return;
          setState("encourage");
          setGreeting(true);
        },
        onDone: () => {
          if (mineCloud()) finish(false);
        },
        fallback: () => {
          if (synth && currentRef.current === null) speakLocally(synth);
        },
      },
      Date.now(),
    );
    if (inCloud) {
      unlockPhoneVoice(synth);
      currentRef.current = token;
      watchdogRef.current = window.setTimeout(() => {
        if (!mineCloud()) return;
        hushEve();
        finish(true);
      }, SPEECH_TIMEOUT_MS);
      setState("reflechit");
      return;
    }
    if (!synth) {
      showAlert(`La voix de ${NAME} n'est pas disponible sur cet appareil.`);
      return;
    }
    speakLocally(synth);

    function speakLocally(synth: SpeechSynthesis) {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = "fr-BE";
      const voice = pickFrenchVoice(synth);
      if (voice) {
        utterance.voice = voice;
        utterance.lang = voice.lang;
      }
      utterance.rate = rate;
      utterance.pitch = pitch;
      const mine = () => currentRef.current === utterance;
      utterance.onstart = () => {
        if (!mine()) return;
        setState("encourage");
        setGreeting(true);
      };
      utterance.onboundary = () => {
        if (mine()) nudge();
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
      window.clearTimeout(watchdogRef.current);
      watchdogRef.current = window.setTimeout(() => {
        if (!mine()) return;
        synth.cancel();
        finish(true);
      }, SPEECH_TIMEOUT_MS);
      setState("reflechit");
      synth.speak(utterance);
    }
  };

  return (
    <>
      <button
        type="button"
        className={`mascot s-${shown}${talking ? " eve-talking" : ""}`}
        aria-label={`${NAME}, assistante vocale`}
        aria-pressed={greeting}
        onClick={onClick}
      >
        <span className="frame">
          <img src="/mascotte/repos.jpg" alt="" draggable={false} />
          <span key={shown} className="eve-swap">
            <EveFace mouthRef={mouthRef} />
          </span>
        </span>
      </button>
      <span className="sr-only" role="status" aria-live="polite">
        {status}
      </span>
    </>
  );
}
