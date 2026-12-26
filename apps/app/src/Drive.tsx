import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowUp, ArrowLeft, Clock, Flag, MapPinOff, MessageCircle, Route, RotateCw, TriangleAlert, Volume2, VolumeX, Warehouse, X } from "lucide-react";
import { Map as MapLibre, setWorkerUrl, type ExpressionSpecification, type GeoJSONSource } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { SIM_SPEED, nextSimSpeed, simSeconds, withSpeed, type SimClock } from "./simClock.ts";
import {
  BANNEUX_DEPOT,
  HOLD_MAX_S,
  SPRIMONT_DEPOT,
  depotLabel,
  OFF_ROUTE_M,
  type Punctuality,
  DEPARTURE_NUDGES_S,
  departureNudge,
  layover,
  emptyRunArrival,
  haversine,
  punctuality,
  punctualityLabel,
  scheduleDelay,
  spokenPunctuality,
  decodePolyline,
  depotVisits,
  distanceToStop,
  driveSteps,
  nearRoute,
  formatDistance,
  CONNECTION_SOON_S,
  LIVE_MAP_LINES,
  connectionAnswer,
  connectionLabel,
  connectionSentence,
  connectionStopIndex,
  connectionRoleLabel,
  connectionState,
  connectionVerdict,
  connectionBusLabel,
  dayConnections,
  busWay,
  mapBuses,
  nextConnection,
  tripKey,
  partnerBus,
  partnerTrip,
  formatClock,
  headingAlong,
  nextStopIndex,
  approachDistance,
  isApproaching,
  pointAlong,
  forwardNextStop,
  dropContradictedTurns,
  courseTurnarounds,
  withTurnarounds,
  lineLength,
  turnCall,
  FORECAST_S,
  pauseFitsAt,
  pauseForecast,
  pauseLeft,
  pauseSaidAt,
  secondsToTerminus,
  nextTurn,
  stepAt,
  activeStep,
  stopLabel,
  stopsAlong,
  spokenDistance,
  routeRevisits,
  nextStretchEnd,
  splitRoad,
  fixCovers,
  fixPath,
  lineAsRoad,
  postedLimitAt,
  splitRoute,
  streetViewUrl,
  type DayLeg,
  type DriveStep,
  type Depot,
  type DutyEntry,
  type LatLon,
  type StopTime,
  type Connection,
  type TurnManeuver,
  type Turnaround,
  displayStopName,
  alertCourseSentence,
  alertLabel,
  alertWorthSaying,
  detourEnterSentence,
  detourZoneAt,
  detourZones,
  DETOUR_EXIT_SENTENCE,
  type DetourZone,
  driveMood,
  chatLine,
  chatMoment,
} from "@copibus/core";
import { useConfirm } from "./Confirm.tsx";
import { BLIND_HOLD_MS, backToGuidance, placeOnLine, regainsCourse } from "./drivePeek.ts";
import { pauseSentence, restLine, shortDestination, stepBrief, turnaroundBriefing } from "./driveBrief.ts";
import { quaiChange, quaiRun, trackQuai, type QuaiRun, type QuaiTrack } from "./quaiChange.ts";
import { arrivedAt, followedStep, movesOn, pullsIn, standing, type Standing } from "./driveChain.ts";
import { useBackGesture, type DriveProgress } from "./driveSession.ts";
import { TurnBanner } from "./TurnBanner.tsx";
import { ScreenOffWarning, useWakeLock } from "./ScreenOn.tsx";
import { EVERY_STOP_KEY, LIVE_BUSES_KEY, SPEED_NOTICE_KEY, readFlag, readPresence, useFlag, writeFlag } from "./settings.ts";
import { mapIsDark, useMapTheme } from "./mapTheme.ts";
import { MapThemeChoice } from "./MapThemeChoice.tsx";
import { ASK_WAIT_MS, ANSWER_SHOWN_MS } from "./EveAnswer.tsx";
import { BADGE_RATIO, addMapBusLayers, drawMapBuses, lineBadgeImage } from "./liveBusLayer.ts";
import { setVoiceContext } from "./voiceLog.ts";
import { EveAvatar, hushEve, lastSpokeAt, prepareLine, sayAfter as say, sayNow, smile as withSmile, useEveSpeaking, wakeEve } from "./Mascot.tsx";
import { useLiveBuses, usePartnerLines } from "./live.ts";
import { useRoads } from "./roads.ts";
import { SpeedNotice, SpeedPickCard, SpeedSign } from "./SpeedSign.tsx";
import { removeSpeedFix, reportSpeed, useSpeedFixes, useSpeeds } from "./speeds.ts";
import { useAlerts } from "./alerts.ts";
import { courseNotices } from "./TecNotice.tsx";
import { secondsSinceMidnight, wallClock } from "./clock.ts";
import { STYLE_DAY, STYLE_NIGHT } from "./prefetch.ts";
import { prepareLabel, usePrepareDay } from "./PrepareDay.tsx";
import { warmVoice } from "./cloudVoice.ts";
import { GPS_LOST_TIMING, OFF_ROUTE_TIMING, OPEN_LATCH, stepLatch, type Latch } from "./voiceLatch.ts";

// The map worker is served from our own origin (CSP worker-src 'self').
setWorkerUrl(workerUrl);

/** Above this (m/s) the bus is rolling. */
const ROLLING_MS = 1.5;
/** Standing still this long, the bus is at rest: longer than most stops and lights. */
const REST_MS = 12_000;
/** Past this many characters (the school run's warnings), Ève's line takes the whole width, or it pushes the buttons off the screen. */
const LONG_LINE = 140;

/** A strong blue with a white edge stands out on both backgrounds. */
const ROUTE_COLOR = "#1660ff";
const DONE_COLOR = "#8a94a6";
/** What comes after the next stretch (the way back on the same road): pale and dashed, under the strong blue. */
const LATER_COLOR = "#8fb0ff";
const START_COLOR = "#16a34a";
const END_COLOR = "#dc2626";
/** The depot: where the day starts, pauses and ends. */
const DEPOT_COLOR = "#f59e0b";

/** A white chevron pointing east, drawn on a canvas: MapLibre turns it along the line. */
function arrowImage(): ImageData | null {
  const size = 32;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext("2d");
  if (!g) return null;
  g.strokeStyle = "#ffffff";
  g.lineWidth = 5;
  g.lineCap = "round";
  g.lineJoin = "round";
  g.beginPath();
  g.moveTo(11, 8);
  g.lineTo(21, 16);
  g.lineTo(11, 24);
  g.stroke();
  return g.getImageData(0, 0, size, size);
}

/** How often the place of the bus on its course is kept, in case the app is closed. */
const PROGRESS_MS = 10_000;
/** Off the route this long, the driver is offered another course. */
const LONG_OFF_MS = 60_000;
/** How long the map may take to show before the screen says it is unavailable. */
const MAP_WAIT_MS = 3_000;
/** A course counts as joined late only this long after its departure (seconds). */
const JOIN_GRACE_S = 120;
/** Within this distance of a course's first stop, the bus counts as in place. */
const AT_START_M = 150;

/** Leaving the first stop: at least this far past it, and more than the GPS error. */
const DEPARTED_M = 50;
/** How long Ève holds a connection's first words for the colleague's live position. */
const LIVE_WAIT_MS = 8_000;

/** Ève's answer takes about ten seconds: not started with a turn this close. */
const ANSWER_CLEAR_M = 250;
/** Held that long by a turn (a red light before it), the answer is said anyway. */
const ANSWER_HELD_MS = 15_000;

/** Beyond this GPS accuracy (metres) a fix is only shown: phones outdoors give 5 to 15 m, Wi-Fi or a PC 50 m and more. */
const POOR_ACCURACY_M = 30;
/** A fix older than this (screen locked, GPS lost) no longer places the bus: nothing is announced from it. */
const STALE_FIX_MS = 10_000;

/** One found course of the day, with what the driver sees on the bus front. */
export interface DriveLeg extends DayLeg {
  readonly route: { readonly shortName: string; readonly color: string; readonly textColor: string } | null;
  readonly headsign: string;
  /** The sheet's remark for this course (a connection to give, a trap), said by Ève. */
  readonly note?: string | undefined;
  /** Film and route mention to set on the bus front, from the sheet ("Girouette 408, Liège Guillemins via Banneux"). */
  readonly front?: string | null | undefined;
  /** Connections of the sheet for this course: shown and said as the bus nears their stop. */
  readonly connections?: readonly Connection[] | undefined;
  /** Where the course's precomputed turns live in maneuvers.json (GTFS route id and pattern index). */
  readonly turns?: { readonly routeId: string; readonly pattern: number } | undefined;
  /** U-turns of the course, read from the GTFS shape (school spurs); set by Drive. */
  readonly turnarounds?: readonly Turnaround[] | undefined;
  /** GTFS trip id, to tie TEC notices (a cancelled trip) to this very course. */
  readonly tripId?: string | undefined;
}

interface Fix {
  readonly pos: LatLon;
  readonly accuracy: number;
  /** Compass heading from the GPS when moving, else null. */
  readonly heading: number | null;
  /** Ground speed from the GPS (m/s), when it gives one. */
  readonly speed: number | null;
  /** Projection on the current course line, for the step it was computed for. */
  readonly step: number;
  readonly along: number | null;
  readonly off: number | null;
  /** When the fix was received (ms since epoch). */
  readonly time: number;
  /** How long the bus had been standing still (ms). */
  readonly stillMs: number;
}

type GpsState = "waiting" | "ok" | "denied" | "unavailable";


/** Weekday and date of a service day, for a drive opened ahead of time. */
const dayLabel = new Intl.DateTimeFormat("fr-BE", { weekday: "long", day: "numeric", month: "long" });
const ymdDate = (ymd: string) => new Date(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8));

/** "dans 25 min", "dans 2 h 05" (never split over two lines), or the day when it is not today. */
function untilLabel(seconds: number, ymd: string, todayYmd: string): string {
  if (ymd !== todayYmd) return dayLabel.format(ymdDate(ymd));
  const min = Math.max(0, Math.round(seconds / 60));
  if (min < 60) return `dans\u00a0${min}\u00a0min`;
  return `dans\u00a0${Math.floor(min / 60)}\u00a0h\u00a0${String(min % 60).padStart(2, "0")}`;
}

const localYmd = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
};

// Times stay written "06:51" on screen; spokenText says them "6 heures 51".
const spokenClock = (sec: number): string => formatClock(sec);

/** Position along the line the timetable puts the bus at, for the simulation. */
function timetableAlong(stops: readonly StopTime[], alongs: readonly number[], nowSec: number): number | null {
  for (let i = 0; i < stops.length; i++) {
    const s = stops[i];
    const a = alongs[i];
    if (!s || a === undefined) continue;
    if (nowSec < s.arrival) {
      const prev = stops[i - 1];
      const pa = alongs[i - 1];
      if (!prev || pa === undefined) return a;
      const span = s.arrival - prev.departure;
      const f = span > 0 ? (nowSec - prev.departure) / span : 1;
      return pa + (a - pa) * Math.min(1, Math.max(0, f));
    }
    if (nowSec <= s.departure) return a;
  }
  const last = alongs[alongs.length - 1];
  return last ?? null;
}

function modeOf(step: DriveStep<DriveLeg>, atTerminus: boolean): { label: string; tone: "line" | "empty" | "pause" } {
  if (step.kind === "course") return atTerminus ? { label: "Terminus", tone: "pause" } : { label: "En ligne", tone: "line" };
  if (step.kind === "depot") return { label: step.phase === "prise" ? "Prise de service" : "Coupure au dépôt", tone: "pause" };
  if (step.kind === "transfer") {
    if (step.role === "out") return { label: "À vide · sortie du dépôt", tone: "empty" };
    if (step.role === "in") return { label: "À vide · retour au dépôt", tone: "empty" };
    if (quaiChange(step)) return { label: "Changement de quai", tone: "pause" };
    return step.empty ? { label: "À vide · pas de voyageurs", tone: "empty" } : { label: "Coupure au terminus", tone: "pause" };
  }
  return { label: "Fin de service", tone: "pause" };
}

/** One empty run computed ahead of time (Valhalla, bus profile), keyed "fromStopId>toStopId". */
export interface Deadhead {
  readonly status: string;
  readonly note: string | null;
  readonly line: readonly LatLon[];
  /** Turns along `line` (metres), for Ève's turn-by-turn calls. */
  readonly maneuvers: readonly TurnManeuver[];
}

/** Keeps only well-formed maneuvers from a downloaded file. */
function parseTurns(raw: unknown): TurnManeuver[] {
  if (!Array.isArray(raw)) return [];
  const out: TurnManeuver[] = [];
  for (const item of raw as unknown[]) {
    if (typeof item !== "object" || item === null) continue;
    const m = item as { type?: unknown; along?: unknown; street?: unknown; exit?: unknown; tip?: unknown };
    if (typeof m.type !== "number" || typeof m.along !== "number" || !Number.isFinite(m.along)) continue;
    if (m.street !== null && m.street !== undefined && typeof m.street !== "string") continue;
    const street = typeof m.street === "string" ? m.street : null;
    out.push({
      type: m.type,
      along: m.along,
      street,
      ...(typeof m.exit === "number" ? { exit: m.exit } : {}),
      // A short driving tip for a hard spot (deadheads.json); anything else is ignored.
      ...(typeof m.tip === "string" && m.tip.length > 0 && m.tip.length <= 400 ? { tip: m.tip } : {}),
    });
  }
  // turnCall walks them in order along the line.
  return out.sort((a, b) => a.along - b.along);
}

/**
 * The road of a step: a course follows its GTFS line; an empty run follows its bus-profile route, so
 * its turns are matched with the same care (hint, heading, plausible reach).
 */
function guideLine(step: DriveStep<DriveLeg> | undefined, deadheads: ReadonlyMap<string, Deadhead>): readonly LatLon[] | null {
  if (step?.kind === "course") return step.leg.line;
  if (step?.kind === "transfer") return deadheads.get(`${step.from.stop.id}>${step.to.stop.id}`)?.line ?? null;
  return null;
}

/** A course's turns: Valhalla's precomputed ones plus the U-turns of its school spurs. */
function legTurns(leg: DriveLeg, maneuvers: ReadonlyMap<string, readonly TurnManeuver[]>): readonly TurnManeuver[] | undefined {
  const raw = leg.turns ? maneuvers.get(`${leg.turns.routeId}:${leg.turns.pattern}`) : undefined;
  // A turn whose side the bus's own line contradicts is left unsaid: silence beats "à droite" for a left.
  const base = raw ? dropContradictedTurns(leg.line, raw) : undefined;
  if (!leg.turnarounds?.length) return base;
  return withTurnarounds(base, leg.turnarounds, displayStopName);
}

/** About half of what a bus drives between two GPS fixes: a stop is announced that much after its distance is reached. */
const FIX_STEP_M = 7;

/** « Prochain arrêt : …, dans 200 mètres. » One wording for the line fetched ahead and the line said. */
function stopSentence(last: boolean, name: string, metres: number | null): string {
  return `${last ? "Terminus" : "Prochain arrêt"} : ${displayStopName(name)}${metres !== null && metres >= 100 ? `, dans ${spokenDistance(metres)}` : ""}.`;
}

/** The courses' turns, keyed "routeId:pattern"; missing or unreadable, Ève keeps quiet about turns. */
function useManeuvers(): ReadonlyMap<string, readonly TurnManeuver[]> {
  const [map, setMap] = useState<ReadonlyMap<string, readonly TurnManeuver[]>>(new Map());
  useEffect(() => {
    let alive = true;
    fetch("/data/maneuvers.json")
      .then((r) => (r.ok ? (r.json() as Promise<unknown>) : null))
      .then((data) => {
        if (!alive || typeof data !== "object" || data === null) return;
        const lines = (data as { lines?: unknown }).lines;
        if (typeof lines !== "object" || lines === null) return;
        const out = new Map<string, readonly TurnManeuver[]>();
        for (const [routeId, patterns] of Object.entries(lines as Record<string, unknown>)) {
          if (typeof patterns !== "object" || patterns === null) continue;
          for (const [pattern, value] of Object.entries(patterns as Record<string, unknown>)) {
            if (typeof value !== "object" || value === null) continue;
            const turns = parseTurns((value as { maneuvers?: unknown }).maneuvers);
            if (turns.length > 0) out.set(`${routeId}:${pattern}`, turns);
          }
        }
        setMap(out);
      })
      .catch(() => {
        // Offline before the first visit: no turn calls until the file is cached.
      });
    return () => {
      alive = false;
    };
  }, []);
  return map;
}

/** The day's empty-run routes; missing or unreadable, the map draws a straight line. */
function useDeadheads(): ReadonlyMap<string, Deadhead> {
  const [map, setMap] = useState<ReadonlyMap<string, Deadhead>>(new Map());
  useEffect(() => {
    let alive = true;
    fetch("/data/deadheads.json")
      .then((r) => (r.ok ? (r.json() as Promise<unknown>) : null))
      .then((data) => {
        if (!alive || typeof data !== "object" || data === null) return;
        const raw = (data as { deadheads?: unknown }).deadheads;
        if (typeof raw !== "object" || raw === null) return;
        const out = new Map<string, Deadhead>();
        for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
          const v = value as { status?: unknown; note?: unknown; polyline?: unknown; maneuvers?: unknown };
          if (typeof v.polyline !== "string") continue;
          out.set(key, {
            status: typeof v.status === "string" ? v.status : "unknown",
            note: typeof v.note === "string" ? v.note : null,
            line: decodePolyline(v.polyline, 6),
            maneuvers: parseTurns(v.maneuvers),
          });
        }
        setMap(out);
      })
      .catch(() => {
        // Offline before the first visit: straight lines until the file is cached.
      });
    return () => {
      alive = false;
    };
  }, []);
  return map;
}

/** The few GeoJSON shapes this screen draws (the full types are not a direct dependency). */
type Geometry = { type: "LineString"; coordinates: [number, number][] } | { type: "Point"; coordinates: [number, number] };
interface Feature {
  type: "Feature";
  properties: Record<string, string | number | boolean>;
  geometry: Geometry;
}
/** What Ève says when a step begins, repeated on demand; on screen, `restLine` keeps the short form. */
/**
 * `liveNowSec`: the clock, only once the bus is confirmed at the terminus (GPS
 * or simulation); then the pause is the time really left. Without it, Ève
 * gives the pause the timetable plans. `pauseSaid`: already told on arrival, not again.
 * `waiting`: the pause is under way, `liveNowSec` gives what is left of it.
 */
function stepSentence(step: DriveStep<DriveLeg>, next?: DriveStep<DriveLeg>, liveNowSec?: number, pauseSaid = false, waiting = false): string {
  if (step.kind === "depot") {
    const leave = spokenClock(step.end);
    if (step.phase === "coupure") return `Coupure au dépôt. Reprise du bus à ${leave}.`;
    const to = next?.kind === "transfer" ? ` puis descends à vide jusqu'à ${displayStopName(next.to.stop.name)}` : "";
    return `Prise de service. Va chercher ton bus au ${depotLabel(step.at.stop).replace("Dépôt", "dépôt")}${to}. Départ du dépôt à ${leave}.`;
  }
  if (step.kind === "course") {
    const first = step.leg.stops[0];
    const line = step.leg.route ? `ligne ${step.leg.route.shortName}, ` : "";
    const note = step.leg.note ? ` ${step.leg.note}` : "";
    const uturns = turnaroundBriefing(step.leg.turnarounds);
    const front = step.leg.front ? ` ${step.leg.front}.` : "";
    return `Course ${step.leg.course}, ${line}direction ${displayStopName(step.leg.headsign)}.${front}${first ? ` Départ de ${displayStopName(first.stop.name)} à ${spokenClock(first.departure)}.` : ""}${uturns}${note}`;
  }
  if (step.kind === "transfer") {
    if (step.role === "out") return `Sortie du dépôt, à vide, vers ${displayStopName(step.to.stop.name)}. Départ à ${spokenClock(step.to.departure)}.`;
    if (step.role === "in") return "Retour au dépôt à vide.";
    const quai = quaiChange(step);
    // At the terminus, how long until the next departure: from the clock once the
    // arrival is confirmed (a late arrival leaves less), otherwise as planned.
    const rest = pauseSaid ? "" : ` ${pauseSentence(step, liveNowSec, waiting)}`;
    if (quai) return `Dépose au quai ${quai.from}, puis va au quai ${quai.to}. Départ à ${spokenClock(step.to.departure)}.${rest}`;
    return step.empty
      ? `Haut le pied, sans voyageurs, vers ${displayStopName(step.to.stop.name)}. Départ à ${spokenClock(step.to.departure)}.`
      : `Coupure. Prochain départ à ${spokenClock(step.to.departure)}, de ${displayStopName(step.to.stop.name)}.${rest}`;
  }
  const stop = step.at?.stop;
  return stop && (stop.id === BANNEUX_DEPOT.id || stop.id === SPRIMONT_DEPOT.id)
    ? `Fin de service. Ramène le bus au ${depotLabel(stop).replace("Dépôt", "dépôt")}. Bon retour.`
    : "Fin de service. Bon retour.";
}

const featureCollection = (features: Feature[]) => ({ type: "FeatureCollection" as const, features });
const lonLat = (p: LatLon): [number, number] => [p[1], p[0]];

export default function Drive({
  legs: sheetLegs,
  entries,
  ymd,
  service,
  depot,
  startAt,
  prepareSlot,
  simulate = false,
  resume = null,
  onProgress,
  onClose,
}: {
  legs: readonly DriveLeg[];
  /** The duty sheet's lines, to place the depot (taking up service, breaks, end of day). */
  entries: readonly DutyEntry[];
  ymd: string;
  service: string;
  /** The depot the version starts from, for a sheet line that just says "Dépôt". */
  depot?: Depot | undefined;
  /** Step to open on ("Guider à partir d'ici"); otherwise the clock decides. */
  startAt?: number;
  /** Where the day's offline preparation is saved (same as on the day screen). */
  prepareSlot: string;
  /** Discovery: open already simulating the whole day from its first step, GPS off. */
  simulate?: boolean;
  /** The drive goes on after iOS closed the app: where it was, and whether it opened without a touch. */
  resume?: { readonly progress: DriveProgress | null; readonly alone: boolean } | null;
  /** Called every few seconds on the road, so that a reload can go on from there. */
  onProgress?: ((progress: DriveProgress) => void) | undefined;
  onClose: () => void;
}) {
  // School spurs (line 389): the U-turns read from the GTFS shape, said with the turns and in the course briefing.
  const legs = useMemo(
    () => sheetLegs.map((l): DriveLeg => ({ ...l, turnarounds: courseTurnarounds(l.line, l.stops, stopsAlong(l.line, l.stops)) })),
    [sheetLegs],
  );
  // Each depot line of the sheet names its own depot (Banneux or Sprimont); the version's depot covers a bare "Dépôt".
  const steps = useMemo(() => {
    const home = depot === "Sprimont" ? SPRIMONT_DEPOT : BANNEUX_DEPOT;
    return driveSteps(legs, { stop: home, visits: depotVisits(entries, home) });
  }, [legs, entries, depot]);
  const deadheads = useDeadheads();
  const maneuvers = useManeuvers();
  const roads = useRoads();
  const speeds = useSpeeds();
  const speedFixes = useSpeedFixes();
  const alongsByLeg = useMemo(() => new Map(legs.map((l) => [l, stopsAlong(l.line, l.stops)])), [legs]);
  const turnsByLeg = useMemo(() => new Map(legs.map((l) => [l, legTurns(l, maneuvers)])), [legs, maneuvers]);

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [sim, setSim] = useState<SimClock | null>(() =>
    simulate ? { base: (steps[0]?.start ?? 0) - 20, t0: Date.now(), speed: SIM_SPEED } : null,
  );
  // Paused: the speed to go back to.
  const [pausedSpeed, setPausedSpeed] = useState<number | null>(null);
  const [manual, setManual] = useState<number | null>(startAt ?? null);
  /** Since when the driver looks at another step, and the one he left. */
  const [peek, setPeek] = useState<{ from: number; at: number } | null>(null);
  /** The last step the driver is done with: "Suivant" at the terminus or during a pause moves on for good. */
  const [doneIdx, setDoneIdx] = useState(resume?.progress?.done ?? -1);
  /** The last change of quai the bus was seen to make: nothing brings the driver back to it. */
  const [quaiDone, setQuaiDone] = useState(resume?.progress?.quai ?? -1);
  // Opened without a touch, iOS keeps the voice locked: silent, and said so, until the driver touches the screen.
  const [muted, setMuted] = useState(resume?.alone === true);
  const [voiceWaits, setVoiceWaits] = useState(resume?.alone === true);
  const eveSpeaking = useEveSpeaking();
  // Ève does not chat in the first minutes after the screen opens.
  const [mountedAt] = useState(() => Date.now());
  const [everyStop, setEveryStop] = useState(() => readFlag(EVERY_STOP_KEY));
  const [mapTheme, setMapTheme] = useMapTheme();
  // Auto follows the real sun (the cabin light), even in a simulation.
  const night = mapIsDark(mapTheme, nowMs);
  const [menu, setMenu] = useState(false);
  const prep = usePrepareDay(legs, ymd, prepareSlot);
  // Ève says when a preparation asked from the menu is over.
  const prepAsked = useRef(false);
  useEffect(() => {
    if (!prepAsked.current || prep.state.status === "running" || prep.state.status === "idle") return;
    prepAsked.current = false;
    if (muted) return;
    if (prep.state.status === "failed") say("La préparation a échoué. Réessaie depuis le menu quand tu as du réseau.");
    else say(prep.state.complete ? withSmile("pret", "Ta journée est prête, même sans réseau.") : "Journée préparée en partie : garde du réseau en route.", undefined, "detente");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- announce once, when the run ends
  }, [prep.state]);
  const [follow, setFollow] = useState(true);
  const [gps, setGps] = useState<GpsState>("waiting");
  const [fix, setFix] = useState<Fix | null>(null);
  /** The last precise fix: one vague or missing position must not make a late bus lose its course. */
  const [goodFix, setGoodFix] = useState<Fix | null>(null);
  const [mapError, setMapError] = useState(false);
  /** The map has not loaded within MAP_WAIT_MS: guidance goes on without it. */
  const [mapSlow, setMapSlow] = useState(false);
  /** Bumped by "Réessayer": the map is built again. */
  const [mapTry, setMapTry] = useState(0);
  /** A stop the driver tapped on the map, for its Street View preview (step index, stop index). */
  const [picked, setPicked] = useState<{ step: number; stop: number } | null>(null);
  /** "Guider à partir d'ici": the stop the driver starts this course from (step index, stop index). */
  const [fromStop, setFromStop] = useState<{ step: number; stop: number } | null>(null);

  const nowSec = sim ? simSeconds(sim, nowMs) : secondsSinceMidnight(ymd, nowMs);
  // Another day than today (preparing tomorrow, replaying Tuesday): the clock
  // means nothing for it, so the day starts at its first step.
  const otherDay = !sim && ymd !== localYmd(nowMs);
  const clockIdx = otherDay ? 0 : Math.max(stepAt(steps, nowSec), sim ? 0 : Math.min(doneIdx + 1, steps.length - 1));
  // A late bus is still on its course when the clock says it should be done:
  // the course keeps the screen (and the GPS) until it reaches its last stop.
  const blind = fix === null || fix.accuracy > POOR_ACCURACY_M;
  const held = !sim && goodFix !== null && (!blind || nowMs - goodFix.time <= BLIND_HOLD_MS) ? goodFix : null;
  const heldStep = held ? steps[held.step] : undefined;
  const heldAlongs = heldStep?.kind === "course" ? alongsByLeg.get(heldStep.leg) : undefined;
  const heldTurns = (heldStep?.kind === "course" ? turnsByLeg.get(heldStep.leg) : undefined) ?? [];
  // A phone lying still may send no new position: the time since the last one counts as standing.
  const heldFix = held && { ...held, stillMs: held.stillMs + Math.max(0, nowMs - held.time) };
  // Stopped at the last stop, or parked a little before it: a late course is over, the pause or the next one begins.
  const heldArrived = heldFix !== null && heldAlongs !== undefined && arrivedAt(heldAlongs, heldFix, heldTurns);
  const late = held && !heldArrived ? { step: held.step, offM: held.off } : null;
  const timeIdx = activeStep(steps, nowSec, clockIdx, late !== null && late.step > doneIdx ? late : null);
  const idx = Math.min(manual ?? timeIdx, steps.length - 1);
  const step = steps[idx];
  const leg = step?.kind === "course" ? step.leg : null;
  const alongs = useMemo((): readonly number[] => (leg ? (alongsByLeg.get(leg) ?? []) : []), [leg, alongsByLeg]);

  // Where the bus is along the current course: simulated from the timetable,
  // or from the last GPS fix when it was matched to this step.
  // A fix vaguer than POOR_ACCURACY_M (Wi-Fi or network location, a PC) is shown
  // but never used: no progress, no announcement, no "off route" from it.
  const rough = !sim && fix !== null && fix.accuracy > POOR_ACCURACY_M;
  // A frozen fix (screen locked, GPS lost) says where the bus was, not where it is.
  const stale = !sim && fix !== null && nowMs - fix.time > STALE_FIX_MS;
  const usable = !sim && fix !== null && !rough && !stale && fix.step === idx;
  // Off the line (a diversion, a wrong turn), the projection would drag the bus
  // to the nearest bit of route: it no longer drives progress or stop announcements.
  const offLine = usable && leg !== null && fix.off !== null && fix.off > OFF_ROUTE_M;
  // Before a course leaves, a bus not yet on its line is on its way to the first
  // stop (from home, the depot, another course): that is no "off route".
  const [onLineSeen, setOnLineSeen] = useState(-1);
  if (usable && leg !== null && fix.off !== null && fix.off <= OFF_ROUTE_M && onLineSeen !== idx) setOnLineSeen(idx);
  const firstStopOfLeg = leg?.stops[0];
  const beforeDeparture = offLine && onLineSeen !== idx && firstStopOfLeg !== undefined && nowSec < firstStopOfLeg.departure + JOIN_GRACE_S;
  // Parked at the start (a few tens of metres from the first stop, on the station forecourt):
  // in place, nothing to say; only a bus really away from it is told to join the start.
  const atStart = beforeDeparture && fix !== null && firstStopOfLeg !== undefined && haversine(fix.pos, [firstStopOfLeg.stop.lat, firstStopOfLeg.stop.lon]) <= AT_START_M;
  const joining = beforeDeparture && !atStart;
  const offRoute = offLine && !beforeDeparture;
  const along = leg ? (sim ? timetableAlong(leg.stops, alongs, nowSec) : usable && !offLine ? fix.along : null) : null;
  // Started by hand from a stop: that stop is the next one until the bus passes it.
  const fromHere = fromStop !== null && fromStop.step === idx && leg !== null && fromStop.stop < leg.stops.length ? fromStop.stop : null;
  const fromAlong = fromHere !== null ? alongs[fromHere] : undefined;
  const computedNext = leg ? nextStopIndex(leg.stops, alongs, along, nowSec) : null;
  const rawNext =
    fromHere !== null && (along === null || fromAlong === undefined || along < fromAlong - 30) && (computedNext === null || computedNext < fromHere || along === null)
      ? fromHere
      : computedNext;
  // On the road, the next stop only moves forward: once the GPS placed the bus
  // past a stop, a jittery fix that drags it back never names that stop again.
  const reachKey = `${idx}:${fromHere ?? ""}`;
  const [reached, setReached] = useState<{ key: string; stop: number } | null>(null);
  const nextIdx = forwardNextStop(!sim && reached?.key === reachKey ? reached.stop : null, rawNext);
  if (!sim && along !== null && nextIdx !== null && (reached?.key !== reachKey || reached.stop < nextIdx)) setReached({ key: reachKey, stop: nextIdx });
  const nextStop = leg && nextIdx !== null ? leg.stops[nextIdx] : undefined;
  // TEC notices (diversions, works, moved stops, cancellations) of the day's lines.
  // The feed gives no diversion route: around the stops a notice names, Ève says
  // to follow the signs and keeps quiet on turns, stops and "off route".
  const tecFeed = useAlerts(useMemo(() => legs.flatMap((l) => (l.turns ? [l.turns.routeId] : [])), [legs]));
  const notices = useMemo(
    () => (leg?.turns ? courseNotices(tecFeed, { routeId: leg.turns.routeId, tripId: leg.tripId, stops: leg.stops }, ymd) : []),
    [leg, tecFeed, ymd],
  );
  const zones = useMemo(() => detourZones(notices, alongs), [notices, alongs]);
  // The zone stays on while the bus is off the line inside it (it is on the diversion),
  // and ends once the bus is back on the line past its end.
  // Kept up to date while rendering (React's "adjust state on change" pattern).
  const [zoneMem, setZoneMem] = useState<{ idx: number; zone: DetourZone } | null>(null);
  const zoneHere = detourZoneAt(zones, along);
  if (zoneHere && (zoneMem?.idx !== idx || zoneMem.zone !== zoneHere)) setZoneMem({ idx, zone: zoneHere });
  else if (!zoneHere && zoneMem && (zoneMem.idx !== idx || (along !== null && !offLine))) setZoneMem(null);
  const inDetour = zoneHere ?? (zoneMem?.idx === idx && offLine ? zoneMem.zone : null);
  const voiceMode = sim ? "sim" : "road";
  // Inside a diversion zone the stops it names are not called: they may be moved or skipped.
  const nextInDetour = nextIdx !== null && zones.some((z) => nextIdx >= z.firstStop && nextIdx <= z.lastStop);
  // A connection comes up from one stop ahead of its stop until the bus leaves it.
  const nearConnections =
    leg?.connections && nextIdx !== null
      ? leg.connections.flatMap((c) => {
          const at = connectionStopIndex(leg.stops, c, leg.stops.map((s) => s.stop.name));
          const where = at !== null ? leg.stops[at]?.stop : undefined;
          return at !== null && where && at >= nextIdx && at - nextIdx <= 1 ? [{ c, where, key: `${leg.course}:${at}:${c.line}:${c.trip ?? ""}:${c.at}` }] : [];
        })
      : [];
  // The connection the driver means when he touches Ève: the first one not yet behind the bus.
  const dayLinks = useMemo(() => dayConnections(legs), [legs]);
  const courseAhead = leg ?? steps.slice(idx).flatMap((s) => (s.kind === "course" ? [s.leg] : []))[0];
  const asked = courseAhead ? nextConnection(dayLinks, nowSec, { leg: legs.indexOf(courseAhead), nextStop: leg ? (nextIdx ?? leg.stops.length) : 0 }) : null;
  const [atRest, setAtRest] = useState(true);
  const [question, setQuestion] = useState<{ at: number; text: string | null } | null>(null);
  const [showBuses, setShowBuses] = useFlag(LIVE_BUSES_KEY);
  // Followed on the map and by the voice: the connections near, and the one coming within the hour.
  const askedSoon = asked !== null && asked.dueSec - nowSec <= CONNECTION_SOON_S;
  const followed = askedSoon && !nearConnections.some((n) => n.key === asked.key) ? [...nearConnections, asked] : nearConnections;
  // Where the colleague's bus is, for today's real drive only (another day, or a
  // simulation running on its own clock, has no live bus to compare with).
  const roadToday = !otherDay && !sim;
  // The same list for the whole drive: a new one would forget where each bus was last seen.
  const dayLines = useMemo(() => [...LIVE_MAP_LINES, ...dayLinks.map((d) => d.c.line)], [dayLinks]);
  const live = useLiveBuses(!roadToday ? [] : showBuses ? dayLines : (question ? followed : nearConnections).map((n) => n.c.line));
  const partnerLines = usePartnerLines(roadToday ? legs.flatMap((l) => l.connections?.map((c) => c.line) ?? []) : []);
  // The very trip the sheet names, never "a bus of the line": the next one may be a quarter of an hour behind.
  const nearKey = nearConnections.map((n) => n.key).join("|");
  const followedKey = followed.map((n) => n.key).join("|");
  const partners = useMemo(
    () => new Map(partnerLines ? followed.map((n) => [n.key, partnerTrip(partnerLines, n.c, ymd, n.where)] as const) : []),
    // followedKey says whether the list changed; the list itself is rebuilt each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [partnerLines, followedKey, ymd],
  );
  // Do I wait or do I go: from the colleague's live bus and which way it moves, else from the sheet's time.
  const verdictOf = (n: { readonly c: Connection; readonly key: string }) => {
    const partner = partners.get(n.key);
    const bus = live && partner ? partnerBus(live, partner, nowMs, nowSec) : null;
    const state = connectionState(n.c, nowSec, bus);
    return { state, verdict: connectionVerdict(n.c, state), bus };
  };
  const nextDistance = nextIdx !== null && nextIdx > 0 ? distanceToStop(alongs, nextIdx, along) : null;
  // Opened before the day's first departure (possibly the day before): say so
  // plainly instead of showing the first course as if it were running.
  const firstStart = steps[0]?.start;
  const before = !sim && manual === null && firstStart !== undefined && nowSec < firstStart;
  // Ahead or behind the timetable, from where the bus really is (GPS, or the simulation):
  // only once it has left its first stop or should have, never from a guess.
  // Another day's service has no live timetable to compare with. Leaving the first
  // stop must be more than the GPS error, so a jittery fix at the stop is not a departure.
  const firstOfLeg = leg?.stops[0];
  const departedM = Math.max(DEPARTED_M, sim ? 0 : (fix?.accuracy ?? 0));
  const delay =
    !otherDay && leg && firstOfLeg && along !== null && (along > (alongs[0] ?? 0) + departedM || nowSec > firstOfLeg.departure)
      ? scheduleDelay(leg.stops, alongs, along, nowSec)
      : null;
  const livePunct = delay !== null ? punctuality(delay) : null;
  const parkedAtEnd = heldArrived && held?.step === idx && !offLine;
  const atTerminus = leg !== null && (parkedAtEnd || ((nextIdx === null || nextIdx === leg.stops.length - 1) && along !== null && alongs.length > 0 && along >= (alongs[alongs.length - 1] ?? 0) - 30));
  // The pause waiting at the terminus, told a few minutes before from the time really left (late or early).
  const pauseNext = steps[idx + 1];
  const toTerminus = leg && delay !== null && along !== null && along > (alongs[0] ?? 0) + departedM ? secondsToTerminus(leg.stops, alongs, along) : null;
  const forecast =
    !atTerminus && delay !== null && toTerminus !== null && toTerminus <= FORECAST_S && pauseNext?.kind === "transfer" && pauseNext.role === "between" && !pauseNext.empty
      ? pauseForecast(pauseNext.to.departure - (nowSec + toTerminus), delay, pauseNext.to.departure)
      : null;
  // Standing near the last stop, a light or the stop itself: early enough to tell the pause left.
  const settled = heldFix !== null && heldFix.step === idx && !offLine && leg !== null && pullsIn(alongs, heldFix, heldTurns);
  // The finished course's delay stays on screen through the pause that follows it,
  // and a course counts as arrived only when the bus was seen at its terminus.
  const [lastCourse, setLastCourse] = useState<{ idx: number; punct: Punctuality | null; arrived: boolean } | null>(null);
  const punctKind = livePunct?.kind ?? null;
  const punctMin = livePunct && livePunct.kind !== "on-time" ? livePunct.minutes : 0;
  // Kept up to date while rendering (React's "adjust state on change" pattern):
  // only a real change sets it, so this renders at most once more.
  if (leg && manual === null) {
    const same = lastCourse?.idx === idx;
    const arrived = (same && lastCourse.arrived) || atTerminus;
    const punct: Punctuality | null =
      punctKind === null ? (same ? lastCourse.punct : null) : punctKind === "on-time" ? { kind: "on-time" } : { kind: punctKind, minutes: punctMin };
    const prevMin = lastCourse?.punct && lastCourse.punct.kind !== "on-time" ? lastCourse.punct.minutes : 0;
    const punctMinNow = punct && punct.kind !== "on-time" ? punct.minutes : 0;
    if (!same || lastCourse.arrived !== arrived || lastCourse.punct?.kind !== punct?.kind || prevMin !== punctMinNow) setLastCourse({ idx, punct, arrived });
  }
  // A late course ends on the very fix that shows the bus at its terminus: it is not on screen any
  // more by then, yet it did arrive (the pause that follows is the time really left).
  if (heldArrived && held !== null && lastCourse?.idx === held.step && !lastCourse.arrived) setLastCourse({ ...lastCourse, arrived: true });
  // "Suivant" at the terminus or during a pause: the driver is done here, the step he asked for is guided.
  if (manual !== null && !sim && !otherDay && firstStart !== undefined && nowSec >= firstStart) {
    const active = steps[timeIdx];
    if (movesOn(steps, timeIdx, manual, active?.kind === "course" ? (alongsByLeg.get(active.leg) ?? []) : [], held?.step === timeIdx ? held : null)) setDoneIdx(manual - 1);
  }
  // Once the clock (or the GPS) reaches a step the driver moved to by hand, the
  // guidance is live again: no more stuck preview, the camera follows the bus.
  if (manual !== null && !sim && manual === timeIdx) {
    setManual(null);
    setPeek(null);
    setFollow(true);
  }
  const afterCourse = manual === null && step?.kind === "transfer" && lastCourse?.idx === idx - 1 ? lastCourse : null;
  const punct = livePunct ?? afterCourse?.punct ?? null;
  // The time really left at the terminus is known only once the bus was seen there.
  const liveLayover = afterCourse?.arrived === true;
  // The pause of the step under way has begun: what is left of it is known from the clock, also when
  // the app was opened again meanwhile (22/12, 19:04: "Pause prévue de 48 minutes", 5 before leaving).
  const waiting = !otherDay && manual === null && step?.kind === "transfer" && step.role === "between" && nowSec >= step.start;

  // Looking at another step on a real drive: nothing is announced for the road any more. Said on
  // screen, with one touch to come back; and if the bus keeps driving the course left, it comes back alone.
  const liveDrive = !sim && !otherDay && firstStart !== undefined && nowSec >= firstStart;
  // The step to go back to: the one under way, or the one started by hand ("Guider à partir d'ici").
  const backIdx = peek !== null && fromStop !== null && fromStop.step === peek.from ? peek.from : timeIdx;
  const backLine = guideLine(steps[backIdx], deadheads);
  const peeking = liveDrive && manual !== null && manual !== timeIdx && fromHere === null;
  const backArrived = lastCourse?.idx === backIdx && lastCourse.arrived;
  const comeBack = peeking && peek !== null && backLine !== null && fix !== null && !rough && !stale && backToGuidance(fix, backLine, nowMs - peek.at, backArrived);

  // Leaving in the middle of a service asks first: a brush on "Retour" or the back gesture stopped Ève.
  const [ask, confirmSheet] = useConfirm();
  const asking = useRef(false);
  const leave = async () => {
    if (!liveDrive || step?.kind === "end") return onClose();
    if (asking.current) return;
    asking.current = true;
    const yes = await ask({ title: "Arrêter le guidage ?", text: "Ève n'annoncera plus rien. Tu pourras reprendre depuis Aujourd'hui.", ok: "Arrêter" });
    asking.current = false;
    if (yes) onClose();
  };
  useBackGesture(() => void leave());

  const busPos: LatLon | null = !sim
    ? (fix?.pos ?? null)
    : leg && along !== null
      ? pointAlong(leg.line, along)
      : step?.kind === "transfer"
        ? [step.from.stop.lat, step.from.stop.lon]
        : step?.kind === "depot"
          ? [step.at.stop.lat, step.at.stop.lon]
          : null;
  // Effects key on the coordinates, not on a fresh array each render.
  const busLat = busPos ? busPos[0] : null;
  const busLon = busPos ? busPos[1] : null;
  // Standing still gives no GPS heading: face the way the course goes from where the bus is
  // (its start when it is not on the line yet), so the map points down the road to take.
  const standAlong = along ?? (fix !== null && fix.step === idx && fix.along !== null ? fix.along : 0);
  const busHeading = sim ? (leg && along !== null ? headingAlong(leg.line, along) : null) : (fix?.heading ?? (leg ? headingAlong(leg.line, standAlong) : null));

  // Clock: once a second, or faster while simulating so the bus glides.
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), sim ? 250 : 1000);
    return () => window.clearInterval(id);
  }, [sim !== null]); // eslint-disable-line react-hooks/exhaustive-deps -- only whether it simulates sets the pace

  // Keep the screen on while driving mode is open.
  const { state: screen, controller: wakeLock } = useWakeLock();
  // The on-phone voice loads its model now, so the first announcement is not late.
  useEffect(() => warmVoice(), []);
  useEffect(() => {
    void wakeLock.enable();
    return () => void wakeLock.disable();
  }, [wakeLock]);

  // Escape leaves driving mode (keyboard on a PC); an open menu or stop card closes first.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (menu) setMenu(false);
      else if (picked !== null) setPicked(null);
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menu, picked, onClose]);

  // The page behind the overlay must not scroll under the driver's thumb.
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  // The GPS callback needs the step the clock says is running, and its line, without
  // restarting the watch. A step the driver only previews never receives the fixes.
  const timeStep = steps[Math.min(timeIdx, steps.length - 1)];
  const timeLine = guideLine(timeStep, deadheads);
  const quai = quaiRun(steps, timeIdx, (s) => guideLine(s, deadheads));
  const quaiRef = useRef<QuaiTrack | null>(null);
  // The last good fix (precise enough), the only one trusted to place the next.
  const trackRef = useRef<{ step: number; along: number; time: number } | null>(resume?.progress?.course ?? null);
  /** Where the bus stands still, and since when. */
  const standingRef = useRef<Standing | null>(null);
  const ctxRef = useRef<{ idx: number; timeIdx: number; doneIdx: number; line: readonly LatLon[] | null; fix: Fix | null; steps: readonly DriveStep<DriveLeg>[]; ymd: string; quai: QuaiRun | null }>({ idx, timeIdx, doneIdx, line: null, fix: null, steps, ymd, quai: null });
  // Where the bus last was on a course's line, to take a late course up again after a diversion.
  const courseRef = useRef<{ step: number; along: number; time: number } | null>(resume?.progress?.course ?? null);
  const labelRef = useRef<string | null>(null);
  useEffect(() => {
    const at = steps[Math.min(timeIdx, steps.length - 1)];
    labelRef.current = `${service} · ${at && at.kind === "course" ? at.leg.title : (at?.kind ?? "étape")}`;
    ctxRef.current = { idx, timeIdx: Math.min(timeIdx, steps.length - 1), doneIdx, line: timeLine, fix, steps, ymd, quai };
  });

  const keepProgress = useEffectEvent(() => {
    if (!sim) onProgress?.({ done: doneIdx, course: courseRef.current, quai: quaiDone });
  });
  useEffect(() => {
    const keep = () => keepProgress();
    keep();
    const id = window.setInterval(keep, PROGRESS_MS);
    // iOS gives no other warning before it closes an app in the background.
    document.addEventListener("visibilitychange", keep);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", keep);
    };
  }, [doneIdx, quaiDone]);

  useEffect(() => {
    if (sim) return;
    const geo = navigator.geolocation as Geolocation | undefined;
    if (!geo) {
      const id = window.setTimeout(() => setGps("unavailable"), 0);
      return () => window.clearTimeout(id);
    }
    const id = geo.watchPosition(
      (p) => {
        const ctx = ctxRef.current;
        const now = Date.now();
        const pos: LatLon = [p.coords.latitude, p.coords.longitude];
        const moving = p.coords.speed !== null && p.coords.speed > 2;
        const heading = moving && p.coords.heading !== null && !Number.isNaN(p.coords.heading) ? p.coords.heading : null;
        // A street the line drives twice (Banneux: Esplanade, Place du Village, out
        // and back) must not swap passes: the match stays near the last good fix,
        // no further ahead than the bus can have driven since, and on the side of
        // the street that runs the way the bus is heading.
        const precise = p.coords.accuracy <= POOR_ACCURACY_M;
        const left = courseRef.current;
        const leftStep = left && left.step < ctx.timeIdx && left.step > ctx.doneIdx ? ctx.steps[left.step] : undefined;
        const regained =
          precise &&
          left !== null &&
          leftStep?.kind === "course" &&
          secondsSinceMidnight(ctx.ymd, now) <= leftStep.end + HOLD_MAX_S &&
          regainsCourse({ pos, speed: p.coords.speed, heading }, leftStep.leg.line, left.along, ctx.line)
            ? { step: left.step, line: leftStep.leg.line }
            : null;
        const stepIdx = regained?.step ?? ctx.timeIdx;
        const line = regained?.line ?? ctx.line;
        const track = regained ? left : trackRef.current?.step === stepIdx ? trackRef.current : null;
        const proj = line ? placeOnLine(line, pos, track, heading, p.coords.accuracy, now) : null;
        // Off the line, the last place on it stays the reference: the bus joins the line again from there.
        if (proj && precise && proj.off <= OFF_ROUTE_M) {
          trackRef.current = { step: stepIdx, along: proj.along, time: now };
          if (ctx.steps[stepIdx]?.kind === "course") courseRef.current = trackRef.current;
        }
        if (precise) standingRef.current = standing(standingRef.current, pos, p.coords.speed, now);
        if (precise && ctx.quai && ctx.ymd === localYmd(now)) {
          const seen = quaiRef.current?.step === ctx.quai.step && quaiRef.current.phase === "there";
          quaiRef.current = trackQuai(quaiRef.current, ctx.quai, pos, standingRef.current ? now - standingRef.current.since : 0);
          if (!seen && quaiRef.current.phase === "there") {
            const there = ctx.quai.step;
            setQuaiDone(there);
            setDoneIdx((d) => Math.max(d, there));
          }
        }
        // For the journal of voice cuts: where and on which course Ève was speaking.
        setVoiceContext(pos, labelRef.current);
        setGps("ok");
        const next: Fix = {
          pos,
          accuracy: p.coords.accuracy,
          heading,
          speed: p.coords.speed !== null && !Number.isNaN(p.coords.speed) ? p.coords.speed : null,
          step: stepIdx,
          along: proj ? proj.along : null,
          off: proj ? proj.off : null,
          time: now,
          stillMs: precise && standingRef.current ? now - standingRef.current.since : 0,
        };
        setFix(next);
        if (precise) setGoodFix(next);
      },
      (err) => {
        // A fix kept after the GPS is lost would freeze the bus on the map as if it were live.
        setFix(null);
        setGps(err.code === err.PERMISSION_DENIED ? "denied" : "unavailable");
      },
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 },
    );
    return () => geo.clearWatch(id);
  }, [sim]);

  // Voice. Paused means nothing at all is said. By default only what changes the
  // driver's work is announced (course, coupure, end, terminus); every stop is an option.
  // A stop announcement never cuts or queues behind another one, and keeps a gap.
  const muteRef = useRef(muted);
  const lastStopSaidRef = useRef("");
  /** The course whose coming pause was told ahead; a replayed simulation tells it again. */
  const forecastSaidRef = useRef("");
  const forecastKey = `${sim?.t0 ?? "road"}:${idx}`;
  // Where the bus is now, for an announcement that waited too long (see stopStillAhead).
  const aheadRef = useRef("");
  useEffect(() => {
    muteRef.current = muted;
    if (muted) hushEve("silence button");
  }, [muted]);
  useEffect(() => writeFlag(EVERY_STOP_KEY, everyStop), [everyStop]);
  // Leaving the driving screen silences the voice.
  useEffect(() => () => hushEve("drive screen closed"), []);
  // Each step is announced once: the key, not the object, says whether it is new,
  // so a re-render with an equal step never repeats the sentence.
  const lastStepSaidRef = useRef("");
  /** The course at whose end Ève told the pause really left. */
  const arrivalSaidRef = useRef(-1);
  // Set when a simulation is stopped: the step shown next is taken as said, so
  // stopping is silence, not the real step read out at once.
  const quietNextStepRef = useRef(false);
  /** The driver asked where he is ("Revenir à l'étape en cours"). */
  const askedStepRef = useRef(false);
  useEffect(() => {
    if (!step || muteRef.current) return;
    const stepKey = `${idx}:${step.kind}:${step.kind === "course" ? step.leg.course : ""}`;
    if (lastStepSaidRef.current === stepKey) return;
    if (quietNextStepRef.current) {
      quietNextStepRef.current = false;
      lastStepSaidRef.current = stepKey;
      return;
    }
    // Marked as said only once queued: a full queue retries on the next render.
    // Asked for by the driver: the pause left from now, even if it was already told.
    const asked = askedStepRef.current;
    // Just arrived, Ève says whether there is a pause at all; later, what is left of it.
    const left = waiting && (asked || !liveLayover);
    if (say(stepSentence(step, steps[idx + 1], liveLayover || asked || left ? nowSec : undefined, !asked && arrivalSaidRef.current === idx - 1, left))) {
      lastStepSaidRef.current = stepKey;
      askedStepRef.current = false;
    }
  }, [step, idx, steps, nowSec, liveLayover, waiting]);
  // The change of quai is made: Ève says so, with the pause left. Not after a reload, it was said then.
  const quaiSaidRef = useRef(resume?.progress?.quai ?? -1);
  useEffect(() => {
    const change = steps[quaiDone];
    if (quaiSaidRef.current === quaiDone || change?.kind !== "transfer" || muteRef.current) return;
    if (say(`Te voilà au quai ${change.to.stop.quai ?? ""}. ${pauseLeft(change.to.departure - nowSec)}`)) quaiSaidRef.current = quaiDone;
  }, [quaiDone, steps, nowSec]);
  // Ève calls the driver back five, then two minutes before a course leaves,
  // even when they looked away: once per departure and per warning.
  const dueDeparture =
    step?.kind === "transfer" && step.role === "between"
      ? step.to
      : step?.kind === "course" && step.leg.stops[0] && nowSec < step.leg.stops[0].departure
        ? step.leg.stops[0]
        : null;
  const departureSaidRef = useRef("");
  useEffect(() => {
    if (!dueDeparture || otherDay || before || muteRef.current) return;
    const left = dueDeparture.departure - nowSec;
    const due = [...DEPARTURE_NUDGES_S].reverse().find((t) => left > 0 && left <= t);
    if (due === undefined) return;
    const key = `${dueDeparture.stop.id}@${dueDeparture.departure}:${due}`;
    if (departureSaidRef.current === key) return;
    if (say(departureNudge(displayStopName(dueDeparture.stop.name), left))) departureSaidRef.current = key;
  }, [dueDeparture, otherDay, before, nowSec]);
  // Arriving early at a terminus, before the timetable moves on to the pause:
  // Ève says at once how long the pause really is.
  const nextStep = steps[idx + 1];
  useEffect(() => {
    if ((!atTerminus && !settled) || manual !== null || muteRef.current || arrivalSaidRef.current === idx) return;
    // An empty run first: the time until the next departure is driving, not a pause.
    if (nextStep?.kind !== "transfer" || nextStep.role !== "between" || nextStep.empty) return;
    // A real coffee break is a calm moment: the only one here where Ève may smile.
    const pause = layover(nextStep.to.departure - nowSec);
    if (say(pause.kind === "coffee" ? withSmile("cafe", pause.sentence) : pause.sentence, undefined, pause.kind === "coffee" ? "detente" : "info")) arrivalSaidRef.current = idx;
  }, [atTerminus, settled, manual, idx, nextStep, nowSec]);
  // At the end of an empty run (the 204 from the Guillemins to Beaufays, for one),
  // the bus often waits near the first stop, not on it: once it is parked there,
  // Ève says how long the pause really is, from the clock. Never a fixed figure.
  const emptySaidRef = useRef(-1);
  const emptyRun = step?.kind === "transfer" && step.role === "between" && step.empty ? step : null;
  useEffect(() => {
    if (!emptyRun || sim || otherDay || manual !== null || muteRef.current || emptySaidRef.current === idx) return;
    if (!fix || fix.accuracy > POOR_ACCURACY_M) return;
    const left = emptyRun.to.departure - nowSec;
    if (left <= 0) return;
    const pause = emptyRunArrival(haversine(fix.pos, [emptyRun.to.stop.lat, emptyRun.to.stop.lon]), fix.speed, left);
    if (!pause) return;
    if (say(pause.kind === "coffee" ? withSmile("cafe", pause.sentence) : pause.sentence, undefined, pause.kind === "coffee" ? "detente" : "info")) emptySaidRef.current = idx;
  }, [emptyRun, sim, otherDay, manual, idx, fix, nowSec]);
  // A stop is announced once, only as the bus approaches it (about 30 s ahead,
  // 200 to 600 m depending on the road). The terminus always; other stops on demand.
  // While the voice is busy it waits, so nothing piles up.
  // Off the route, no stop is announced: the driver hears once that the bus left it.
  // Said only once it lasts a few seconds, and again only after the bus was back
  // on its route a while: a flickering fix cut Ève's sentences (2026-12-20).
  const offRouteLatch = useRef<Latch>(OPEN_LATCH);
  useEffect(() => {
    const r = stepLatch(offRouteLatch.current, offRoute && !inDetour, nowMs, OFF_ROUTE_TIMING);
    offRouteLatch.current = r.latch;
    if (r.announce && !muteRef.current) sayNow("Hors itinéraire.", "alerte");
  }, [offRoute, inDetour, nowMs]);
  // On the way to the first stop: said once per course, after the step itself.
  const joinSaidRef = useRef(-1);
  useEffect(() => {
    if (!joining || !firstStopOfLeg || muteRef.current || joinSaidRef.current === idx) return;
    if (say(`Rejoins le départ : ${displayStopName(firstStopOfLeg.stop.name)}, à ${spokenClock(firstStopOfLeg.departure)}. Je te guide dès que tu es sur la ligne.`)) joinSaidRef.current = idx;
  }, [joining, firstStopOfLeg, idx]);
  // A GPS that turns vague or freezes after it had placed the bus: Ève says once
  // that she stops calling stops and turns, rather than call them wrong.
  const lost = !sim && !otherDay && manual === null && (step?.kind === "course" || step?.kind === "transfer") && fix !== null && fix.step === idx && (rough || stale);
  // Queued, never cutting: a fix vague for a few seconds (trees, a valley, a long
  // stop) used to cut whatever Ève was saying, again and again (2026-12-20).
  const lostLatch = useRef<Latch>(OPEN_LATCH);
  const lostPending = useRef(false);
  useEffect(() => {
    const r = stepLatch(lostLatch.current, lost && trackRef.current?.step === idx, nowMs, GPS_LOST_TIMING);
    lostLatch.current = r.latch;
    if (r.announce) lostPending.current = true;
    if (!lost) lostPending.current = false;
    if (lostPending.current && !muteRef.current && say("Signal GPS incertain : je n'annonce plus les arrêts ni les virages jusqu'à son retour.")) lostPending.current = false;
  }, [lost, idx, nowMs]);
  // Off the route for a while (service changed, detour, day over): offer to switch course in one tap.
  const [offSince, setOffSince] = useState<number | null>(null);
  if (offRoute && offSince === null) setOffSince(nowMs);
  if (!offRoute && offSince !== null) setOffSince(null);
  const longOff = !inDetour && offSince !== null && nowMs - offSince >= LONG_OFF_MS;
  // On the road a stop is announced only from a GPS position on the line, never
  // from the timetable: a late or early bus would hear a stop it already passed.
  const approaching = !offLine && leg !== null && nextIdx !== null && (sim !== null || along !== null) && isApproaching(leg.stops, alongs, nextIdx, along, nowSec);
  useEffect(() => {
    aheadRef.current = nextIdx === null ? "" : `${idx}:${nextIdx}`;
  }, [idx, nextIdx]);
  useEffect(() => {
    if (!approaching || !leg || !nextStop || nextIdx === null || muteRef.current || nextInDetour) return;
    const key = `${idx}:${nextIdx}`;
    if (lastStopSaidRef.current === key) return;
    const last = nextIdx === leg.stops.length - 1;
    if (!last && !everyStop) return;
    const metres = distanceToStop(alongs, nextIdx, along);
    // The delay is told with the pause, just before or just after: not twice.
    const withPause = forecastSaidRef.current === forecastKey || (forecast !== null && inDetour === null);
    const late = last && livePunct && !withPause ? ` ${spokenPunctuality(livePunct)}` : "";
    // Queued behind whatever Ève is saying, so it is never skipped while the bus approaches.
    // In a fast simulation the bus runs ahead of the voice and a queued stop is
    // already behind it when its turn comes: it is dropped. On the road never
    // (no check), a late announcement is still useful there.
    const stillAhead = sim !== null ? () => aheadRef.current === key : undefined;
    if (say(`${stopSentence(last, nextStop.stop.name, metres)}${late}`, undefined, "info", stillAhead)) lastStopSaidRef.current = key;
  }, [approaching, idx, leg, nextStop, nextIdx, everyStop, nowMs, alongs, along, livePunct, nextInDetour, sim, forecastKey, forecast, inDetour]);

  // The next stop's sentence is fetched as soon as the one before is passed: a dead
  // spot when it is due then costs nothing. The distance is the one it will most
  // likely be said at; with another one the sentence is simply fetched when due.
  const ahead = sim === null && !muted && everyStop && !approaching && along !== null && leg !== null && nextIdx !== null && nextIdx > 0 && nextIdx < leg.stops.length - 1 ? leg.stops[nextIdx] : undefined;
  const aheadLine = ahead && leg && nextIdx !== null ? stopSentence(false, ahead.stop.name, approachDistance(leg.stops, alongs, nextIdx) - FIX_STEP_M) : null;
  useEffect(() => {
    if (aheadLine !== null) prepareLine(aheadLine);
  }, [aheadLine]);

  // A course with a TEC notice: Ève reads it once when the course comes up,
  // then warns on entering the zone and says when the normal route resumes.
  const noticesSaidRef = useRef(new Set<string>());
  useEffect(() => {
    if (!leg || muted || notices.length === 0) return;
    for (const n of notices) {
      const key = `${voiceMode}:${idx}:${n.alert.id}`;
      if (noticesSaidRef.current.has(key) || !alertWorthSaying(n, nowMs)) continue;
      if (say(alertCourseSentence(n, leg.stops.map((s) => displayStopName(s.stop.name))), undefined, "alerte")) noticesSaidRef.current.add(key);
    }
  }, [leg, idx, notices, muted, voiceMode, nowMs]);
  const zoneSaidRef = useRef<string | null>(null);
  useEffect(() => {
    if (!leg || muted) return;
    const prefix = `${voiceMode}:${idx}:`;
    if (inDetour) {
      const key = `${prefix}${inDetour.alert.id}:${inDetour.from}`;
      if (zoneSaidRef.current !== key && say(detourEnterSentence(inDetour, leg.stops.map((s) => displayStopName(s.stop.name))), undefined, "alerte")) zoneSaidRef.current = key;
    } else if (zoneSaidRef.current?.startsWith(prefix) && say(DETOUR_EXIT_SENTENCE)) {
      zoneSaidRef.current = null;
    }
  }, [inDetour, leg, idx, muted, voiceMode]);
  // Each connection is said a stop ahead, queued behind what Ève is saying, only
  // when the bus is really placed on the course (GPS or simulation): the banner
  // alone follows the clock. It is said again, once each, when the answer to
  // "do I wait or do I go?" changes (the other bus comes, is at the stop, has
  // gone, or its time has passed): never twice the same news. The first words
  // wait a few seconds for the live position, so Ève does not say "attends"
  // and then "déjà passée". A muted voice or a full queue retries on the next
  // tick; a simulation keeps its own list, so it never silences the real drive.
  const connectionsSaidRef = useRef(new Set<string>());
  const connectionsSeenRef = useRef(new Map<string, number>());
  useEffect(() => {
    if (offLine || otherDay || muted || along === null) return;
    for (const n of nearConnections) {
      const said = `${sim ? "sim" : "road"}:${n.key}`;
      const first = connectionsSeenRef.current.get(said) ?? nowMs;
      connectionsSeenRef.current.set(said, first);
      if (!sim && (live === null || partnerLines === null) && nowMs - first < LIVE_WAIT_MS) continue;
      const { state, verdict } = verdictOf(n);
      if (!connectionsSaidRef.current.has(said)) {
        if (say(`${connectionSentence(n.c)} ${verdict.sentence}`)) {
          connectionsSaidRef.current.add(said);
          connectionsSaidRef.current.add(`${said}:${state.kind}`);
        }
        continue;
      }
      const news = `${said}:${state.kind}`;
      if (state.kind === "seen" || connectionsSaidRef.current.has(news)) continue;
      // Once it has passed or ended its trip there, nothing more to say: Ève never goes back on it.
      if (connectionsSaidRef.current.has(`${said}:gone`) || connectionsSaidRef.current.has(`${said}:arrived`)) continue;
      // "At the stop, take its passengers" was said: that its trip has ended there is no news.
      if (state.kind === "arrived" && connectionsSaidRef.current.has(`${said}:here`)) continue;
      if (say(verdict.sentence)) connectionsSaidRef.current.add(news);
    }
    // The keys say whether the list changed; the list itself is rebuilt each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nearKey, offLine, otherDay, muted, along === null, sim !== null, nowMs]);

  // Map: created once per style (day or night); its sources follow the step and the bus.
  const mapBox = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibre | null>(null);
  const [mapReady, setMapReady] = useState(false);
  /** The step the camera last framed; a new map (day/night switch) frames again. */
  const framedRef = useRef(-1);
  useEffect(() => {
    const container = mapBox.current;
    if (!container) return;
    let map: MapLibre;
    try {
      map = new MapLibre({
        container,
        style: night ? STYLE_NIGHT : STYLE_DAY,
        center: [5.7, 50.55],
        zoom: 11,
        attributionControl: { compact: true },
        pitchWithRotate: false,
      });
    } catch {
      const id = window.setTimeout(() => setMapError(true), 0);
      return () => window.clearTimeout(id);
    }
    mapRef.current = map;
    framedRef.current = -1;
    let loaded = false;
    // No light flash and no endless spinner: past this wait the screen says the map is missing.
    const slowTimer = window.setTimeout(() => {
      if (!loaded) setMapSlow(true);
    }, MAP_WAIT_MS);
    // Log only the error kind: the message can hold a tile URL, which reveals the position.
    // Before the first load the style itself failed (offline, server down): say the map is unavailable.
    // Later errors are a missing tile here and there, which the map survives.
    map.on("error", () => {
      console.warn("map error");
      if (!loaded) setMapError(true);
    });
    map.on("load", () => {
      loaded = true;
      window.clearTimeout(slowTimer);
      setMapError(false);
      setMapSlow(false);
      // MapLibre opens the compact attribution expanded; fold it to its (i) button so it does not cover the map.
      map
        .getContainer()
        .querySelector(".maplibregl-ctrl-attrib.maplibregl-compact-show")
        ?.classList.remove("maplibregl-compact-show");
      map.addSource("route-done", { type: "geojson", data: featureCollection([]) });
      map.addSource("route", { type: "geojson", data: featureCollection([]) });
      map.addSource("route-later", { type: "geojson", data: featureCollection([]) });
      map.addSource("stops", { type: "geojson", data: featureCollection([]) });
      map.addSource("bus", { type: "geojson", data: featureCollection([]) });
      map.addSource("connection-buses", { type: "geojson", data: featureCollection([]) });
      // The part already driven, grey and thin, under the part still ahead.
      map.addLayer({ id: "route-done", type: "line", source: "route-done", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": DONE_COLOR, "line-width": 5, "line-opacity": 0.7 } });
      // After the next stretch: the rest of the course, pale and dashed, so that
      // a way back over the same street never hides which way the bus goes first.
      map.addLayer({ id: "route-later-halo", type: "line", source: "route-later", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#ffffff", "line-width": 9, "line-opacity": 0.8 } });
      map.addLayer({ id: "route-later", type: "line", source: "route-later", layout: { "line-cap": "butt", "line-join": "round" }, paint: { "line-color": LATER_COLOR, "line-width": 5, "line-dasharray": [2, 1.5] } });
      map.addLayer({ id: "route-halo", type: "line", source: "route", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#ffffff", "line-width": 14 } });
      map.addLayer({ id: "route", type: "line", source: "route", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ROUTE_COLOR, "line-width": 8 } });
      // Chevrons along the part ahead show which way the course runs.
      const arrow = arrowImage();
      if (arrow) {
        map.addImage("route-arrow", arrow, { pixelRatio: 2 });
        map.addLayer({
          id: "route-arrows",
          type: "symbol",
          source: "route",
          layout: {
            "symbol-placement": "line",
            "symbol-spacing": 70,
            "icon-image": "route-arrow",
            "icon-rotation-alignment": "map",
            "icon-allow-overlap": true,
            "icon-ignore-placement": true,
          },
        });
      }
      // Stops: first in green, terminus in red, the next one in yellow; the
      // others shrink to small dots when the map is zoomed out, and the ones
      // already served turn grey.
      const big: ExpressionSpecification = ["any", ["get", "next"], ["==", ["get", "role"], "start"], ["==", ["get", "role"], "end"], ["==", ["get", "role"], "depot"]];
      map.addLayer({
        id: "stops",
        type: "circle",
        source: "stops",
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 11, ["case", big, 7, 2], 15, ["case", big, 10, 5]],
          "circle-color": [
            "case",
            ["get", "next"],
            "#fbbf24",
            ["==", ["get", "role"], "start"],
            START_COLOR,
            ["==", ["get", "role"], "end"],
            END_COLOR,
            ["==", ["get", "role"], "depot"],
            DEPOT_COLOR,
            ["get", "passed"],
            DONE_COLOR,
            "#05070d",
          ],
          "circle-stroke-color": ["case", ["get", "next"], "#05070d", "#ffffff"],
          "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 11, ["case", big, 2.5, 1], 15, 2.5],
        },
      });
      // Every other bus of the depot's lines, under the connections' orange badges.
      addMapBusLayers(map);
      // The colleagues' buses of the connections near, as an orange badge with their line number.
      map.addLayer({
        id: "connection-buses",
        type: "symbol",
        source: "connection-buses",
        layout: { "icon-image": ["get", "icon"], "icon-allow-overlap": true, "icon-ignore-placement": true },
      });
      map.addLayer({ id: "bus", type: "circle", source: "bus", paint: { "circle-radius": 11, "circle-color": "#ffffff", "circle-stroke-color": ROUTE_COLOR, "circle-stroke-width": 5 } });
      setMapReady(true);
    });
    // A pan by the driver's finger stops the camera from following the bus.
    map.on("dragstart", () => setFollow(false));
    // A tap near a stop opens its card. The dots are small: search a finger-sized box.
    map.on("click", (e) => {
      if (!map.getLayer("stops")) return;
      const r = 22;
      const hits = map.queryRenderedFeatures(
        [
          [e.point.x - r, e.point.y - r],
          [e.point.x + r, e.point.y + r],
        ],
        { layers: ["stops"] },
      );
      const i = hits[0]?.properties.i;
      if (typeof i === "number") setPicked({ step: ctxRef.current.idx, stop: i });
    });
    return () => {
      window.clearTimeout(slowTimer);
      mapRef.current = null;
      setMapReady(false);
      map.remove();
    };
  }, [night, mapTry]);

  // Route and stops of the current step; the camera frames them when there is no bus to follow.
  const line = useMemo((): readonly LatLon[] => {
    if (step?.kind === "course") return step.leg.line;
    if (step?.kind === "transfer") {
      const routed = deadheads.get(`${step.from.stop.id}>${step.to.stop.id}`)?.line;
      return routed && routed.length > 1 ? routed : [[step.from.stop.lat, step.from.stop.lon], [step.to.stop.lat, step.to.stop.lon]];
    }
    return [];
  }, [step, deadheads]);
  // At the depot the map shows where the bus goes next (or came from): the empty run beside the step.
  const preview = useMemo((): { readonly line: readonly LatLon[]; readonly routed: boolean } => {
    const near = step?.kind === "depot" ? steps[idx + 1] : step?.kind === "end" ? steps[idx - 1] : undefined;
    if (near?.kind !== "transfer") return { line: [], routed: false };
    const routed = deadheads.get(`${near.from.stop.id}>${near.to.stop.id}`)?.line;
    if (routed && routed.length > 1) return { line: routed, routed: true };
    return { line: [[near.from.stop.lat, near.from.stop.lon], [near.to.stop.lat, near.to.stop.lon]], routed: false };
  }, [step, steps, idx, deadheads]);
  const previewLine = preview.line;
  const deadhead = step?.kind === "transfer" ? deadheads.get(`${step.from.stop.id}>${step.to.stop.id}`) : undefined;

  // Turn-by-turn: the maneuvers of the current course (map-matched GTFS shape)
  // or deadhead (bus-profile route), and where the bus is along that same line.
  // A turn whose side the bus's own line contradicts is left unsaid: silence beats "à droite" for a left.
  const turns = useMemo((): readonly TurnManeuver[] | undefined => {
    if (step?.kind === "course") return turnsByLeg.get(step.leg);
    if (step?.kind === "transfer") {
      const d = deadheads.get(`${step.from.stop.id}>${step.to.stop.id}`);
      return d ? dropContradictedTurns(d.line, d.maneuvers) : undefined;
    }
    return undefined;
  }, [step, turnsByLeg, deadheads]);
  let turnAlong: number | null = null;
  if (leg) turnAlong = along;
  else if (deadhead && step?.kind === "transfer") {
    if (sim) {
      const span = step.end - step.start;
      const t = span > 0 ? Math.min(1, Math.max(0, (nowSec - step.start) / span)) : 0;
      turnAlong = lineLength(deadhead.line) * t;
    } else if (fix && !rough && !stale && fix.step === idx && fix.along !== null && fix.off !== null) {
      // Matched in the GPS callback on this same route, with the last good fix as hint.
      turnAlong = fix.off <= OFF_ROUTE_M ? fix.along : null;
    }
  }
  // The pause ahead, once per course: in the last few hundred metres, from where the bus really is
  // (the timetable alone spoke five minutes early in traffic), and where no turn is due.
  const pauseAt = useMemo(() => (leg ? pauseSaidAt(leg.stops, alongs, turns ?? []) : null), [leg, alongs, turns]);
  const forecastClear = turnAlong !== null && pauseAt !== null && turnAlong >= pauseAt && inDetour === null && pauseFitsAt(turns ?? [], turnAlong);
  useEffect(() => {
    if (!forecast || !forecastClear || peeking || settled || muted || forecastSaidRef.current === forecastKey) return;
    // Told while the course is still running, or not at all (a fast simulation).
    const stillOn = sim ? () => aheadRef.current.startsWith(`${idx}:`) : undefined;
    if (say(forecast.sentence, undefined, "info", stillOn)) forecastSaidRef.current = forecastKey;
    // The sentence follows the clock; it is read as it is when the moment comes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [forecast !== null, forecastClear, peeking, settled, muted, forecastKey, nowSec]);
  // Each call (far, then near) is said once per maneuver, queued behind Ève;
  // a muted voice or a full queue retries on the next tick. A simulation keeps
  // its own list, so it never silences the real drive.
  const turnsSaidRef = useRef(new Set<string>());
  // Waiting for the departure at the first stop: the first turn is called when the bus leaves, not half an hour before.
  const standsAtStart = !sim && leg !== null && nextIdx === 0 && firstOfLeg !== undefined && nowSec < firstOfLeg.departure && (fix?.speed ?? 0) < ROLLING_MS;
  // A new simulation (or a replay) starts with every turn unsaid.
  const simStart = sim?.t0 ?? null;
  useEffect(() => {
    if (simStart === null) return;
    for (const k of turnsSaidRef.current) if (k.startsWith("sim:")) turnsSaidRef.current.delete(k);
  }, [simStart]);
  useEffect(() => {
    if (otherDay || muted || turnAlong === null || !turns?.length || inDetour || standsAtStart) return;
    const prefix = `${sim ? "sim" : "road"}:${idx}:`;
    const said = new Set<string>();
    for (const k of turnsSaidRef.current) if (k.startsWith(prefix)) said.add(k.slice(prefix.length));
    const call = turnCall(turns, turnAlong, said);
    if (call && say(call.text)) for (const k of [call.key, ...call.covers]) turnsSaidRef.current.add(prefix + k);
    // turnAlong moves every tick; the maneuver list only changes with the step.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turns, turnAlong, idx, otherDay, muted, sim !== null, inDetour, standsAtStart]);

  // The driver touched Ève: the connection when one is coming, how late the bus runs, then what is next.
  const answerNow = (): string => {
    const late = livePunct ? spokenPunctuality(livePunct) : "";
    const link =
      asked &&
      connectionAnswer({
        c: asked.c,
        state: verdictOf(asked).state,
        nowSec,
        mySec: asked.dueSec + (leg !== null && legs.indexOf(leg) === asked.leg ? (delay ?? 0) : 0),
        there: leg !== null && legs.indexOf(leg) === asked.leg && asked.at === nextIdx && along !== null && (alongs[asked.at] ?? Infinity) - along < AT_START_M,
      });
    if (link && askedSoon) return `${link} ${late}`.trim();
    const next = step?.kind === "course" && nextStop && nextIdx !== null ? `${nextIdx === step.leg.stops.length - 1 ? "Terminus" : "Prochain arrêt"} : ${displayStopName(nextStop.stop.name)}, à ${spokenClock(nextIdx === 0 ? nextStop.departure : nextStop.arrival)}.`
      : step?.kind === "transfer" ? `Prochain départ : ${displayStopName(step.to.stop.name)}, à ${spokenClock(step.to.departure)}.`
      : step ? stepSentence(step, steps[idx + 1]) : "";
    // Stopped, the stop and the time are written just above: only what the screen does not say.
    return [late, atRest ? "" : next, link ?? (dayLinks.length > 0 ? "Plus de correspondance sur ta feuille." : "Pas de correspondance sur ta feuille.")].filter(Boolean).join(" ");
  };
  // The first live positions may take a moment: no answer from the sheet alone while they are on their way.
  if (question !== null && question.text === null && (!roadToday || !askedSoon || (live !== null && partnerLines !== null) || nowMs - question.at >= ASK_WAIT_MS))
    setQuestion({ ...question, text: answerNow() });
  // On screen at once; said when no turn is close, or its call would wait behind the answer.
  const turnClose = turnAlong !== null && turns?.some((m) => m.along - turnAlong > -10 && m.along - turnAlong < ANSWER_CLEAR_M) === true;
  const answerSaidRef = useRef(0);
  useEffect(() => {
    if (!question?.text || muted || answerSaidRef.current === question.at) return;
    if (turnClose && nowMs - question.at < ANSWER_HELD_MS) return;
    if (say(question.text)) answerSaidRef.current = question.at;
  }, [question, muted, turnClose, nowMs]);
  if (question !== null && nowMs - question.at > ANSWER_SHOWN_MS) setQuestion(null);

  // Ève's small talk: a warm word in the calm stretches, as present as the
  // driver chose (Moi). Never near a stop, a turn or a connection, off route,
  // while she talks, or just before leaving again (see chatMoment).
  const chatRef = useRef<{ at: number; recent: string[] }>({ at: 0, recent: [] });
  // Where the bus is unknown (no GPS, a vague fix), a turn may be near: Ève keeps quiet.
  const turnAhead =
    turnAlong === null ? (turns?.length ?? 0) > 0 || step?.kind === "course" : turns?.some((m) => m.along - turnAlong > -30 && m.along - turnAlong < 600) === true;
  const chatStep = before ? "before" : (step?.kind ?? "end");
  const nextDeparture = step?.kind === "transfer" ? step.to.departure : step?.kind === "depot" ? step.end : null;
  useEffect(() => {
    if (muted || otherDay) return;
    const moment = chatMoment({
      presence: readPresence(),
      quietSec: (nowMs - Math.max(lastSpokeAt(), mountedAt)) / 1000,
      sinceChatSec: (nowMs - Math.max(chatRef.current.at, mountedAt)) / 1000,
      step: chatStep,
      speaking: eveSpeaking !== null,
      offRoute: offRoute || inDetour !== null,
      approaching,
      connectionNear: nearConnections.length > 0,
      turnAhead,
      lateMinutes: livePunct?.kind === "late" ? livePunct.minutes : 0,
      minutesToDeparture: nextDeparture !== null ? (nextDeparture - nowSec) / 60 : null,
    });
    if (!moment) return;
    const line = chatLine(moment, new Set(chatRef.current.recent));
    if (say(line, nowMs, "detente")) chatRef.current = { at: nowMs, recent: [...chatRef.current.recent, line].slice(-8) };
    // Checked once per clock tick; the other inputs are read as they are then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nowMs]);
  const lineStops = useMemo(
    (): readonly StopTime[] => (step?.kind === "course" ? step.leg.stops : step?.kind === "transfer" ? [step.to] : step?.kind === "depot" ? [step.at] : step?.kind === "end" && step.at ? [step.at] : []),
    [step],
  );
  // Follow the bus only near this step's route: at home the day before, the
  // phone's position says nothing about the run, so the map shows the step.
  const nearHere = busLat !== null && busLon !== null && (sim !== null || nearRoute(line, lineStops, [busLat, busLon]));
  const following = follow && nearHere && !before;
  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map) return;
    (map.getSource("stops") as GeoJSONSource | undefined)?.setData(
      featureCollection(
        lineStops.map((s, i) => ({
          type: "Feature",
          properties: {
            i,
            next: step?.kind === "transfer" || i === nextIdx,
            role: step?.kind === "depot" || step?.kind === "end" ? "depot" : step?.kind !== "course" ? "stop" : i === 0 ? "start" : i === lineStops.length - 1 ? "end" : "stop",
            passed: nextIdx !== null && i < nextIdx,
          },
          geometry: { type: "Point", coordinates: [s.stop.lon, s.stop.lat] },
        })),
      ),
    );
  }, [mapReady, line, lineStops, nextIdx, step]);

  // The route, cut where the bus is: driven part grey, the next stretch blue
  // with chevrons, up to where the course comes back over its own road; what
  // comes after is pale and dashed. Rounded to 10 m so the map is not redrawn
  // for every small GPS move.
  const cutAt = step?.kind === "course" && along !== null ? Math.round(along / 10) * 10 : null;
  const revisits = useMemo(() => routeRevisits(line), [line]);
  // A course is drawn on its matched road (real streets) when there is one;
  // the cut points stay distances along the TEC shape, as everywhere else.
  const road = step?.kind === "course" && step.leg.turns ? roads.get(`${step.leg.turns.routeId}:${step.leg.turns.pattern}`) : undefined;
  // The posted limit where the bus is, the driver's corrections first (same distances as the turns).
  const speedKey =
    step?.kind === "course" ? (step.leg.turns ? `${step.leg.turns.routeId}:${step.leg.turns.pattern}` : null) : step?.kind === "transfer" ? `${step.from.stop.id}>${step.to.stop.id}` : null;
  const stretches = speedKey === null ? undefined : speeds.get(speedKey);
  const speedRoad = useMemo(() => road ?? lineAsRoad(line), [road, line]);
  const speedCovers = useMemo(() => fixCovers(speedRoad, speedFixes), [speedRoad, speedFixes]);
  const parts = useMemo(() => {
    const end = nextStretchEnd(revisits, cutAt);
    return road ? splitRoad(road, cutAt, end) : splitRoute(line, cutAt, end);
  }, [line, road, cutAt, revisits]);
  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map) return;
    const asLine = (pts: readonly LatLon[]) =>
      featureCollection(pts.length > 1 ? [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: pts.map(lonLat) } }] : []);
    (map.getSource("route-done") as GeoJSONSource | undefined)?.setData(asLine(parts.done));
    (map.getSource("route") as GeoJSONSource | undefined)?.setData(asLine(parts.next));
    (map.getSource("route-later") as GeoJSONSource | undefined)?.setData(asLine(step?.kind === "depot" || step?.kind === "end" ? previewLine : parts.later));
  }, [mapReady, parts, previewLine, step?.kind]);

  useEffect(() => {
    const map = mapRef.current;
    // The empty run beside a depot may arrive after the step: frame again once it is there.
    const frameKey = idx * 10 + (preview.routed ? 2 : previewLine.length > 0 ? 1 : 0);
    if (!mapReady || !map || framedRef.current === frameKey) return;
    // While the camera follows the bus, the step counts as framed: a later pan
    // by the driver must not be undone by a jump to the whole route.
    if (following) {
      framedRef.current = frameKey;
      return;
    }
    const own = line.length > 0 ? line : [];
    const pts = [...own, ...previewLine, ...lineStops.map((s): LatLon => [s.stop.lat, s.stop.lon])];
    if (pts.length === 0) return;
    framedRef.current = frameKey;
    let [s, w, n, e] = [90, 180, -90, -180];
    for (const [lat, lon] of pts) {
      s = Math.min(s, lat);
      n = Math.max(n, lat);
      w = Math.min(w, lon);
      e = Math.max(e, lon);
    }
    // Following leaves a tilted, rotated camera with a large top padding: clear
    // them, or the whole route is framed from far away (zoomed out to the Netherlands).
    map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
    map.fitBounds([w, s, e, n], { padding: 48, maxZoom: 16, duration: 0, bearing: 0, pitch: 0 });
  }, [mapReady, idx, line, lineStops, following, previewLine, preview.routed]);

  // The colleagues' buses of the connections near, where the live feed puts them.
  const connectionBuses = followed.flatMap((n) => {
    const { bus } = verdictOf(n);
    return bus ? [{ line: n.c.line, lat: bus.vehicle.lat, lon: bus.vehicle.lon, bearing: bus.vehicle.bearing, trip: bus.vehicle.trip }] : [];
  });
  const connectionBusesKey = connectionBuses.map((b) => `${b.line}@${b.lat},${b.lon}`).join("|");
  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map) return;
    for (const b of connectionBuses) {
      const icon = `connection-bus-${b.line}`;
      if (map.hasImage(icon)) continue;
      const image = lineBadgeImage(b.line);
      if (image) map.addImage(icon, image, { pixelRatio: BADGE_RATIO });
    }
    (map.getSource("connection-buses") as GeoJSONSource | undefined)?.setData(
      featureCollection(
        connectionBuses.map((b) => ({ type: "Feature", properties: { icon: `connection-bus-${b.line}` }, geometry: { type: "Point", coordinates: [b.lon, b.lat] } })),
      ),
    );
    // The key says whether the buses moved; the list itself is rebuilt each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapReady, connectionBusesKey]);
  // The driver's own trips are left out: the white dot is already his bus.
  const hiddenTrips = new Set([...legs.map((l) => l.tripId), ...connectionBuses.map((b) => b.trip)].flatMap((t) => (t ? [tripKey(t)] : [])));
  const otherBuses = roadToday && showBuses ? mapBuses(live?.now ?? null, hiddenTrips, nowMs) : [];
  const otherBusesKey = JSON.stringify([otherBuses, connectionBusesKey]);
  useEffect(() => {
    if (mapReady && mapRef.current) drawMapBuses(mapRef.current, otherBuses, connectionBuses);
    // The key says whether the buses moved; the lists themselves are rebuilt each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapReady, otherBusesKey]);

  // The bus and, while following, the camera: bus low on the screen, facing the road.
  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map) return;
    (map.getSource("bus") as GeoJSONSource | undefined)?.setData(
      featureCollection(busLat !== null && busLon !== null ? [{ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [busLon, busLat] } }] : []),
    );
    if (busLat === null || busLon === null || !following) return;
    const h = map.getContainer().clientHeight;
    map.easeTo({
      center: [busLon, busLat],
      zoom: 17,
      bearing: busHeading ?? map.getBearing(),
      pitch: 45,
      padding: { top: Math.round(h * 0.45), bottom: 0, left: 0, right: 0 },
      duration: sim ? 250 : 900,
      easing: (t) => t,
    });
  }, [mapReady, busLat, busLon, busHeading, following, sim]);

  const resumeGuidance = () => {
    setManual(backIdx === timeIdx ? null : backIdx);
    setPeek(null);
    setFollow(true);
    framedRef.current = -1;
  };
  // "Revenir à l'étape en cours": every step chosen by hand is forgotten, the clock and the bus's place decide
  // again. Always available, also after a "Suivant" that moved on for good (22/12: greyed out then).
  const agreed = otherDay ? 0 : followedStep(steps, nowSec, late);
  // A change of quai already made is behind, even ahead of time.
  const followIdx = !otherDay && agreed <= quaiDone ? quaiDone + 1 : agreed;
  const followClock = () => {
    setManual(null);
    setPeek(null);
    setFromStop(null);
    setDoneIdx(followIdx > agreed ? quaiDone : -1);
    setFollow(true);
    framedRef.current = -1;
    // Ève says the step again, even the same one: the driver hears where he is.
    lastStepSaidRef.current = "";
    askedStepRef.current = true;
  };
  const comeBackAlone = useEffectEvent(() => {
    if (!muted) say("Tu roules toujours : je reprends le guidage.");
    resumeGuidance();
  });
  useEffect(() => {
    if (!comeBack) return;
    const t = setTimeout(comeBackAlone, 0);
    return () => clearTimeout(t);
  }, [comeBack]);

  // Rolling, Ève's sentence only takes room: it comes back once the bus has stood still a while
  // (not at every stop, or the map would jump). No GPS speed: it stays, as before.
  const onTheMove = step?.kind === "course" || step?.kind === "transfer" ? (sim ? sim.speed > 0 : fix?.speed != null && fix.speed > ROLLING_MS) : false;

  // Off the course, in a diversion or on an unsure position, no limit at all rather than the wrong road's.
  const speedAlong = peeking || inDetour !== null || turnAlong === null || !stretches ? null : turnAlong;
  const limit = speedAlong !== null && stretches ? postedLimitAt(stretches, speedCovers, speedAlong) : null;
  const [speedPick, setSpeedPick] = useState<string | null>(null);
  const [speedNoticed, setSpeedNoticed] = useFlag(SPEED_NOTICE_KEY);
  // In a simulation nobody is driving: choosing is always allowed.
  const handsFree = sim !== null || !onTheMove;
  if (!handsFree && speedPick !== null) setSpeedPick(null);
  const pickedFix = handsFree && speedPick !== null ? speedFixes.find((f) => f.id === speedPick) : undefined;
  const toChoose = speedFixes.filter((f) => f.kmh === null);
  const tapSpeed = () => {
    if (!limit || speedAlong === null || !stretches) return;
    if (limit.fix && (handsFree || limit.fix.kmh === null)) {
      // Rolling, a second tap takes the report back; standing, the choice opens.
      if (handsFree) setSpeedPick(limit.fix.id);
      else removeSpeedFix(limit.fix.id);
      return;
    }
    let behind: string | undefined;
    if (leg) leg.stops.forEach((st, i) => { if ((alongs[i] ?? Infinity) <= speedAlong) behind = displayStopName(st.stop.name); });
    const place = leg ? `Ligne ${badge?.shortName ?? ""}${behind ? `, après ${behind}` : ""}` : `À vide vers ${step?.kind === "transfer" ? displayStopName(step.to.stop.name) : "le départ"}`;
    const fix = reportSpeed(fixPath(speedRoad, stretches, speedCovers, speedAlong), place, limit.kmh);
    if (fix && handsFree) setSpeedPick(fix.id);
  };
  useEffect(() => {
    const t = setTimeout(() => setAtRest(!onTheMove), onTheMove ? 0 : REST_MS);
    return () => clearTimeout(t);
  }, [onTheMove]);

  if (!step) return null;

  // Waiting for a departure (not a stop on the way): the stop name gets the whole width, the time moves up.
  const parked = atRest && (before || step.kind !== "course" || nextIdx === 0);
  const eveNow = liveLayover || waiting ? nowSec : undefined;
  const eveLine = atRest ? (restLine(step, steps[idx + 1], { before, waiting, nowSec: eveNow }) ?? stepSentence(step, steps[idx + 1], eveNow, false, waiting)) : "";
  const eveText = question ? (question.text ?? "Je regarde…") : atRest ? `«\u00a0${eveLine}\u00a0»` : askedSoon ? "Où est ma correspondance ?" : "Où j'en suis ?";

  // Same silences as the voice: nothing shown off the line, in a diversion or without a position.
  const turnShown = turnAlong !== null && turns?.length && !peeking && !offRoute && !inDetour ? nextTurn(turns, turnAlong) : null;
  const firstCourse = steps.find((s) => s.kind === "course");

  const pickedStop = picked && picked.step === idx ? lineStops[picked.stop] : undefined;
  const pickedAlong = pickedStop && leg && picked ? alongs[picked.stop] : undefined;
  // Face the road as the bus arrives at the stop.
  const pickedHeading = leg && pickedAlong !== undefined ? headingAlong(leg.line, Math.max(0, pickedAlong - 25)) : null;

  const mode = before ? { label: "Avant le service", tone: "pause" as const } : modeOf(step, atTerminus);
  const badge = leg?.route ?? null;
  // Which departure the big time is about: the next course's.
  const nextLine = nextStep?.kind === "course" ? nextStep.leg.route?.shortName : undefined;
  const lastOfLeg = leg ? leg.stops[leg.stops.length - 1] : undefined;
  const destination =
    step.kind === "course"
      ? shortDestination(displayStopName(step.leg.headsign))
      : step.kind === "transfer"
        ? `vers ${shortDestination(stopLabel(step.to.stop))}`
        : step.kind === "depot"
          ? depotLabel(step.at.stop)
          : `Service ${service} terminé`;

  const startSim = (at: number) => {
    hushEve("simulation moved");
    setManual(null);
    setFix(null);
    setFollow(true);
    setPausedSpeed(null);
    setSim((prev) => ({ base: at, t0: Date.now(), speed: prev?.speed || pausedSpeed || SIM_SPEED }));
  };
  const changeSpeed = () => {
    const now = Date.now();
    setPausedSpeed(null);
    setSim((prev) => (prev ? withSpeed(prev, nextSimSpeed(prev.speed || pausedSpeed || SIM_SPEED), now) : prev));
  };
  const togglePause = () => {
    const now = Date.now();
    if (!sim) return;
    if (sim.speed === 0) {
      // The tap gives Ève her voice back (iOS needs it after a cut).
      wakeEve();
      setSim(withSpeed(sim, pausedSpeed ?? SIM_SPEED, now));
      setPausedSpeed(null);
    } else {
      // Paused means still: the bus and Ève both stop, mid-sentence if need be.
      hushEve("simulation paused");
      setPausedSpeed(sim.speed);
      setSim(withSpeed(sim, 0, now));
    }
  };
  // Stopping really stops: the voice is cut at once. A simulation opened on its
  // own (discovery, "Simuler") closes; one started from the real drive gives it
  // back, without reading out the real step.
  const stopSim = () => {
    hushEve("simulation stopped");
    setPausedSpeed(null);
    if (simulate) {
      onClose();
      return;
    }
    quietNextStepRef.current = true;
    setSim(null);
  };
  // Back from silence: wake both voices inside this tap, and say so.
  const unmute = () => {
    setMuted(false);
    setVoiceWaits(false);
    wakeEve();
    // Queued, not sayNow: that would cancel the unlocking utterance just spoken.
    say("Je reprends.");
  };
  const goTo = (target: number) => {
    const t = steps[Math.max(0, Math.min(steps.length - 1, target))];
    if (!t) return;
    // A second past its start, so the step shown really is the next one.
    if (sim) startSim(t.start + 1);
    else {
      // Looking ahead or back: the camera follows the bus when it is near that
      // step (at the terminus, "Suivant" shows the next course from where the bus
      // stands), otherwise it frames that step's route and stops.
      const at = Date.now();
      const to = steps.indexOf(t);
      setPeek((p) => ({ from: p && peeking ? p.from : idx, at }));
      // Going back undoes a "Suivant" that had moved on.
      setDoneIdx((d) => Math.min(d, to - 1));
      setManual(to);
      setFollow(true);
      framedRef.current = -1;
    }
  };

  // The connection's bus is often off this close-up map: its side and distance are told on it.
  const linked = connectionBuses[0];
  const linkedBus =
    linked && busPos && busHeading !== null && !offRoute && !joining && !peeking ? { line: linked.line, ...busWay(busPos, busHeading, [linked.lat, linked.lon]) } : null;

  // Rendered on the body: an animated card around the caller must never trap this full-screen view.
  return createPortal(
    <div className="drive" role="dialog" aria-modal="true" aria-label={`Mode conduite, service ${service}`}>
      {confirmSheet}
      <header className={`drive-top tone-${mode.tone}`}>
        <button type="button" className="drive-exit" onClick={() => void leave()} aria-label="Quitter le mode conduite et revenir à l'accueil">
          <ArrowLeft className="ico" aria-hidden="true" />
        </button>
        {badge ? (
          <span className="drive-badge" style={{ background: `#${badge.color}`, color: `#${badge.textColor}` }}>
            {badge.shortName}
          </span>
        ) : (
          <span className="drive-badge drive-badge-empty" aria-hidden="true">
            {/* An icon, not "…": three dots read as a menu button (test of 2026-12-20). */}
            {step.kind === "end" ? <Flag className="ico" /> : step.kind === "depot" ? <Warehouse className="ico" /> : <Route className="ico" />}
          </span>
        )}
        <div className="drive-head">
          <p className="drive-dest">{destination}</p>
          <p className="drive-mode">
            {/* On the line, on time or late says it all; the other modes keep their name. */}
            {punct && mode.tone === "line" ? (
              <span className={`drive-punct punct-${punct.kind}`}>{punctualityLabel(punct)}</span>
            ) : (
              <>
                {mode.label}
                {punct && <span className={`drive-punct punct-${punct.kind}`}> · {punctualityLabel(punct)}</span>}
              </>
            )}
          </p>
        </div>
        <span className={`drive-gps gps-${sim ? "sim" : rough ? "rough" : gps}`}>
          {sim ? (
            // Speed and pause live in the simulation bar below: here only the mode (test of 2026-12-20: shown twice).
            <span className="drive-speed">{sim.speed === 0 ? "Simulation en pause" : "Simulation"}</span>
          ) : gps === "ok" && fix ? (rough ? `Approx. ±${Math.round(fix.accuracy)} m` : null) : gps === "denied" ? "GPS refusé" : gps === "unavailable" ? "GPS absent" : "GPS…"}
          <span className="clock">{formatClock(wallClock(nowSec))}</span>
        </span>
      </header>

      <div className="drive-view">
      {turnShown && <TurnBanner turn={turnShown} />}
      <div className="drive-map">
        <div ref={mapBox} className={`drive-map-canvas${mapReady ? "" : " is-loading"}`} />
        {!mapReady &&
          (mapError || mapSlow ? (
            <div className="drive-map-cover" role="status">
              <p className="drive-map-cover-title">
                <MapPinOff className="ico" aria-hidden="true" /> Carte indisponible · Guidage actif
              </p>
              <p className="drive-map-cover-help">Les arrêts, les heures et la voix continuent.</p>
              <button
                type="button"
                className="btn drive-map-retry"
                onClick={() => {
                  setMapError(false);
                  setMapSlow(false);
                  setMapTry((n) => n + 1);
                }}
              >
                <RotateCw className="ico" aria-hidden="true" /> Réessayer
              </button>
            </div>
          ) : (
            <div className="drive-map-cover" role="status">
              <p className="drive-map-cover-title">Chargement du tracé…</p>
              {badge && <p className="drive-map-cover-help">Ligne {badge.shortName} · {destination}</p>}
            </div>
          ))}
        {peeking && (
          <p className="drive-off drive-joining" role="status">
            Tu regardes une autre étape : Ève ne guide plus
          </p>
        )}
        {!peeking && offRoute && <p className="drive-off">Hors du tracé de la ligne</p>}
        {!peeking && joining && firstStopOfLeg && (
          <p className="drive-off drive-joining">
            Rejoins le départ : {stopLabel(firstStopOfLeg.stop)} à {formatClock(firstStopOfLeg.departure)}
          </p>
        )}
        {/* One big button at a time: the touch that brings the voice back also keeps the screen on. */}
        {!(voiceWaits && muted) && <ScreenOffWarning state={screen} />}
        {voiceWaits && muted && (
          <button type="button" className="btn btn-big btn-go drive-voice-back" onClick={unmute}>
            Remettre la voix d'Ève{screen === "error" || screen === "lost" ? " et garder l'écran allumé" : ""}
          </button>
        )}
        {!sim && (longOff || step?.kind === "end") && (
          <a
            className="btn drive-switch"
            href="#/course"
            onClick={() => {
              // Leaving the drive first: the course screen opens on its own.
              onClose();
            }}
          >
            {step?.kind === "end" ? "Rouler une autre course" : "Pas ce parcours ? Autre course"}
          </a>
        )}
        {pickedStop && (
          <div className="drive-stopcard" role="dialog" aria-label={`Arrêt ${displayStopName(pickedStop.stop.name)}`}>
            <div className="drive-stopcard-head">
              <p className="drive-stopcard-name">
                {stopLabel(pickedStop.stop)} <span className="muted clock">{formatClock(pickedStop.departure)}</span>
              </p>
              <button type="button" className="btn btn-ghost drive-stopcard-close" aria-label="Fermer" onClick={() => setPicked(null)}>
                <X className="ico" aria-hidden="true" />
              </button>
            </div>
            <a className="btn btn-big" href={streetViewUrl(pickedStop.stop.lat, pickedStop.stop.lon, pickedHeading)} target="_blank" rel="noopener noreferrer">
              Voir l'arrêt (Street View)
            </a>
            <p className="muted small">Google Maps : à regarder à l'arrêt, pas en roulant.</p>
            {leg && (
              <button
                type="button"
                className="btn btn-big"
                onClick={() => {
                  setPicked(null);
                  if (sim) startSim(pickedStop.departure - 20);
                  else {
                    // Driving from here: this course, this stop next, the camera on the bus.
                    if (picked) setFromStop({ step: idx, stop: picked.stop });
                    setManual(idx);
                    setFollow(true);
                    framedRef.current = -1;
                    if (!muted) sayNow(`D'accord, je te guide à partir de ${displayStopName(pickedStop.stop.name)}.`);
                  }
                }}
              >
                Guider à partir d'ici
              </button>
            )}
          </div>
        )}
        {limit && !pickedStop && !pickedFix && <SpeedSign limit={limit} onTap={tapSpeed} />}
        {/* Once the bus has stood a while: what was reported on the road, one tap away. */}
        {!limit?.fix && toChoose[0] && atRest && following && !sim && !pickedStop && !pickedFix && (
          <button type="button" className={`btn speed-todo${limit ? " is-beside" : ""}`} onClick={() => setSpeedPick(toChoose[0]?.id ?? null)}>
            {toChoose.length > 1 ? `${toChoose.length} vitesses à corriger` : "1 vitesse à corriger"}
          </button>
        )}
        {!speedNoticed && handsFree && !pickedStop && !pickedFix && !(voiceWaits && muted) && <SpeedNotice onOk={() => setSpeedNoticed(true)} />}
        {linkedBus && (
          <p className="drive-link-bus">
            <ArrowUp className="ico" style={{ rotate: `${Math.round(linkedBus.turn)}deg` }} aria-hidden="true" />
            <strong>{linkedBus.line}</strong> {linkedBus.side} · {formatDistance(linkedBus.metres)}
          </p>
        )}
        {!following && nearHere && !before && !peeking && (
          <button type="button" className="btn drive-recenter" onClick={resumeGuidance}>
            Recentrer
          </button>
        )}
      </div>
      </div>

      <section className={`drive-next${parked ? " is-parked" : ""}`} aria-live="polite">
        {before && firstStart !== undefined ? (
          <>
            <p className="drive-label">{step.kind === "course" ? "Premier départ" : "Prise de service"} · {untilLabel(firstStart - nowSec, ymd, localYmd(nowMs))}</p>
            <p className="drive-stop">{step.kind === "course" ? step.leg.stops[0] && stopLabel(step.leg.stops[0].stop) : step.kind === "depot" ? depotLabel(step.at.stop) : ""}</p>
            <p className="drive-time clock">{formatClock(firstStart)}</p>
            {step.kind !== "course" && firstCourse?.kind === "course" && firstCourse.leg.stops[0] && (
              <p className="drive-first">
                Premier départ {formatClock(firstCourse.leg.stops[0].departure)}, {stopLabel(firstCourse.leg.stops[0].stop)}
              </p>
            )}
          </>
        ) : step.kind === "course" && nextStop ? (
          <>
            <p className="drive-label">{nextIdx === step.leg.stops.length - 1 ? "Terminus" : nextIdx === 0 ? `Premier arrêt${liveDrive && nowSec < nextStop.departure ? ` · ${untilLabel(nextStop.departure - nowSec, ymd, localYmd(nowMs))}` : ""}` : "Prochain arrêt"}</p>
            <p className="drive-stop">{stopLabel(nextStop.stop)}</p>
            {/* Orange only when the bus is really off its time (test of 2026-12-20: orange while "À l'heure"). */}
            <p className={`drive-time clock${livePunct && livePunct.kind !== "on-time" ? " is-off" : ""}`}>
              {livePunct && livePunct.kind !== "on-time" && <Clock className="ico drive-time-ico" aria-label={punctualityLabel(livePunct)} />}
              {formatClock(nextIdx === 0 ? nextStop.departure : nextStop.arrival)}
              {nextDistance !== null && <span className="drive-dist">{formatDistance(nextDistance)}</span>}
            </p>
            {forecast && <p className="drive-first">{forecast.label}</p>}
            {nearConnections.map((n) => {
              const { verdict, bus } = verdictOf(n);
              const role = connectionRoleLabel(n.c);
              return (
                <div key={n.key} className={`drive-connection drive-connection-${verdict.tone}`}>
                  <p className="drive-connection-verdict">{verdict.label}</p>
                  {bus && <p className="drive-connection-bus">{connectionBusLabel(n.c.line, bus, bus.motion)}</p>}
                  <p className="drive-connection-sheet">
                    Correspondance{role ? ` · ${role}` : ""} · {connectionLabel(n.c)}
                  </p>
                </div>
              );
            })}
            {inDetour ? (
              <p className="drive-detour" role="alert">
                <TriangleAlert className="ico" aria-hidden="true" /> Déviation TEC : suis les panneaux
              </p>
            ) : (
              notices[0] && <p className="drive-detour"><TriangleAlert className="ico" aria-hidden="true" /> {alertLabel(notices[0])}</p>
            )}
          </>
        ) : step.kind === "course" ? (
          <>
            <p className="drive-label">Course terminée</p>
            {lastOfLeg && <p className="drive-stop">{stopLabel(lastOfLeg.stop)}</p>}
          </>
        ) : step.kind === "transfer" ? (
          <>
            <p className="drive-label">{nextLine ? `Départ ligne ${nextLine}` : "Prochain départ"} · {untilLabel(step.to.departure - nowSec, ymd, localYmd(nowMs))}</p>
            <p className="drive-stop">{stopLabel(step.to.stop)}</p>
            <p className="drive-time clock">{formatClock(step.to.departure)}</p>
            {deadhead && deadhead.status !== "confirmed" && (
              <p className="muted small">Tracé calculé, à confirmer{deadhead.note ? ` : ${deadhead.note}` : "."}</p>
            )}
          </>
        ) : step.kind === "depot" ? (
          <>
            <p className="drive-label">{step.phase === "prise" ? "Prise de service" : "Coupure"} · départ du dépôt {untilLabel(step.end - nowSec, ymd, localYmd(nowMs))}</p>
            <p className="drive-stop">{depotLabel(step.at.stop)}</p>
            <p className="drive-time clock">{formatClock(step.end)}</p>
          </>
        ) : (
          <>
            <p className="drive-label">Fin de service</p>
            <p className="drive-stop">{step.at ? stopLabel(step.at.stop) : "Retour au dépôt"}</p>
          </>
        )}
        {/* The one Ève of this screen: she writes what counts, one touch asks where the connection is, another closes the answer. */}
        <button
          type="button"
          className={`drive-eve${eveText.length > LONG_LINE ? " is-long" : ""}${question || atRest ? "" : " is-rolling"}`}
          onClick={() => setQuestion(question ? null : { at: Date.now(), text: null })}
        >
          <EveAvatar
            className="drive-eve-face"
            talking={!muted && eveSpeaking !== null}
            mood={driveMood({
              speaking: muted ? null : eveSpeaking,
              offRoute,
              lateMinutes: livePunct?.kind === "late" ? livePunct.minutes : 0,
              connectionNear: nearConnections.length > 0,
              preparing: prep.state.status === "running",
              step: before ? "before" : step.kind,
            })}
          />
          <span className="drive-eve-line">
            {question || atRest ? <><strong>Ève :</strong> {eveText} </> : null}
            {/* Says it is a button: without it, only a face on the map was understood as one (test of 2026-12-26). */}
            <span className="drive-eve-cue">
              {question ? <><X className="ico" aria-hidden="true" /> Fermer</> : <><MessageCircle className="ico" aria-hidden="true" /> Demander à Ève</>}
            </span>
            {question || atRest ? null : <span className="drive-eve-ask">{eveText}</span>}
          </span>
        </button>
      </section>

      <nav className="drive-actions">
        {sim && (
          <div className="drive-simbar" role="group" aria-label="Commandes de la simulation">
            <button type="button" className="drive-simbtn" aria-pressed={sim.speed === 0} onClick={togglePause}>
              {sim.speed === 0 ? (
                <>
                  <svg className="drive-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5l12 7-12 7z" /></svg>
                  Reprendre
                </>
              ) : (
                <>
                  <svg className="drive-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14M16 5v14" /></svg>
                  Pause
                </>
              )}
            </button>
            <button type="button" className="drive-simbtn" onClick={changeSpeed} aria-label={`Vitesse ×${sim.speed || pausedSpeed || SIM_SPEED}. Toucher pour changer`}>
              ×{sim.speed || pausedSpeed || SIM_SPEED}
            </button>
            <button type="button" className="drive-simbtn drive-simbtn-stop" onClick={stopSim}>
              <svg className="drive-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6h12v12H6z" /></svg>
              Arrêter
            </button>
          </div>
        )}
        <button type="button" className="drive-btn" aria-expanded={menu} onClick={() => setMenu((m) => !m)}>
          <svg className="drive-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
          Menu
        </button>
        {/* Same place as "Suivant": a second touch undoes the first. Further steps are in the menu. */}
        {peeking ? (
          <button type="button" className="drive-btn drive-btn-main" onClick={resumeGuidance}>
            Reprendre
          </button>
        ) : (
          <button type="button" className="drive-btn drive-btn-main" onClick={() => goTo(idx + 1)} disabled={idx >= steps.length - 1}>
            Suivant
          </button>
        )}
        <button
          type="button"
          className="drive-btn"
          aria-pressed={muted}
          aria-label={muted ? "Voix coupée. Toucher pour remettre la voix" : "Son actif. Toucher pour couper la voix"}
          onClick={() => {
            if (!muted) {
              setMuted(true);
              return;
            }
            unmute();
          }}
        >
          {/* The button shows the state (a muted speaker while Ève still talked read backwards). */}
          {muted ? <VolumeX className="drive-ico" aria-hidden="true" /> : <Volume2 className="drive-ico" aria-hidden="true" />}
          {muted ? "Muet" : "Son actif"}
        </button>
      </nav>

      {/* Over the whole screen, not in the map: every choice stays in sight on a phone held upright. */}
      {pickedFix && <SpeedPickCard fix={pickedFix} onClose={() => setSpeedPick(null)} />}

      {menu && (
        <div className="drive-menu" role="menu">
          {!sim && (
            <button type="button" role="menuitem" className="btn btn-big drive-sync" disabled={!liveDrive && manual === null} onClick={() => { setMenu(false); followClock(); }}>
              Revenir à l'étape en cours
              <small>{followIdx === idx ? "Tu y es : " : ""}{stepBrief(steps[followIdx])}</small>
            </button>
          )}
          <div className="drive-menu-pair">
            <button type="button" role="menuitem" className="btn btn-ghost" disabled={idx === 0} onClick={() => { setMenu(false); goTo(idx - 1); }}>
              Étape précédente
            </button>
            {!sim && (
              <button type="button" role="menuitem" className="btn btn-ghost" disabled={idx >= steps.length - 1} onClick={() => { setMenu(false); goTo(idx + 1); }}>
                Étape suivante
              </button>
            )}
          </div>
          {/* Pause and Arrêter are already in the simulation bar: the menu does not repeat them (test of 2026-12-20). */}
          {sim && (
            <button type="button" role="menuitem" className="btn btn-ghost" onClick={() => { setMenu(false); startSim((steps[0]?.start ?? 0) - 20); }}>
              Recommencer la journée depuis le début
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            className="btn btn-ghost"
            disabled={prep.state.status === "running" || !prep.online}
            onClick={() => {
              setMenu(false);
              prepAsked.current = true;
              if (!muted) sayNow("Je prépare ta journée : carte, tracés et voix. Reste sur cet écran.");
              void prep.run();
            }}
          >
            {prep.state.status === "running"
              ? prepareLabel(prep.state)
              : prep.state.status === "done" && prep.state.complete
                ? "Préparer ma journée (prête, refaire)"
                : !prep.online
                  ? "Préparer ma journée (pas de réseau)"
                  : "Préparer ma journée"}
          </button>
          <button type="button" role="menuitemcheckbox" aria-checked={everyStop} className="btn btn-ghost" onClick={() => { setMenu(false); setEveryStop((v) => !v); }}>
            {everyStop ? "Annoncer seulement l'essentiel" : "Annoncer chaque arrêt"}
          </button>
          <div className="drive-menu-group" role="group" aria-label="Carte">
            <p className="drive-menu-label">Carte</p>
            <MapThemeChoice value={mapTheme} onChange={(t) => { setMenu(false); setMapTheme(t); }} />
            {!sim && (
              <button type="button" role="menuitemcheckbox" aria-checked={showBuses} className="btn btn-ghost" onClick={() => { setMenu(false); setShowBuses(!showBuses); }}>
                {showBuses ? "Cacher les autres bus" : "Montrer les autres bus en direct"}
              </button>
            )}
          </div>
          {!sim && (
            <button
              type="button"
              role="menuitem"
              className="btn btn-ghost"
              onClick={() => {
                // Service changed or finished: pick any other course of the day.
                onClose();
                window.location.hash = "#/course";
              }}
            >
              Rouler une autre course
            </button>
          )}
          {!sim && (
            <button type="button" role="menuitem" className="btn btn-ghost" onClick={() => { setMenu(false); startSim((step.kind === "end" ? (steps[0]?.start ?? 0) : step.start) - 20); }}>
              Simuler cette étape (à l'arrêt)
            </button>
          )}
          <button type="button" role="menuitem" className="btn btn-ghost" onClick={() => { setMenu(false); void leave(); }}>
            Quitter le mode conduite
          </button>
        </div>
      )}
    </div>,
    document.body,
  );
}
