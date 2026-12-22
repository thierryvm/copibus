import { haversine, type DayLeg, type DriveStep, type LatLon, type StopTime } from "@copibus/core";

/**
 * Unloading at one quai and loading at another of the same station. The two can be 34 m apart, on
 * both sides of one street (Guillemins, C and D): the place alone cannot tell them apart, and a bus
 * queuing behind quai C stands closer to quai D than its own GPS error. What proves the change is
 * the way driven: unloaded, round the far end of the loop, then back at the other quai.
 */

/** The bus stands at the quai where it unloads: this close, this long. */
const UNLOAD_M = 40;
const UNLOAD_MS = 3_000;
/** Seen this close to the far end of the loop, the bus went round it. */
const APEX_M = 25;
/** The far end must be this far from both quais, or GPS noise could fake it. */
const APEX_CLEAR_M = 40;
/** After the loop: stopped this close to the departure quai, a bus queuing behind another counts. */
const THERE_M = 45;
const THERE_MS = 5_000;

/** The quais of a change, or null when a step is not one. */
export function quaiChange(step: { readonly from: StopTime; readonly to: StopTime }): { from: string; to: string } | null {
  const a = step.from.stop;
  const b = step.to.stop;
  if (a.id === b.id || !a.quai || !b.quai || a.quai === b.quai) return null;
  const sameStation = (a.parent !== null && a.parent === b.parent) || (a.parent_name !== null && a.parent_name === b.parent_name) || a.name === b.name;
  return sameStation ? { from: a.quai, to: b.quai } : null;
}

/** A change of quai to watch: its step, both quais and the far end of the loop between them. */
export interface QuaiRun {
  readonly step: number;
  readonly from: LatLon;
  readonly to: LatLon;
  readonly apex: LatLon;
}

/** The change under way at step `active`, or right after it (a bus ahead of time turns before the clock moves on). */
export function quaiRun<L extends DayLeg>(steps: readonly DriveStep<L>[], active: number, lineOf: (step: DriveStep<L>) => readonly LatLon[] | null): QuaiRun | null {
  const i = steps[active]?.kind === "course" ? active + 1 : active;
  const s = steps[i];
  if (s?.kind !== "transfer" || s.empty || !quaiChange(s)) return null;
  const from: LatLon = [s.from.stop.lat, s.from.stop.lon];
  const to: LatLon = [s.to.stop.lat, s.to.stop.lon];
  let apex: LatLon | null = null;
  let clear = APEX_CLEAR_M;
  for (const p of lineOf(s) ?? []) {
    const d = Math.min(haversine(p, from), haversine(p, to));
    if (d > clear) [apex, clear] = [p, d];
  }
  return apex && { step: i, from, to, apex };
}

export interface QuaiTrack {
  readonly step: number;
  readonly phase: "before" | "unloaded" | "turned" | "there";
}

/** Follows the change from one precise fix to the next; `there` once the bus stands at the departure quai. */
export function trackQuai(prev: QuaiTrack | null, run: QuaiRun, pos: LatLon, stillMs: number): QuaiTrack {
  const phase = prev?.step === run.step ? prev.phase : "before";
  const next = (p: QuaiTrack["phase"]): QuaiTrack => ({ step: run.step, phase: p });
  if (phase === "before") return next(stillMs >= UNLOAD_MS && haversine(pos, run.from) <= UNLOAD_M ? "unloaded" : "before");
  if (phase === "unloaded") return next(haversine(pos, run.apex) <= APEX_M ? "turned" : "unloaded");
  if (phase === "turned") return next(stillMs >= THERE_MS && haversine(pos, run.to) <= THERE_M ? "there" : "turned");
  return next(phase);
}
