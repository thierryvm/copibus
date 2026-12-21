import { useEffect, useEffectEvent } from "react";
import type { DutyEntry } from "@copibus/core";
import { secondsSinceMidnight } from "./clock.ts";

/** A real drive under way, kept so that a reload (iOS closed the app) can offer to go on. */
const OPEN_DRIVE_KEY = "copibus.drive.open";
/** After the end of the service on the sheet, a late bus may still be out this long. */
const GRACE_S = 3600;

export interface OpenDrive {
  readonly ymd: string;
  readonly version: string;
}

export function rememberDrive(drive: OpenDrive | null): void {
  try {
    if (drive) localStorage.setItem(OPEN_DRIVE_KEY, JSON.stringify(drive));
    else localStorage.removeItem(OPEN_DRIVE_KEY);
  } catch {
    // Not remembered: the driver starts again with "C'est parti".
  }
}

/** True when this service was being driven today, was not left on purpose, and is not over. */
export function wasDriving(version: string, ymd: string, entries: readonly DutyEntry[], nowMs = Date.now()): boolean {
  try {
    const open = JSON.parse(localStorage.getItem(OPEN_DRIVE_KEY) ?? "null") as OpenDrive | null;
    const [h, m] = (entries.at(-1)?.start ?? "").split(":").map(Number);
    if (open?.ymd !== ymd || open.version !== version || h === undefined || m === undefined) return false;
    return secondsSinceMidnight(ymd, nowMs) < h * 3600 + m * 60 + GRACE_S;
  } catch {
    return false;
  }
}

const MARK = "copibusDrive";
const marked = () => (window.history.state as Record<string, unknown> | null)?.[MARK] === true;

/**
 * The phone's back gesture closes the page behind a full-screen view, and the drive with it. While
 * the view is open it has its own history entry: going back calls `onBack` (which may ask first).
 */
export function useBackGesture(onBack: () => void): void {
  const back = useEffectEvent(onBack);
  useEffect(() => {
    const arm = () => {
      if (!marked()) window.history.pushState({ [MARK]: true }, "");
    };
    arm();
    const onPop = () => {
      // Another address (a link followed from the drive) is not a step back.
      if (marked()) return;
      arm();
      back();
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      // Closed by a button: drop our entry, unless a link already moved on or the view is back (dev double mount).
      setTimeout(() => {
        if (marked() && !document.querySelector(".drive")) window.history.back();
      }, 0);
    };
  }, []);
}
