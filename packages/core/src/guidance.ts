import { lineLength, spokenDistance } from "./drive.ts";
import { headingAlong, type LatLon } from "./geo.ts";

/**
 * Turn-by-turn guidance: precomputed maneuvers (Valhalla, map-matched on the
 * GTFS shapes or routed for deadheads) turned into short French voice calls.
 * Positions are metres along the leg's own line, the same frame as the GPS
 * projection, so no geometry is needed here.
 */
export interface TurnManeuver {
  /** Valhalla maneuver type. */
  type: number;
  /** Metres along the leg line where the maneuver happens. */
  along: number;
  street: string | null;
  /** Roundabout exit number (type 26 only). */
  exit?: number;
  /** The whole action in the driver's own words, said as is (school U-turns). */
  say?: string;
  /**
   * A driving tip for a hard spot (a tight hairpin), said once, after the
   * maneuver's first call; the second call stays short.
   */
  tip?: string;
}

/** First call: "Dans 300 mètres, …". */
export const TURN_FAR_M = 300;
/** Below this the far call is not worth it any more: the near call follows. */
export const TURN_FAR_MIN_M = 120;
/** Second call, right before the maneuver. */
export const TURN_NEAR_M = 80;
/** A maneuver this far behind (GPS noise) still counts as the current one. */
export const TURN_PASSED_M = 15;
/** Two maneuvers this close are said together: "…, puis …". */
export const TURN_CHAIN_M = 60;

const TURNS: Record<number, string> = {
  9: "tourne légèrement à droite",
  10: "tourne à droite",
  11: "tourne franchement à droite",
  14: "tourne franchement à gauche",
  15: "tourne à gauche",
  16: "tourne légèrement à gauche",
};

const OTHERS: Record<number, string> = {
  // A U-turn the line really makes (maneuverClean keeps type 13 only where the
  // bus comes back on its own way; 12, Valhalla's "U-turn right", stays silent).
  13: "fais demi-tour",
  18: "prends la bretelle à droite",
  19: "prends la bretelle à gauche",
  20: "prends la sortie à droite",
  21: "prends la sortie à gauche",
  23: "garde la droite",
  24: "garde la gauche",
};

/**
 * Not a Valhalla type: a U-turn read from the GTFS shape (see turnaround.ts).
 * Valhalla's own U-turns (12, 13) stay silent: on a map-matched trace they are
 * mostly GPS-shape noise.
 */
export const TURNAROUND = 100;

function ordinal(n: number): string {
  return n === 1 ? "1re" : `${n}e`;
}

/** The action alone, without the street: null for maneuvers the driver need not hear. */
function action(m: TurnManeuver): string | null {
  if (m.type === TURNAROUND) return "fais demi-tour";
  if (m.type === 26) {
    return m.exit && m.exit > 0 ? `au rond-point, prends la ${ordinal(m.exit)} sortie` : "entre dans le rond-point";
  }
  return TURNS[m.type] ?? OTHERS[m.type] ?? null;
}

/** Whether Ève announces this maneuver at all (turns, ramps, forks, roundabouts). */
export function isAnnounced(m: TurnManeuver): boolean {
  return action(m) !== null;
}

/** "tourne à droite sur Rue de Liège", "au rond-point, prends la 2e sortie vers N30". */
export function maneuverPhrase(m: TurnManeuver): string | null {
  if (m.type === TURNAROUND && m.say) return m.say;
  const a = action(m);
  if (!a) return null;
  const street = m.street?.trim();
  if (!street) return a;
  // For a U-turn, `street` names the stop served just before turning back.
  if (m.type === TURNAROUND) return `${a} après l'arrêt ${street}`;
  return `${a}${TURNS[m.type] ? " sur" : " vers"} ${street}`;
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Index of the announced maneuver chained after `i` (within TURN_CHAIN_M), or null. */
function chainedAfter(maneuvers: readonly TurnManeuver[], i: number): number | null {
  const m = maneuvers[i];
  if (!m) return null;
  for (let j = i + 1; j < maneuvers.length; j++) {
    const n = maneuvers[j];
    if (!n || n.along - m.along > TURN_CHAIN_M) return null;
    if (isAnnounced(n)) return j;
  }
  return null;
}

/** Whether maneuver `i` is the one chained after an earlier announced maneuver. */
function chainedBefore(maneuvers: readonly TurnManeuver[], i: number): boolean {
  for (let k = i - 1; k >= 0; k--) {
    const p = maneuvers[k];
    const m = maneuvers[i];
    if (!p || !m || m.along - p.along > TURN_CHAIN_M) return false;
    if (isAnnounced(p)) return chainedAfter(maneuvers, k) === i;
  }
  return false;
}

export interface TurnCall {
  /** Stable per leg: `${index}:far` or `${index}:near`. */
  key: string;
  text: string;
  /** Other keys this call settles (a maneuver chained with "puis" needs no call of its own). */
  covers: readonly string[];
}

/**
 * The call to make now, or null. `maneuvers` must be sorted by `along`;
 * `said` holds the keys already spoken on this leg, so each call is made once.
 * The nearest maneuver wins; a far call is skipped when the bus is already
 * too close for it to help.
 */
export function turnCall(maneuvers: readonly TurnManeuver[], along: number, said: ReadonlySet<string>): TurnCall | null {
  for (let i = 0; i < maneuvers.length; i++) {
    const m = maneuvers[i];
    if (!m) continue;
    const d = m.along - along;
    if (d < -TURN_PASSED_M) continue;
    if (d > TURN_FAR_M) return null;
    const phrase = maneuverPhrase(m);
    if (!phrase) continue;
    if (d <= TURN_NEAR_M) {
      const key = `${i}:near`;
      if (said.has(key)) continue;
      const j = chainedAfter(maneuvers, i);
      const next = j === null ? undefined : maneuvers[j];
      const then = next ? maneuverPhrase(next) : null;
      // The far call carries the tip; when it was skipped, the near call does.
      const tip = m.tip && !said.has(`${i}:far`) ? ` ${m.tip}` : "";
      return {
        key,
        text: `${capitalize(phrase)}${then ? `, puis ${then}` : ""}.${tip}`,
        covers: then && j !== null ? [`${j}:far`, `${j}:near`] : [],
      };
    }
    if (d < TURN_FAR_MIN_M) continue;
    const key = `${i}:far`;
    if (said.has(key)) continue;
    // Close behind another turn: it is called with that one ("…, puis …"), not on its own.
    if (chainedBefore(maneuvers, i)) continue;
    return { key, text: `Dans ${spokenDistance(d)}, ${phrase}.${m.tip ? ` ${m.tip}` : ""}`, covers: [] };
  }
  return null;
}

/** How long Ève needs for a long sentence (s): no turn may come up before it ends. */
const LONG_SENTENCE_S = 10;

/** True when a long sentence started now is over before the next turn has to be called. */
export function clearOfTurns(maneuvers: readonly TurnManeuver[], along: number, speedMs: number): boolean {
  const reach = TURN_NEAR_M + Math.max(0, speedMs) * LONG_SENTENCE_S;
  return !maneuvers.some((m) => isAnnounced(m) && m.along - along >= -TURN_PASSED_M && m.along - along <= reach);
}

const LEFT_TYPES = new Set([14, 15, 16, 19, 21, 24]);
const RIGHT_TYPES = new Set([9, 10, 11, 18, 20, 23]);
/** Below this bend the line goes straight on: no side to check. */
const SIDE_MIN_DEG = 30;
/** Beyond this the line turns back on itself (a U-turn, a coarse shape): no side to trust. */
const SIDE_MAX_DEG = 150;

/**
 * Which way the line itself bends at `along`: "right", "left", or null when it
 * goes straight on, turns back, or is too short to tell. Measured on the line
 * the bus follows (the GTFS shape), from 40 m before to 45 m after the point.
 */
export function lineBend(line: readonly LatLon[], along: number): "right" | "left" | null {
  const total = lineLength(line);
  const before = headingAlong(line, Math.max(0, along - 40), 30);
  const after = headingAlong(line, Math.min(total, along + 15), 30);
  if (before === null || after === null) return null;
  const d = ((after - before + 540) % 360) - 180;
  if (Math.abs(d) < SIDE_MIN_DEG || Math.abs(d) > SIDE_MAX_DEG) return null;
  return d > 0 ? "right" : "left";
}

/**
 * The maneuvers whose side agrees with the line. A turn called "à droite"
 * where the bus's own line clearly bends left comes from a bad map match:
 * Ève says nothing there rather than send the driver the wrong way.
 * Roundabouts and straight-on maneuvers are kept as they are.
 */
export function dropContradictedTurns(line: readonly LatLon[], maneuvers: readonly TurnManeuver[]): TurnManeuver[] {
  if (line.length < 2) return [...maneuvers];
  return maneuvers.filter((m) => {
    const side = LEFT_TYPES.has(m.type) ? "left" : RIGHT_TYPES.has(m.type) ? "right" : null;
    if (!side) return true;
    const bend = lineBend(line, m.along);
    return bend === null || bend === side;
  });
}

/** A maneuver this far ahead is not shown as "the next turn": the driver just follows the line. */
export const TURN_SHOWN_M = 1000;
/** A second maneuver this soon after the next one is shown with it ("puis …"). */
export const TURN_THEN_SHOWN_M = 150;

export type TurnIcon = "left" | "right" | "slight-left" | "slight-right" | "uturn" | "roundabout";

/** A maneuver as the driving screen draws it: an arrow and two or three words. */
export interface TurnSign {
  icon: TurnIcon;
  label: string;
  /** Roundabout exit number, drawn inside the icon. */
  exit?: number;
}

const SIGNS: Record<number, TurnSign> = {
  9: { icon: "slight-right", label: "Légèrement à droite" },
  10: { icon: "right", label: "À droite" },
  11: { icon: "right", label: "Franchement à droite" },
  13: { icon: "uturn", label: "Demi-tour" },
  14: { icon: "left", label: "Franchement à gauche" },
  15: { icon: "left", label: "À gauche" },
  16: { icon: "slight-left", label: "Légèrement à gauche" },
  18: { icon: "slight-right", label: "Bretelle à droite" },
  19: { icon: "slight-left", label: "Bretelle à gauche" },
  20: { icon: "slight-right", label: "Sortie à droite" },
  21: { icon: "slight-left", label: "Sortie à gauche" },
  23: { icon: "slight-right", label: "Garde la droite" },
  24: { icon: "slight-left", label: "Garde la gauche" },
  [TURNAROUND]: { icon: "uturn", label: "Demi-tour" },
};

/** The sign of a maneuver; null for those Ève does not announce either. */
export function turnSign(m: TurnManeuver): TurnSign | null {
  if (m.type === 26) {
    return m.exit && m.exit > 0
      ? { icon: "roundabout", label: `Rond-point, ${ordinal(m.exit)}\u00a0sortie`, exit: m.exit }
      : { icon: "roundabout", label: "Rond-point" };
  }
  return SIGNS[m.type] ?? null;
}

export interface NextTurn {
  sign: TurnSign;
  /** Metres left before the maneuver (0 while the bus is in it). */
  distance: number;
  /** The maneuver right behind it, within TURN_THEN_SHOWN_M. */
  then: TurnSign | null;
}

/** The next announced maneuver ahead, or null when none is left. `maneuvers` must be sorted by `along`. */
export function nextTurn(maneuvers: readonly TurnManeuver[], along: number): NextTurn | null {
  for (let i = 0; i < maneuvers.length; i++) {
    const m = maneuvers[i];
    const sign = m ? turnSign(m) : null;
    if (!m || !sign || m.along - along < -TURN_PASSED_M) continue;
    const after = maneuvers.slice(i + 1).find(isAnnounced);
    return {
      sign,
      distance: Math.max(0, m.along - along),
      then: after && after.along - m.along <= TURN_THEN_SHOWN_M ? turnSign(after) : null,
    };
  }
  return null;
}
