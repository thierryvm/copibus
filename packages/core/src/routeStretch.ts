/**
 * Where a course comes back over its own road.
 *
 * Many courses go up a street and come back down it (Banneux Esplanade, Plein
 * Vent, Ninane, Aywaille Place...). Drawn in one colour, the way there and the
 * way back lie on top of each other and the driver cannot tell which comes
 * first. The map therefore draws only the next stretch in strong blue, up to
 * the point where the route starts to retrace itself, and the rest of the
 * course fainter underneath. Once the bus is past that point, the way back
 * becomes the next stretch in turn.
 */
import { haversine, type LatLon } from "./geo.ts";
import { splitLine } from "./drive.ts";

/** The line is resampled at this step (metres) so that long straight segments are compared too. */
const SAMPLE_M = 10;
/** Two samples closer than this lie on the same road. */
const SAME_ROAD_M = 15;
/** A sample only counts as a return if the matching one is at least this far back along the line. */
const MIN_GAP_M = 150;
/** A real retrace keeps going: a sample this far further on must also be on an earlier part. Rules out a mere crossing. */
const CONFIRM_M = 40;

/** A point of the line that lies on a part of the same line driven earlier. */
export interface Revisit {
  /** Distance along the line (metres) of the returning point. */
  readonly along: number;
  /** Distance along the line of the latest earlier point on the same road. */
  readonly earlier: number;
}

interface Sample {
  readonly p: LatLon;
  readonly along: number;
}

function resample(line: readonly LatLon[]): Sample[] {
  const out: Sample[] = [];
  let walked = 0;
  for (let i = 0; i < line.length; i++) {
    const b = line[i];
    if (!b) continue;
    const a = i > 0 ? line[i - 1] : undefined;
    if (!a) {
      out.push({ p: b, along: 0 });
      continue;
    }
    const seg = haversine(a, b);
    const n = Math.max(1, Math.ceil(seg / SAMPLE_M));
    for (let k = 1; k <= n; k++) {
      const f = k / n;
      out.push({ p: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], along: walked + seg * f });
    }
    walked += seg;
  }
  return out;
}

/**
 * Every point of the line where it comes back over a road it took earlier,
 * in order along the line. Computed once per line (a grid keeps it fast on
 * a phone), then read by {@link nextStretchEnd} as the bus moves.
 */
export function routeRevisits(line: readonly LatLon[]): Revisit[] {
  const samples = resample(line);
  if (samples.length < 2) return [];
  // Grid cells of about 30 m: a match is in the sample's cell or a neighbour.
  const cellLat = 0.0003;
  const cellLon = 0.00045;
  const grid = new Map<string, number[]>();
  const key = (cx: number, cy: number) => `${cx}:${cy}`;
  const raw: (number | null)[] = [];
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i] as Sample;
    const cx = Math.floor(s.p[1] / cellLon);
    const cy = Math.floor(s.p[0] / cellLat);
    let earlier: number | null = null;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const j of grid.get(key(cx + dx, cy + dy)) ?? []) {
          const t = samples[j] as Sample;
          if (s.along - t.along < MIN_GAP_M) continue;
          if (earlier !== null && t.along <= earlier) continue;
          if (haversine(s.p, t.p) <= SAME_ROAD_M) earlier = t.along;
        }
      }
    }
    raw.push(earlier);
    const k = key(cx, cy);
    const cell = grid.get(k);
    if (cell) cell.push(i);
    else grid.set(k, [i]);
  }
  // Keep the returns that go on for a while: a crossing matches a few metres only.
  const out: Revisit[] = [];
  let k = 0;
  for (let i = 0; i < samples.length; i++) {
    const earlier = raw[i];
    if (earlier === null || earlier === undefined) continue;
    const at = (samples[i] as Sample).along;
    if (k < i) k = i;
    while (k < samples.length && (samples[k] as Sample).along < at + CONFIRM_M) k++;
    if (k < samples.length && raw[k] !== null) out.push({ along: at, earlier });
  }
  return out;
}

/**
 * Where the next stretch ends for a bus `fromM` metres along the line: the
 * turning point before the first return over a road still ahead, or null if
 * the rest of the line never comes back on itself.
 */
export function nextStretchEnd(revisits: readonly Revisit[], fromM: number | null): number | null {
  const from = fromM ?? 0;
  for (const r of revisits) {
    if (r.along <= from || r.earlier < from) continue;
    // On a way out and back, the turn lies halfway between the two matching
    // points; on a loop that closes on itself, just before the closing point.
    const cut = Math.max((r.along + r.earlier) / 2, r.along - MIN_GAP_M / 2);
    if (cut > from + SAMPLE_M) return cut;
  }
  return null;
}

/** The line cut in three: driven, next stretch, and what comes after it. */
export interface RouteParts {
  readonly done: LatLon[];
  readonly next: LatLon[];
  readonly later: LatLon[];
}

/** Cuts the line where the bus is (`fromM`) and where the next stretch ends (`endM`). */
export function splitRoute(line: readonly LatLon[], fromM: number | null, endM: number | null): RouteParts {
  const { done, ahead } = splitLine(line, fromM);
  if (endM === null) return { done, next: ahead, later: [] };
  const rest = splitLine(ahead, endM - Math.max(0, fromM ?? 0));
  if (rest.ahead.length < 2) return { done, next: ahead, later: [] };
  return { done, next: rest.done, later: rest.ahead };
}
