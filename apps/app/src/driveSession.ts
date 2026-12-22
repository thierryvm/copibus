import { useEffect, useEffectEvent } from "react";
import type { DutyEntry } from "@copibus/core";
import { secondsSinceMidnight } from "./clock.ts";

/** A real drive under way, kept so that a reload (iOS closed the app) can offer to go on. */
const OPEN_DRIVE_KEY = "copibus.drive.open";
/** After the end of the service on the sheet, a late bus may still be out this long. */
const GRACE_S = 3600;
/** The app was alive this recently: the driver comes back from a call or another app, not from his break. */
export const RESUME_MS = 30 * 60_000;
/** Closed again this soon after coming back alone, the drive is only offered: never a loop of restarts. */
export const RESUME_AGAIN_MS = 2 * 60_000;

/** Where the drive was: what a reload would lose. Places on the line only, never a position. */
export interface DriveProgress {
  /** Last step the driver is done with ("Suivant" at a terminus). */
  readonly done: number;
  /** Last place on a course's line, to take a late course up again. */
  readonly course: { readonly step: number; readonly along: number; readonly time: number } | null;
  /** Last change of quai the bus was seen to make, or -1. */
  readonly quai?: number;
}

export interface OpenDrive {
  readonly ymd: string;
  readonly version: string;
  readonly progress?: DriveProgress;
  /** Last time the driving screen was alive (ms). */
  readonly seenAt?: number;
  /** Last time the drive came back by itself (ms). */
  readonly resumedAt?: number;
}

function readDrive(): OpenDrive | null {
  try {
    return JSON.parse(localStorage.getItem(OPEN_DRIVE_KEY) ?? "null") as OpenDrive | null;
  } catch {
    return null;
  }
}

/** Keeps where the drive under way is; nothing is written when no drive is remembered. */
export function noteProgress(ymd: string, version: string, progress: DriveProgress, nowMs = Date.now()): void {
  const open = readDrive();
  if (open?.ymd === ymd && open.version === version) rememberDrive({ ...open, progress, seenAt: nowMs });
}

/** Where this drive was before the reload, or null. */
export function savedProgress(ymd: string, version: string): DriveProgress | null {
  const open = readDrive();
  const p = open?.ymd === ymd && open.version === version ? open.progress : undefined;
  if (!p || !Number.isInteger(p.done)) return null;
  const c = p.course;
  return { done: p.done, course: c && Number.isInteger(c.step) && Number.isFinite(c.along) && Number.isFinite(c.time) ? c : null, ...(p.quai !== undefined && Number.isInteger(p.quai) ? { quai: p.quai } : {}) };
}

/**
 * True when a cut drive (see {@link wasDriving}) should open again without a touch: iOS dropped the
 * app a moment ago, during a call for one. Later, or when it was just cut again, it is only offered.
 */
export function resumesAlone(nowMs = Date.now()): boolean {
  const open = readDrive();
  if (!open?.seenAt || nowMs - open.seenAt > RESUME_MS) return false;
  return open.resumedAt === undefined || nowMs - open.resumedAt > RESUME_AGAIN_MS;
}

/** True when a drive of this day was on screen a moment ago (it notes itself every few seconds). */
export function driveUnderWay(ymd: string, nowMs = Date.now()): boolean {
  const open = readDrive();
  return open?.ymd === ymd && open.seenAt !== undefined && nowMs - open.seenAt <= RESUME_MS;
}

export function markResumed(nowMs = Date.now()): void {
  const open = readDrive();
  if (open) rememberDrive({ ...open, resumedAt: nowMs });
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
  const open = readDrive();
  const [h, m] = (entries.at(-1)?.start ?? "").split(":").map(Number);
  if (open?.ymd !== ymd || open.version !== version || h === undefined || m === undefined) return false;
  return secondsSinceMidnight(ymd, nowMs) < h * 3600 + m * 60 + GRACE_S;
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
