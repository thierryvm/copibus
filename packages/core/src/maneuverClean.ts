/**
 * Cleans the turn-by-turn maneuvers of one leg before they ship.
 *
 * Valhalla map-matches the TEC shapes, which are drawn by hand and sometimes
 * cut corners, double back or drive the same street twice. The guidance
 * audit of 19/12/2026 (tools/guidage) found what that does to Ève's calls:
 *
 * - a maneuver placed on the wrong pass of a street the line drives twice
 *   (Banneux, the loop round Place du Village; Remouchamps, N633): Ève said
 *   "à droite sur Place du Village" on the way out instead of on the way in;
 * - a left and a right a few metres apart where the bus drives straight on
 *   (Sprimont, rue Henri Simon / rue de l'Enseignement): the matcher stepped
 *   onto a side street and back;
 * - a turn whose side contradicts the line itself;
 * - U-turns of line 389 read as a heap of turns at the same point;
 * - "tourne à droite" where the road only bears right (Banneux, Esplanade).
 *
 * The line (GTFS shape, or the routed deadhead) is the reference here: the
 * order of the maneuvers is Valhalla's, their side must agree with the line.
 */
import { haversine, headingAlong, pointAlong, type LatLon } from "./geo.ts";
import type { TurnManeuver } from "./guidance.ts";

const RIGHT = new Set([9, 10, 11, 18, 20, 23]);
const LEFT = new Set([14, 15, 16, 19, 21, 24]);
/** Valhalla's U-turn maneuver types; Belgium drives on the right, so a U-turn is to the left (13). */
export const UTURN_TYPES = new Set([12, 13]);
const ROUNDABOUT = 26;

/** A maneuver farther than this from every other pass of the line cannot be moved there. */
const REPASS_MAX_M = 20;
/** Two opposite turns closer than this are one zigzag of the matcher, or one jog. */
const ZIGZAG_M = 30;
/** Below this the line goes straight on. */
const STRAIGHT_DEG = 25;
/** A side is trusted between these bends (beyond, the line turns back on itself). */
const SIDE_MIN_DEG = 30;
const SIDE_MAX_DEG = 150;
/** From this bend on, the line turns back: a U-turn. */
const UTURN_DEG = 150;
/** A roundabout this close to a U-turn is where the bus turns round: no U-turn call. */
const UTURN_RING_M = 60;
/** Turns this close to a U-turn are the matcher's attempts at it. */
const UTURN_SPAN_M = 60;
/** A "tourne" where the line bends less than this is said "légèrement". */
const SOFTEN_DEG = 20;

/**
 * Spots where the map match says the wrong thing and the line cannot tell,
 * checked against the road network by the audit of 19/12/2026 (Overture
 * Maps, OpenStreetMap data): matched by place (within 40 m) and announced
 * street, replaced by what the driver sees.
 */
export const LOCAL_FIXES: readonly {
  readonly at: LatLon;
  readonly street: string;
  readonly type: number;
  readonly to: { readonly type: number; readonly street: string };
  readonly why: string;
}[] = [
  {
    // Banneux, end of Rue de l'Esplanade towards Liège: the bus keeps on along
    // Rue des Fawes (11° to the left); Avenue Nusbaum branches off to the right.
    at: [50.5369, 5.7363],
    street: "Avenue Nusbaum",
    type: 15,
    to: { type: 16, street: "Rue des Fawes" },
    why: "Banneux: Rue des Fawes carries on, Avenue Nusbaum is on the right",
  },
  {
    // Same junction from Liège: Rue de l'Esplanade bears right (11°), Avenue Nusbaum goes left.
    at: [50.5369, 5.7363],
    street: "Rue de l'Esplanade",
    type: 10,
    to: { type: 9, street: "Rue de l'Esplanade" },
    why: "Banneux: Rue de l'Esplanade only bears right, Avenue Nusbaum goes left",
  },
];

export function turnSide(type: number): "right" | "left" | null {
  return RIGHT.has(type) ? "right" : LEFT.has(type) ? "left" : null;
}

function signedDelta(a: number, b: number): number {
  return ((b - a + 540) % 360) - 180;
}

function lengthOf(line: readonly LatLon[]): number {
  let total = 0;
  for (let i = 1; i < line.length; i++) total += haversine(line[i - 1] as LatLon, line[i] as LatLon);
  return total;
}

/** How the line bends from `beforeM` (driving into it) to `afterM` (driving out), in degrees, right positive. */
export function bendBetween(line: readonly LatLon[], beforeM: number, afterM: number, span = 35): number | null {
  const a = headingAlong(line, Math.max(0, beforeM - span), span - 3);
  const b = headingAlong(line, afterM + 3, span - 3);
  if (a === null || b === null) return null;
  return signedDelta(a, b);
}

/** The line resampled every STEP_M metres, for the pass search. */
const STEP_M = 2;
function resample(line: readonly LatLon[], total: number): LatLon[] {
  const out: LatLon[] = [];
  for (let s = 0; s <= total; s += STEP_M) {
    const p = pointAlong(line, s);
    if (p) out.push(p);
  }
  return out;
}

/** Every pass of the line within REPASS_MAX_M of `p`: the closest point of each pass, as a position along the line. */
function passesNear(samples: readonly LatLon[], p: LatLon): number[] {
  const out: number[] = [];
  let best: { s: number; d: number } | null = null;
  for (let i = 0; i < samples.length; i++) {
    const d = haversine(p, samples[i] as LatLon);
    if (d <= REPASS_MAX_M) {
      if (!best || d < best.d) best = { s: i * STEP_M, d };
    } else if (best) {
      out.push(best.s);
      best = null;
    }
  }
  if (best) out.push(best.s);
  return out;
}

/** How well a maneuver fits the line at `along`: its side against the line's own bend there. */
function sideFit(line: readonly LatLon[], m: TurnManeuver, along: number): number {
  const side = turnSide(m.type);
  if (!side) return 0;
  const bend = bendBetween(line, along, along, 25);
  if (bend === null || Math.abs(bend) < 15) return 0;
  return (bend > 0 ? "right" : "left") === side ? 1 : -1;
}

/**
 * Puts each maneuver on the pass of the line that keeps the driving order and
 * agrees best with the line's bends. A street driven twice (Banneux: up and
 * back down round Place du Village) offers two passes; the projection of the
 * build sometimes took the wrong one, which reversed the calls there.
 */
function placeOnPasses(line: readonly LatLon[], maneuvers: readonly TurnManeuver[], total: number): { list: TurnManeuver[]; changes: string[] } {
  const samples = resample(line, total);
  // Only a maneuver out of order with another one may move: the others stay put.
  const inversion = maneuvers.map((m, i) => maneuvers.some((o, j) => (j < i && o.along > m.along + 3) || (j > i && o.along + 3 < m.along)));
  const cands = maneuvers.map((m, i) => {
    const p = inversion[i] ? pointAlong(line, m.along) : null;
    const passes = p ? passesNear(samples, p) : [];
    // the shipped position is always a candidate, slightly preferred
    const all = new Map<number, number>();
    all.set(m.along, sideFit(line, m, m.along) + 0.1);
    for (const s of passes) if (Math.abs(s - m.along) > 25) all.set(s, sideFit(line, m, s));
    return [...all].map(([along, score]) => ({ along, score }));
  });
  // DP over maneuvers: best total score with non-decreasing positions; a maneuver may be dropped (-0.5).
  type State = { score: number; along: number; prev: State | null; pick: number | null; idx: number };
  let states: State[] = [{ score: 0, along: -Infinity, prev: null, pick: null, idx: -1 }];
  maneuvers.forEach((_, i) => {
    const next: State[] = [];
    for (const st of states) {
      next.push({ score: st.score - 0.5, along: st.along, prev: st, pick: null, idx: i });
      for (const c of cands[i] ?? []) {
        if (c.along + 3 < st.along) continue;
        next.push({ score: st.score + 1 + c.score, along: Math.max(st.along, c.along), prev: st, pick: c.along, idx: i });
      }
    }
    // keep, per position, the best state; bound the frontier
    next.sort((a, b) => b.score - a.score || a.along - b.along);
    const kept: State[] = [];
    for (const st of next) {
      if (kept.some((k) => k.score >= st.score && k.along <= st.along)) continue;
      kept.push(st);
      if (kept.length >= 24) break;
    }
    states = kept;
  });
  let best = states[0] as State;
  for (const st of states) if (st.score > best.score) best = st;
  const picks = new Array<number | null>(maneuvers.length).fill(null);
  for (let st: State | null = best; st && st.idx >= 0; st = st.prev) picks[st.idx] = st.pick;
  const list: TurnManeuver[] = [];
  const changes: string[] = [];
  maneuvers.forEach((m, i) => {
    const at = picks[i];
    const label = `type ${m.type} ${m.street ?? ""}`.trim();
    if (at === null || at === undefined) {
      changes.push(`dropped ${label} @${m.along} (${where(line, m.along)}): no pass of the line fits the driving order`);
    } else if (at !== m.along) {
      changes.push(`moved ${label} @${m.along} -> @${Math.round(at)} (${where(line, m.along)}): it belongs to the other pass`);
      list.push({ ...m, along: Math.round(at) });
    } else list.push(m);
  });
  list.sort((a, b) => a.along - b.along);
  return { list, changes };
}

/** Positions where the line turns back on itself (a U-turn), each the sharpest point of its reversal. */
/**
 * True when the bus comes back on its own way at `along`. A hairpin bend turns
 * back too, but the road after it runs apart from the road before.
 */
function retracesAt(line: readonly LatLon[], along: number): boolean {
  // Checked at 40 and 80 m: a very sharp corner (150°) still looks like a
  // U-turn at 40 m, not at 80.
  const apart = (d: number) => {
    const a = pointAlong(line, along - d);
    const b = pointAlong(line, along + d);
    return a !== null && b !== null ? haversine(a, b) : Infinity;
  };
  return apart(40) < 25 && apart(80) < 30;
}

export function uTurnsOf(line: readonly LatLon[]): number[] {
  const total = lengthOf(line);
  const out: number[] = [];
  // Each run of positions where the line reverses; the U-turn is where the way
  // out and the way back meet (the run's turning point).
  let run: number[] = [];
  const close = () => {
    if (run.length === 0) return;
    let best = run[0] as number;
    let bestD = Infinity;
    for (const s of run) {
      const a = pointAlong(line, s - 40);
      const b = pointAlong(line, s + 40);
      const d = a && b ? haversine(a, b) : Infinity;
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    if (retracesAt(line, best)) out.push(best);
    run = [];
  };
  for (let s = 30; s <= total - 30; s += 5) {
    const bend = bendBetween(line, s, s, 30);
    if (bend !== null && Math.abs(bend) >= UTURN_DEG) run.push(s);
    else close();
  }
  close();
  return out;
}

export interface CleanResult {
  readonly maneuvers: TurnManeuver[];
  /** One line per change, for the build log and the audit report. */
  readonly changes: string[];
}

const where = (line: readonly LatLon[], along: number): string => {
  const p = pointAlong(line, along);
  return p ? `${p[0].toFixed(5)},${p[1].toFixed(5)}` : "?";
};

/**
 * Cleans the maneuvers of one leg. `maneuvers` must be in driving order (the
 * order Valhalla gave them), even where their `along` disagrees; the result
 * is sorted by `along`.
 */
export function cleanManeuvers(
  line: readonly LatLon[],
  maneuvers: readonly TurnManeuver[],
  /** Look for U-turns of the line (TEC shapes). A routed deadhead never makes one. */
  options: { readonly uTurns?: boolean } = {},
): CleanResult {
  const changes: string[] = [];
  const total = lengthOf(line);
  const label = (m: TurnManeuver) => `type ${m.type} ${m.street ?? ""}`.trim();

  // 1. Each maneuver on the right pass of the line, in driving order.
  const placed = placeOnPasses(line, maneuvers, total);
  let list = placed.list;
  changes.push(...placed.changes);

  // 2. U-turns of the line: one "demi-tour" call instead of the matcher's turns.
  for (const u of options.uTurns === false ? [] : uTurnsOf(line)) {
    if (list.some((m) => m.type === ROUNDABOUT && Math.abs(m.along - u) <= UTURN_RING_M)) continue;
    const around = list.filter((m) => (turnSide(m.type) || UTURN_TYPES.has(m.type)) && Math.abs(m.along - u) <= UTURN_SPAN_M);
    // Already cleaned: the U-turn is there, alone.
    if (around.length === 1 && around[0]?.type === 13 && Math.abs(around[0].along - u) <= 15) continue;
    list = list.filter((m) => !around.includes(m));
    list.push({ type: 13, along: Math.round(u), street: null });
    changes.push(`U-turn @${Math.round(u)} (${where(line, u)}): "demi-tour"${around.length ? ` replaces ${around.map(label).join(", ")}` : ""}`);
  }
  list.sort((a, b) => a.along - b.along);

  // Valhalla calls a very sharp turn a U-turn (Sprimont: from Rue Fond Leval
  // onto Rue Joseph Potier). A U-turn is only one where the bus comes back on
  // its own way; any other is a sharp turn to that side.
  list = list.map((m) => {
    if (!UTURN_TYPES.has(m.type)) return m;
    if (retracesAt(line, m.along)) return m.type === 13 ? m : { ...m, type: 13 };
    const sharp = m.type === 12 ? 11 : 14;
    changes.push(`type ${m.type} @${m.along} (${where(line, m.along)}) is a sharp turn, not a U-turn: type ${sharp}`);
    return { ...m, type: sharp };
  });

  // 3. The same turn twice at one spot (a street name per way): keep the named one.
  list = list.filter((m, i) => {
    const side = turnSide(m.type);
    if (!side) return true;
    const twin = list.find((o, j) => j !== i && turnSide(o.type) === side && Math.abs(o.along - m.along) <= 3);
    if (!twin) return true;
    const mine = list.indexOf(twin) > i;
    const better = m.street ? (twin.street ? mine : true) : twin.street ? false : mine;
    if (!better) changes.push(`dropped duplicate ${label(m)} @${m.along}`);
    return better;
  });

  // 4. Zigzags: a left and a right a few metres apart.
  for (let changed = true; changed; ) {
    changed = false;
    const turns = list.filter((m) => turnSide(m.type));
    for (let k = 0; k + 1 < turns.length; k++) {
      const a = turns[k] as TurnManeuver;
      const b = turns[k + 1] as TurnManeuver;
      if (b.along - a.along > ZIGZAG_M || turnSide(a.type) === turnSide(b.type)) continue;
      // A real jog (Aywaille: right onto Place Joseph Thiry, left onto the N30
      // 30 m on) shows on the line at each turn; the matcher's zigzag does not.
      const bendA = bendBetween(line, a.along, a.along, 25);
      const bendB = bendBetween(line, b.along, b.along, 25);
      if (bendA === null || bendB === null) continue;
      const fits = (m: TurnManeuver, bend: number) => Math.abs(bend) >= STRAIGHT_DEG && turnSide(m.type) === (bend > 0 ? "right" : "left");
      if (fits(a, bendA) && fits(b, bendB)) continue;
      if (Math.abs(bendA) < STRAIGHT_DEG && Math.abs(bendB) < STRAIGHT_DEG) {
        list = list.filter((m) => m !== a && m !== b);
        changes.push(`zigzag @${a.along}/${b.along} (${where(line, a.along)}): ${label(a)} + ${label(b)} dropped, the line goes straight on (${Math.round(bendA)}°, ${Math.round(bendB)}°)`);
      } else {
        const wrong = fits(a, bendA) ? b : fits(b, bendB) ? a : Math.abs(bendA) < Math.abs(bendB) ? a : b;
        list = list.filter((m) => m !== wrong);
        changes.push(`zigzag @${a.along}/${b.along} (${where(line, a.along)}): ${label(wrong)} dropped, the line does not turn that way (${Math.round(bendA)}°, ${Math.round(bendB)}°)`);
      }
      changed = true;
      break;
    }
  }

  // Known spots first: the line itself is misleading there.
  list = list.map((m) => {
    const p = pointAlong(line, m.along);
    const fix = p ? LOCAL_FIXES.find((f) => f.type === m.type && f.street === m.street && haversine(f.at, p) <= 40) : undefined;
    if (!fix) return m;
    changes.push(`fixed ${label(m)} @${m.along}: ${fix.why}`);
    return { ...m, type: fix.to.type, street: fix.to.street, fixed: true } as TurnManeuver;
  });

  // 5. A side the line clearly contradicts; 6. "tourne" where the road only bears.
  const out: TurnManeuver[] = [];
  for (const m of list) {
    if ((m as { fixed?: boolean }).fixed) {
      out.push(m.exit !== undefined ? { type: m.type, along: m.along, street: m.street, exit: m.exit } : { type: m.type, along: m.along, street: m.street });
      continue;
    }
    const side = turnSide(m.type);
    const bend = side ? bendBetween(line, m.along, m.along, 40) : null;
    if (side && bend !== null && Math.abs(bend) >= SIDE_MIN_DEG && Math.abs(bend) <= SIDE_MAX_DEG && (bend > 0 ? "right" : "left") !== side) {
      changes.push(`dropped ${label(m)} @${m.along} (${where(line, m.along)}): the line bends ${bend > 0 ? "right" : "left"} (${Math.round(bend)}°)`);
      continue;
    }
    if (bend !== null && Math.abs(bend) < SOFTEN_DEG && (m.type === 10 || m.type === 15)) {
      const soft = m.type === 10 ? 9 : 16;
      changes.push(`softened ${label(m)} @${m.along} (${where(line, m.along)}) to type ${soft}: the road bears ${Math.round(bend)}°`);
      out.push({ ...m, type: soft });
      continue;
    }
    out.push(m);
  }
  return { maneuvers: out, changes };
}
