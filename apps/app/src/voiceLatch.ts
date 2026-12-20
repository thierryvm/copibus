/**
 * When a lasting road condition (GPS signal lost, bus off its route) is worth
 * saying. A condition that flickers (a fix vague for one second under trees,
 * one stray point) used to be announced, then re-armed as soon as it cleared,
 * then announced again: each time cutting the sentence Ève was saying. Her
 * voice "cut out" on the road (Thierry, 2026-12-20). The latch only speaks
 * once the condition has lasted, and only re-arms after it has stayed clear.
 */
export interface Latch {
  /** When the condition started, or null while it is clear. */
  since: number | null;
  /** When the condition cleared after being said, or null. */
  clearSince: number | null;
  /** Already said for this episode. */
  said: boolean;
}

export const OPEN_LATCH: Latch = { since: null, clearSince: null, said: false };

export interface LatchTiming {
  /** How long the condition must last before it is said (ms). */
  holdMs: number;
  /** How long it must stay clear before it can be said again (ms). */
  rearmMs: number;
}

/** GPS signal: vague under trees or in a valley for a few seconds is normal. */
export const GPS_LOST_TIMING: LatchTiming = { holdMs: 15_000, rearmMs: 60_000 };
/** Off route: a real wrong turn is said quickly, one stray point never. */
export const OFF_ROUTE_TIMING: LatchTiming = { holdMs: 4_000, rearmMs: 30_000 };

/** The latch after one look at the condition, and whether to say it now. */
export function stepLatch(latch: Latch, active: boolean, now: number, timing: LatchTiming): { latch: Latch; announce: boolean } {
  if (active) {
    const since = latch.since ?? now;
    if (!latch.said && now - since >= timing.holdMs) return { latch: { since, clearSince: null, said: true }, announce: true };
    return { latch: { since, clearSince: null, said: latch.said }, announce: false };
  }
  if (!latch.said) return { latch: OPEN_LATCH, announce: false };
  const clearSince = latch.clearSince ?? now;
  if (now - clearSince >= timing.rearmMs) return { latch: OPEN_LATCH, announce: false };
  return { latch: { since: null, clearSince, said: true }, announce: false };
}
