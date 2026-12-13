import { useEffect, useState } from "react";

/** Remembered on the phone: whether every stop is announced, not only the terminus. */
export const EVERY_STOP_KEY = "copibus.drive.everyStop";
/** Remembered on the phone: the darker night map while driving. */
export const NIGHT_KEY = "copibus.drive.night";
/** Remembered on the phone: prepare the day for offline driving as soon as it is opened with network. */
export const AUTO_PREPARE_KEY = "copibus.prepare.auto";

/** Remembered on the phone: the driver starts and ends the day at the Sprimont depot, not Banneux. */
export const SPRIMONT_DEPOT_KEY = "copibus.depot.sprimont";

/** A remembered on/off choice; storage can be blocked (private mode, full quota), then the default holds. */
/** Settings that are on until the driver turns them off. */
const ON_BY_DEFAULT: ReadonlySet<string> = new Set([AUTO_PREPARE_KEY]);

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
