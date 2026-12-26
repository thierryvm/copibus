import { PRESENCES, type Presence } from "@copibus/core";
import { useEffect, useState } from "react";

/** Remembered on the phone: whether every stop is announced, not only the terminus. */
export const EVERY_STOP_KEY = "copibus.drive.everyStop";
/** Remembered on the phone: prepare the day for offline driving as soon as it is opened with network. */
export const AUTO_PREPARE_KEY = "copibus.prepare.auto";

/** Remembered on the phone: the other buses, live, on the driving map. */
export const LIVE_BUSES_KEY = "copibus.drive.liveBuses";

/** Remembered on the phone: the driver has read that the speed limits are only indicative. */
export const SPEED_NOTICE_KEY = "copibus.drive.speedNotice";

/** Remembered on the phone: the driver starts and ends the day at the Sprimont depot, not Banneux. */
export const SPRIMONT_DEPOT_KEY = "copibus.depot.sprimont";

/** Remembered on the phone: keep the screen on whenever the app is open, not only while driving. */
export const SCREEN_ON_KEY = "copibus.screen.on";

/** A remembered on/off choice; storage can be blocked (private mode, full quota), then the default holds. */
/** Settings that are on until the driver turns them off. */
const ON_BY_DEFAULT: ReadonlySet<string> = new Set([AUTO_PREPARE_KEY, LIVE_BUSES_KEY]);

export function readFlag(key: string): boolean {
  const fallback = ON_BY_DEFAULT.has(key);
  try {
    const value = localStorage.getItem(key);
    return value === null ? fallback : value === "1";
  } catch {
    return fallback;
  }
}

export function writeFlag(key: string, on: boolean): void {
  try {
    localStorage.setItem(key, on ? "1" : "0");
    // Other readers of this setting in the same tab (the duties, the Moi page) follow at once:
    // the browser only tells the other tabs.
    window.dispatchEvent(new StorageEvent("storage", { key }));
  } catch {
    // Not remembered on this phone; the choice still applies until the screen closes.
  }
}

/** An on/off setting read once and written on each change. */
export function useFlag(key: string): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => readFlag(key));
  // A change made in another tab of the app shows here too, so this one never writes back a stale value.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === key || e.key === null) setOn(readFlag(key));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [key]);
  return [
    on,
    (next: boolean) => {
      writeFlag(key, next);
      setOn(next);
    },
  ];
}

/** Remembered on the phone: the voice the driver chose for Ève (its voiceURI), empty for the best one. */
export const VOICE_KEY = "copibus.voice.name";
/** Remembered on the phone: how fast Ève speaks (lent, normal, rapide). */
export const VOICE_SPEED_KEY = "copibus.voice.speed";

/** Remembered on the phone: Ève's own volume (normal, fort, tres-fort), on top of the phone's buttons. */
export const VOICE_LOUDNESS_KEY = "copibus.voice.loudness";
export type Loudness = "normal" | "fort" | "tres-fort";

/** Ève's volume, the same at every launch until the driver changes it; storage can be blocked, then « normal ». */
export function readLoudness(): Loudness {
  try {
    const v = localStorage.getItem(VOICE_LOUDNESS_KEY);
    return v === "fort" || v === "tres-fort" ? v : "normal";
  } catch {
    return "normal";
  }
}

const VOICE_SPEEDS: ReadonlySet<string> = new Set(["lent", "normal", "rapide"]);

/** The driver's voice choice; storage can be blocked, then the best voice at normal speed. */
export function readVoiceChoice(): { voice: string | null; speed: "lent" | "normal" | "rapide" } {
  try {
    const voice = localStorage.getItem(VOICE_KEY);
    const speed = localStorage.getItem(VOICE_SPEED_KEY) ?? "normal";
    return { voice: voice || null, speed: VOICE_SPEEDS.has(speed) ? (speed as "lent" | "normal" | "rapide") : "normal" };
  } catch {
    return { voice: null, speed: "normal" };
  }
}

export function writeVoiceChoice(key: typeof VOICE_KEY | typeof VOICE_SPEED_KEY | typeof VOICE_LOUDNESS_KEY, value: string): void {
  try {
    if (value === "") localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Not remembered on this phone: Ève keeps the best voice at normal speed.
  }
}

/** Remembered on the phone: the owner's code that unlocks Charline (the Azure quota is his alone). */
export const OWNER_CODE_KEY = "copibus.voice.ownerCode";

/** The voice code saved on this phone, or null. */
export function readOwnerCode(): string | null {
  try {
    const code = localStorage.getItem(OWNER_CODE_KEY)?.trim();
    return code ? code : null;
  } catch {
    return null;
  }
}

export function writeOwnerCode(code: string): void {
  try {
    if (code.trim() === "") localStorage.removeItem(OWNER_CODE_KEY);
    // The code is upper-case letters, digits and dashes: a pasted or typed one is normalised.
    else localStorage.setItem(OWNER_CODE_KEY, code.trim().toUpperCase().replace(/\s+/g, ""));
  } catch {
    // Not remembered: Ève speaks with Piper or the phone's voice.
  }
}

/** Remembered on the phone: how present Ève is (discrete, normale, bavarde). */
export const PRESENCE_KEY = "copibus.eve.presence";

/** How present the driver wants Ève; storage can be blocked, then « normale ». */
export function readPresence(): Presence {
  try {
    const v = localStorage.getItem(PRESENCE_KEY);
    return (PRESENCES as readonly string[]).includes(v ?? "") ? (v as Presence) : "normale";
  } catch {
    return "normale";
  }
}

export function writePresence(value: Presence): void {
  try {
    if (value === "normale") localStorage.removeItem(PRESENCE_KEY);
    else localStorage.setItem(PRESENCE_KEY, value);
  } catch {
    // Not remembered on this phone: Ève stays « normale ».
  }
}
