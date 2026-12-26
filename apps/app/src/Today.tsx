import { Fragment, Suspense, lazy, useEffect, useEffectEvent, useMemo, useState, type ReactNode } from "react";
import { Pencil, Play, TriangleAlert } from "lucide-react";
import {
  connectionLabel,
  connectionRoleLabel,
  courseFront,
  decodePolyline,
  dutyServices,
  feedCovers,
  firstDutyDate,
  dayGpx,
  formatClock,
  gpxDocument,
  gpxFileName,
  haversine,
  headingAlong,
  parseServiceTime,
  planDutyDay,
  versionDayMask,
  stopLabel,
  toServiceDate,
  tripGpx,
  vehicleChanges,
  type CourseMatch,
  type DutyEntry,
  type DutyPlan,
  type DutySelection,
  type DutyVersion,
  dayCodeOn,
  type LatLon,
  type Stop,
  type VehicleChange,
  displayStopName,
} from "@copibus/core";
import type { DriveLeg } from "./Drive.tsx";
import { markResumed, noteProgress, rememberDrive, resumesAlone, savedProgress, wasDriving, type DriveProgress } from "./driveSession.ts";
import { sayNow, smile as withSmile } from "./Mascot.tsx";
import { PrepareDay } from "./PrepareDay.tsx";
import { Illustration } from "./Illustration.tsx";
import { useAlerts } from "./alerts.ts";
import { takeStart } from "./startRequest.ts";
import { TecNotices, courseNotices, noticeFlag } from "./TecNotice.tsx";
import { FixPanel } from "./FixPanel.tsx";
import { applyCorrections, readCorrections, useCorrections } from "./corrections.ts";
import { DayNav, FreeCourseLink, GoToLink, ServiceCard, type DayStart, ServiceSheet } from "./ServiceCard.tsx";
import { WeekStrip } from "./WeekStrip.tsx";
import { cachedCourseMatches, dayStatus } from "./dayStatus.ts";
import { planHours, readPlanDay } from "./planning.ts";
import { secondsSinceMidnight } from "./clock.ts";
import { dayStillPicked, useServiceDay } from "./serviceDay.ts";
import { useToday } from "./useToday.ts";
import { stopLinks, useStreetViews } from "./streetViews.ts";
import {
  DAY_CODE_LABELS,
  REGION,
  clock,
  formatYmd,
  savedOrPlannedService,
  preparedSlot,
  clearRequestedDay,
  currentStepIndex,
  peekRequestedDay,
  savedVersionId,
  specialDaySheet,
  useDayChoices,
  useDuties,
  useNetwork,
  ymdToDate,
} from "./data.ts";

const Drive = lazy(() => import("./Drive.tsx"));

/** How often the open step follows the clock. */
const AUTO_ADVANCE_MS = 30_000;

const longDate = new Intl.DateTimeFormat("fr-BE", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

function SelectionAlert({ selection, service, ymd }: { selection: Exclude<DutySelection, { status: "found" }>; service: string; ymd: string }) {
  let title: string;
  let text: string;
  switch (selection.status) {
    case "day-unknown":
      title = "Type de jour inconnu";
      text =
        selection.reason === "no-service"
          ? "Aucun bus TEC ne roule ce jour-là dans les données chargées, ou ce jour sort de la période couverte."
          : selection.reason === "conflict"
            ? "Les données TEC donnent deux types de jour différents pour cette date."
            : "Les données TEC utilisent pour ce jour un code que Copibus ne connaît pas.";
      break;
    case "ambiguous":
      title = "Plusieurs versions possibles";
      text = `${selection.candidates.length} versions du service ${service} correspondent à ce jour. Copibus ne choisit pas à ta place : vérifie ta feuille de service.`;
      break;
    case "no-version":
      title = "Aucune version pour ce jour";
      text =
        selection.reason === "unknown-service"
          ? `Le service ${service} n'est pas dans tes services.`
          : selection.reason === "special-day"
            ? `Le ${formatYmd(ymd)} est un jour spécial (${DAY_CODE_LABELS[selection.dayCode]}, horaire particulier). Seule une version lue pour cette date précise peut servir.`
            : `Aucune version du service ${service} ne couvre ce jour (${DAY_CODE_LABELS[selection.dayCode]}).`;
      break;
  }
  return (
    <div className="card alert" role="alert">
      <p>
        <strong>{title}</strong>
      </p>
      <p>{text}</p>
      <p className="muted small">Choisis la bonne version ci-dessus d'après ta feuille de service, ou fie-toi à la feuille papier.</p>
    </div>
  );
}

/** Two poles closer than this belong to the same place (a station, a square). */
const SAME_PLACE_M = 400;


function StreetViewLink({ stop, heading, label }: { stop: Stop; heading: number | null; label: string }) {
  return stopLinks(useStreetViews(), stop, heading).map(({ kind, href }, i) => (
    <Fragment key={kind}>
      {i > 0 && " · "}
      <a className="sv-link" href={href} target="_blank" rel="noopener noreferrer">
        {kind === "street" ? label : "Voir sur la carte"}
      </a>
    </Fragment>
  ));
}

/** The route as a small map: equirectangular projection, start and end marked. */
function RouteTrace({ line, label }: { line: readonly LatLon[]; label: string }) {
  if (line.length < 2) return null;
  const lats = line.map((p) => p[0]);
  const lons = line.map((p) => p[1]);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLon = Math.min(...lons);
  const maxLon = Math.max(...lons);
  const k = Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180);
  const w = Math.max((maxLon - minLon) * k, 1e-6);
  const h = Math.max(maxLat - minLat, 1e-6);
  const size = 300;
  const pad = 12;
  const scale = (size - 2 * pad) / Math.max(w, h);
  const vw = w * scale + 2 * pad;
  const vh = h * scale + 2 * pad;
  const xy = (p: LatLon): [number, number] => [pad + (p[1] - minLon) * k * scale, pad + (maxLat - p[0]) * scale];
  const points = line.map((p) => xy(p).map((n) => n.toFixed(1)).join(",")).join(" ");
  const first = line[0];
  const last = line[line.length - 1];
  if (!first || !last) return null;
  const [sx, sy] = xy(first);
  const [ex, ey] = xy(last);
  return (
    <svg className="trace" viewBox={`0 0 ${vw.toFixed(1)} ${vh.toFixed(1)}`} role="img" aria-label={label}>
      <polyline points={points} fill="none" stroke="var(--accent)" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={sx} cy={sy} r="6" fill="var(--ok)" />
      <circle cx={ex} cy={ey} r="6" fill="var(--danger)" />
    </svg>
  );
}

function downloadGpx(title: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: "application/gpx+xml" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = gpxFileName(title);
  document.body.append(a);
  a.click();
  a.remove();
  // Safari (iOS) starts the download after click() returns: revoking the URL
  // right away makes the button do nothing on the iPhone.
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

type FoundCourse = Extract<CourseMatch, { status: "found" }>;

/** Line badge and course number in a step's head: [64] course 16. */
function CourseTag({ course, match }: { course: string; match: CourseMatch | null }) {
  const route = match?.status === "found" ? match.pkg.route : null;
  return (
    <span className="step-course">
      {route && (
        <span className="line-badge" style={{ background: `#${route.color}`, color: `#${route.text_color}` }}>
          {route.short_name}
        </span>
      )}
      <span className="step-course-num">{route && course.startsWith(`${route.short_name}-`) ? `course ${course.slice(route.short_name.length + 1)}` : course}</span>
    </span>
  );
}

function CourseDetail({ course, match, start }: { course: string; match: FoundCourse; start: string }) {
  const { trip, pkg } = match;
  const shape = useMemo(() => {
    const pattern = pkg.patterns[trip.pattern];
    return pattern ? decodePolyline(pattern.shape) : [];
  }, [pkg, trip.pattern]);
  const first = trip.times[0];
  const last = trip.times[trip.times.length - 1];
  if (!first || !last) return null;
  const middle = trip.times.slice(1, -1);
  const heading = (distM: number) => (shape.length > 1 ? headingAlong(shape, distM) : null);
  return (
    <div className="course">
      <p className="course-head">
        <span className="line-badge" style={{ background: `#${pkg.route.color}`, color: `#${pkg.route.text_color}` }}>
          {pkg.route.short_name}
        </span>
        <span>
          Course {course} · direction <strong>{displayStopName(trip.headsign)}</strong>
        </span>
      </p>
      {!match.departsAtStart && (
        <p className="warn" role="alert">
          L'horaire TEC fait partir cette course à {formatClock(first.departure)}, ta feuille dit {clock(start)}. Vérifie
          ta feuille de service.
        </p>
      )}
      <ol className="course-ends">
        <li>
          <span className="clock">{formatClock(first.departure)}</span>
          <span>
            <span className="muted small">Départ</span> <strong>{stopLabel(first.stop)}</strong>
            <br />
            <StreetViewLink stop={first.stop} heading={heading(first.dist_m)} label="Voir l'arrêt (Street View)" />
          </span>
        </li>
        <li>
          <span className="clock">{formatClock(last.arrival)}</span>
          <span>
            <span className="muted small">Terminus</span> <strong>{stopLabel(last.stop)}</strong>
            <br />
            <StreetViewLink stop={last.stop} heading={heading(last.dist_m)} label="Voir l'arrêt (Street View)" />
          </span>
        </li>
      </ol>
      {middle.length > 0 && (
        <details className="trip">
          <summary>Arrêts intermédiaires ({middle.length})</summary>
          <ol className="stops">
            {middle.map((t, i) => (
              <li key={`${t.stop.id}-${i}`}>
                <span className="clock">{formatClock(t.departure)}</span>
                <span>
                  {stopLabel(t.stop)}
                  <br />
                  <StreetViewLink stop={t.stop} heading={heading(t.dist_m)} label="Street View" />
                </span>
              </li>
            ))}
          </ol>
        </details>
      )}
      {shape.length > 1 && (
        <details className="trip">
          <summary>Tracé de la course</summary>
          <RouteTrace line={shape} label={`Tracé de la course ${course}, de ${displayStopName(first.stop.name)} (vert) à ${displayStopName(last.stop.name)} (rouge)`} />
          <p className="muted small">
            Vert : départ. Rouge : terminus. Le fichier GPX (tracé et arrêts nommés) s'ouvre hors ligne dans OsmAnd ou
            Organic Maps.
          </p>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              const title = `${formatClock(first.departure)} ${course} ${displayStopName(first.stop.name)} → ${displayStopName(last.stop.name)}`;
              downloadGpx(title, tripGpx(title, shape, trip.times));
            }}
          >
            Télécharger le tracé (GPX)
          </button>
        </details>
      )}
    </div>
  );
}

function CourseAlert({ course, match }: { course: string; match: Exclude<CourseMatch, { status: "found" }> }) {
  let text: string;
  switch (match.status) {
    case "invalid-course":
      text = `« ${course} » n'est pas un numéro de course lisible.`;
      break;
    case "unknown-line":
      text = `La ligne ${match.line} n'est pas encore dans Copibus.`;
      break;
    case "none":
      text = `Aucune course ${course} ne roule ce jour-là dans les horaires TEC.`;
      break;
    case "ambiguous":
      text = `${match.count} courses ${course} roulent ce jour-là : Copibus ne choisit pas à ta place.`;
      break;
  }
  return (
    <p className="warn" role="alert">
      {text} Suis ta feuille de service pour ce trajet.
    </p>
  );
}

const STEP_BADGES: Record<DutyEntry["kind"], { text: string; className: string } | null> = {
  COM: { text: "En ligne", className: "kind kind-com" },
  HLP: { text: "À vide (HLP)", className: "kind kind-hlp" },
  break: { text: "Pause", className: "kind kind-break" },
  end: { text: "Fin de service", className: "kind kind-end" },
  other: null,
};

function GreenCard({ change }: { change: VehicleChange }) {
  return (
    <div className="green-card" role="note">
      {change.previous === null ? (
        <p>
          <strong>Bus {change.vehicle}</strong> : prends la carte verte avant de partir.
        </p>
      ) : (
        <p>
          <strong>Changement de bus</strong> : tu quittes le {change.previous} pour le <strong>{change.vehicle}</strong>.
          N'oublie pas la carte verte.
        </p>
      )}
    </div>
  );
}

/** The step under way now on that service day, or the first one. */
function stepNow(entries: readonly DutyEntry[], ymd: string): number | null {
  const parse = (t: string): number | null => {
    try {
      return parseServiceTime(t);
    } catch {
      return null;
    }
  };
  const end = entries.find((e) => e.kind === "end");
  return currentStepIndex(entries.map((e) => parse(e.start)), secondsSinceMidnight(ymd, Date.now()), end ? parse(end.start) : null);
}

/** Back after iOS closed the app: the button to go on must be on screen, not further down. */
const showInterrupted = (el: HTMLElement | null) => el?.scrollIntoView({ block: "center" });

/**
 * One service version on a date, step by step. `matches` are its courses
 * found in the TEC timetable (see `courseMatches`).
 */
export function DutySheet({
  version,
  matches,
  ymd,
  discover = false,
  liveYmd,
  head,
  onDriving,
}: {
  version: DutyVersion;
  matches: readonly (CourseMatch | null)[];
  ymd: string;
  /**
   * Discovery opened on a typical day of the version (ymd): guided for real,
   * the clock is today's, so the drive opens on the step under way now
   * instead of the first one of the day.
   */
  liveYmd?: string | undefined;
  /** Discovery: the route is watched in simulation first, nothing of the driver's day changes. */
  discover?: boolean;
  /** The cards above the sheet; they get the way to start the drive (null when no course was found). */
  head?: ((start: DayStart | null) => ReactNode) | undefined;
  /** Told when the driving screen opens (drive or simulation) and closes. */
  onDriving?: ((on: boolean) => void) | undefined;
}) {
  // The driver's own corrections (film, platform, note) lie over the sheet.
  const fixTick = useCorrections();
  const fixes = useMemo(() => readCorrections(version.id, version.entries),
    // fixTick: re-read when a correction is saved or removed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [version, fixTick]);
  const entries = useMemo(() => applyCorrections(version.entries, fixes), [version, fixes]);
  const changes = useMemo(() => new Map(vehicleChanges(entries).map((c) => [c.index, c])), [entries]);
  const [driving, setDrivingState] = useState<false | "road" | "sim">(false);
  // iOS closes an app left in the background: the drive under way is offered again, one touch away.
  const [interrupted, setInterrupted] = useState(() => !discover && wasDriving(version.id, ymd, entries));
  /** Set when the drive goes on after a cut: where it was, and whether it came back without a touch. */
  const [resumed, setResumed] = useState<{ progress: DriveProgress | null; alone: boolean } | null>(null);
  const setDriving = (next: false | "road" | "sim", back: { alone: boolean } | null = null) => {
    setResumed(back && { progress: savedProgress(ymd, version.id), alone: back.alone });
    // Going on keeps what is remembered; a new drive starts afresh.
    if (next === "road" && !discover && !back) rememberDrive({ ymd, version: version.id });
    if (back?.alone) markResumed();
    if (next === false && driving === "road") rememberDrive(null);
    if (next === "road") setInterrupted(false);
    setDrivingState(next);
    onDriving?.(next !== false);
  };
  // One step open at a time: the one under way today, the first one otherwise.
  // It follows the clock until the driver opens or closes a step himself.
  const [open, setOpen] = useState<number | null>(() => stepNow(entries, ymd));
  const [userChose, setUserChose] = useState(false);
  useEffect(() => {
    if (userChose) return;
    const id = window.setInterval(() => setOpen(stepNow(entries, ymd)), AUTO_ADVANCE_MS);
    return () => window.clearInterval(id);
  }, [userChose, entries, ymd]);

  // Every found course of the day, for one GPX file the driver loads once.
  const legs = useMemo(
    () =>
      matches.flatMap((match, i): DriveLeg[] => {
        const course = entries[i]?.course;
        if (match?.status !== "found" || !course) return [];
        const { trip, pkg } = match;
        const first = trip.times[0];
        const last = trip.times[trip.times.length - 1];
        const pattern = pkg.patterns[trip.pattern];
        if (!first || !last) return [];
        return [
          {
            course,
            title: `${formatClock(first.departure)} ${course} ${displayStopName(first.stop.name)} → ${displayStopName(last.stop.name)}`,
            line: pattern ? decodePolyline(pattern.shape) : [],
            stops: trip.times,
            route: { shortName: pkg.route.short_name, color: pkg.route.color, textColor: pkg.route.text_color },
            headsign: trip.headsign,
            note: entries[i]?.note,
            front: entries[i] ? courseFront(entries[i]) : null,
            connections: entries[i]?.connections,
            turns: { routeId: pkg.route.id, pattern: trip.pattern },
            tripId: trip.id,
          },
        ];
      }),
    [matches, entries],
  );
  // TEC notices (diversions, works, cancellations) of the day's lines, per course.
  const routeIds = useMemo(() => [...new Set(matches.flatMap((m) => (m?.status === "found" ? [m.pkg.route.id] : [])))], [matches]);
  const tecFeed = useAlerts(routeIds);
  const notices = useMemo(
    () => matches.map((m) => (m?.status === "found" ? courseNotices(tecFeed, { routeId: m.pkg.route.id, tripId: m.trip.id, stops: m.trip.times }, ymd) : [])),
    [matches, tecFeed, ymd],
  );
  const courseCount = entries.filter((e) => e.kind === "COM" && e.course).length;
  // A track needs two points: a course without a usable shape keeps only its stops.
  const shapeless = legs.filter((l) => l.line.length < 2).length;

  // For each found course, the stop where the previous found course ended,
  // when it is a different pole of the same place (a few hundred metres away).
  // Farther apart means an empty run or a relief in between, not a pole change.
  const poleChanges = useMemo(() => {
    const result: ({ from: Stop; to: Stop } | null)[] = [];
    let lastStop: Stop | null = null;
    for (const match of matches) {
      const found = match?.status === "found" ? match : null;
      const firstStop = found?.trip.times[0]?.stop ?? null;
      result.push(lastStop !== null &&
          firstStop !== null &&
          lastStop.id !== firstStop.id &&
          haversine([lastStop.lat, lastStop.lon], [firstStop.lat, firstStop.lon]) <= SAME_PLACE_M
          ? { from: lastStop, to: firstStop }
          : null);
      if (found) lastStop = found.trip.times[found.trip.times.length - 1]?.stop ?? null;
    }
    return result;
  }, [matches]);

  const steps = entries.map((entry, i) => {
    const next = entries[i + 1];
    const match = matches[i] ?? null;
    const front = entry.kind === "COM" ? courseFront(entry) : null;
    const otherPole = poleChanges[i] ?? null;
    // An empty run toward a found course ends at that course's first stop.
    const nextMatch = matches[i + 1];
    const hlpTarget = entry.kind === "HLP" && nextMatch?.status === "found" ? (nextMatch.trip.times[0]?.stop ?? null) : null;
    const hlpShape = hlpTarget && nextMatch?.status === "found" ? nextMatch.pkg.patterns[nextMatch.trip.pattern]?.shape : undefined;
    const prevMatch = i > 0 ? matches[i - 1] : undefined;
    const hlpFrom = prevMatch?.status === "found" ? (prevMatch.trip.times[prevMatch.trip.times.length - 1]?.stop ?? null) : null;
    const badge = STEP_BADGES[entry.kind];
    const change = changes.get(i);
    const isOpen = open === i;
    // A start or restart of duty at the depot is not a trip: say what it is.
    const onTheSpot = entry.kind === "other" && (!next || next.place === entry.place);
    const dutyStart = i === 0 ? "Prise de service" : "Reprise de service";
    const summary =
      entry.kind === "end"
        ? `Fin à ${entry.place}`
        : entry.kind === "break"
          ? `Pause à ${entry.place}`
          : onTheSpot
            ? `${dutyStart} à ${entry.place}`
            : next
              ? `${entry.place} → ${next.place}`
              : entry.place;
    const stepNotices = notices[i] ?? [];
    const flags = [
      change ? (change.previous === null ? "Carte verte" : "Changement de bus") : null,
      otherPole ? "Autre quai pour charger" : null,
      noticeFlag(stepNotices),
    ].filter(
      (f): f is string => f !== null,
    );
    return (
      <li key={i} className={`step step-${entry.kind}${isOpen ? " is-open" : ""}`}>
        <button
          type="button"
          className="step-head"
          aria-expanded={isOpen}
          aria-controls={`step-${i}`}
          onClick={() => {
            setUserChose(true);
            setOpen(isOpen ? null : i);
          }}
        >
          <span className="clock">{clock(entry.start)}</span>
          <span className="step-main">
            {badge && (
              <span className="step-kind">
                <span className={badge.className}>{badge.text}</span>
                {/* A driver thinks in lines and courses: "64-16", with the line's own colours. */}
                {entry.kind === "COM" && entry.course && <CourseTag course={entry.course} match={match} />}
              </span>
            )}
            <span className="step-summary">{summary}</span>
            {flags.length > 0 && <span className="step-alert"><TriangleAlert className="ico" aria-hidden="true" /> {flags.join(" · ")}</span>}
            {fixes.has(i) && <span className="step-fixed"><Pencil className="ico" aria-hidden="true" /> Corrigé par toi</span>}
          </span>
          <span className="step-chevron" aria-hidden="true" />
        </button>
        <div id={`step-${i}`} className="step-body" hidden={!isOpen}>
          {entry.vehicle && <p className="muted small">Bus {entry.vehicle}</p>}
          {change && <GreenCard change={change} />}
          {entry.kind === "end" ? (
            <p>
              Fin à <strong>{entry.place}</strong>
            </p>
          ) : entry.kind === "break" ? (
            <p>
              Pause à <strong>{entry.place}</strong>
              {next && <> jusqu'à {clock(next.start)}</>}
            </p>
          ) : onTheSpot ? (
            <p>
              {entry.note ?? dutyStart} à <strong>{entry.place}</strong>
              {next && <>, puis à {clock(next.start)} : étape suivante</>}
            </p>
          ) : (
            <p>
              <span className="muted small">De</span> <strong>{entry.place}</strong>
              {next && (
                <>
                  {" "}
                  <span aria-hidden="true">→</span> <span className="muted small">vers</span> <strong>{next.place}</strong>
                </>
              )}
              {entry.course && entry.kind !== "COM" && <span className="muted small"> · {entry.course}</span>}
            </p>
          )}
          {front && (
            <p className="front small">
              <span className="muted">Sur le bus :</span> <strong>{front}</strong>
            </p>
          )}
          {entry.note && !onTheSpot && <p className="note">{entry.note}</p>}
          {entry.kind !== "end" && entry.kind !== "break" && (
            <FixPanel versionId={version.id} index={i} sheet={version.entries[i] ?? entry} fix={fixes.get(i) ?? null} />
          )}
          {entry.connections?.map((c) => (
            <p key={`${c.at}-${c.line}-${c.trip ?? ""}`} className="note connection-note">
              <strong>Correspondance{connectionRoleLabel(c) ? ` · ${connectionRoleLabel(c)}` : ""}</strong> · {connectionLabel(c)}
            </p>
          ))}
          {otherPole && (
            <p className="note">
              Dépose à <strong>{stopLabel(otherPole.from)}</strong>, puis va à <strong>{stopLabel(otherPole.to)}</strong> pour
              charger.
            </p>
          )}
          {hlpTarget && (
            <p className="small">
              Place-toi à <strong>{stopLabel(hlpTarget)}</strong>.{" "}
              <StreetViewLink stop={hlpTarget} heading={hlpShape ? headingAlong(decodePolyline(hlpShape), 0) : null} label="Voir l'arrêt (Street View)" />
            </p>
          )}
          {hlpTarget && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                const title = `${clock(entry.start)} HLP ${hlpFrom?.name ?? entry.place} → ${hlpTarget.name}`;
                const points = [
                  ...(hlpFrom ? [{ lat: hlpFrom.lat, lon: hlpFrom.lon, name: `Début HLP ${clock(entry.start)} · ${stopLabel(hlpFrom)}` }] : []),
                  {
                    lat: hlpTarget.lat,
                    lon: hlpTarget.lon,
                    name: `Arrivée HLP · ${stopLabel(hlpTarget)}`,
                    desc: "Trajet à vide : pas de tracé officiel. Lance l'itinéraire vers ce point dans ton appli de carte.",
                  },
                ];
                downloadGpx(title, gpxDocument(title, points, null));
              }}
            >
              Télécharger l'arrivée à vide (GPX)
            </button>
          )}
          {match?.status === "found" && <TecNotices items={stepNotices} stops={match.trip.times} />}
          {/* Stops are drawn when the step opens: a whole day of them weighs on an old phone and a screen reader. */}
          {isOpen && entry.kind === "COM" && entry.course && match && (match.status === "found" ? (
            <CourseDetail course={entry.course} match={match} start={entry.start} />
          ) : (
            <CourseAlert course={entry.course} match={match} />
          ))}
          {entry.kind === "COM" && !entry.course && <p className="muted small">Pas de numéro de course sur la feuille.</p>}
        </div>
      </li>
    );
  });

  // Back from a call or another app while driving: the guidance opens again by itself.
  const goOnAlone = useEffectEvent(() => {
    if (interrupted && driving === false && resumesAlone()) setDriving("road", { alone: true });
  });
  const ready = legs.length > 0;
  useEffect(() => {
    if (!ready) return;
    const t = setTimeout(goOnAlone, 0);
    return () => clearTimeout(t);
  }, [ready]);

  const go = () => {
    // Speaking inside the tap unlocks speech on iOS for the whole drive.
    sayNow(withSmile("depart", "C'est parti."), "detente");
    setDriving("road");
  };
  const firstLeg = legs[0];
  const first = firstLeg?.stops[0];
  const opening = entries[0];
  // The welcome's last button is this very start: no second « C'est parti » to find.
  useEffect(() => {
    if (discover || legs.length === 0) return;
    const asked = takeStart();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- once, on the touch made in the welcome
    if (asked) setDriving(asked);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- when the day's sheet opens
  }, []);
  const start: DayStart | null =
    firstLeg && first
      ? {
          times: [
            ...(opening && opening.kind !== "COM" ? [{ time: clock(opening.start), label: "Prise de service", where: displayStopName(opening.place ?? "") }] : []),
            { time: formatClock(first.departure), label: "Premier départ", where: `${firstLeg.route ? `ligne ${firstLeg.route.shortName}` : firstLeg.course}, ${stopLabel(first.stop)}` },
          ],
          go,
        }
      : null;

  return (
    <>
    {head?.(start)}
    <div className="card duty">
      {interrupted && legs.length > 0 && (
        <div className="day-gpx" role="status" ref={showInterrupted}>
          <p>
            <strong>Ta conduite s'est interrompue.</strong>
          </p>
          <button
            type="button"
            className="btn btn-big btn-go"
            onClick={() => {
              sayNow("Je reprends le guidage.");
              setDriving("road", { alone: false });
            }}
          >
            Reprendre la conduite
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              rememberDrive(null);
              setInterrupted(false);
            }}
          >
            Non, j'ai fini
          </button>
        </div>
      )}
      {legs.length > 0 && (
        <div className="day-gpx">
          {/* Discovery is a look, not a day to drive: nothing is downloaded for it behind the driver's back. */}
          {!discover && <PrepareDay key={`${ymd}:${version.id}`} legs={legs} ymd={ymd} slot={preparedSlot(version.service, version.id)} />}
          {discover && (
            <button
              type="button"
              className="btn btn-big btn-go"
              onClick={() => {
                // Speaking inside the tap unlocks speech on iOS for the whole simulation.
                sayNow(withSmile("simulation", `Simulation du service ${version.service}.`), "detente");
                setDriving("sim");
              }}
            >
              <Play className="ico" aria-hidden="true" /> Visionner le parcours
            </button>
          )}
          {discover && (
            <p className="muted small">
              Le bus roule tout seul sur la carte, course après course, à vide compris, et Ève annonce tout comme en vrai. En bas,
              « Pause » fige tout, la vitesse accélère et « Arrêter » coupe la voix et revient ici ; « Suivant » saute à l'étape suivante.
            </p>
          )}
          {(discover || !head) && (
            <button type="button" className={`btn btn-big${discover ? " btn-ghost" : " btn-go"}`} onClick={go}>
              {discover ? "Guider pour de vrai (GPS)" : "C'est parti"}
            </button>
          )}
          {!discover && (
            <button
              type="button"
              className="btn btn-big btn-ghost"
              onClick={() => {
                sayNow(withSmile("simulation", `Simulation du service ${version.service}.`), "detente");
                setDriving("sim");
              }}
            >
              <Play className="ico" aria-hidden="true" /> Visionner le parcours (simulation)
            </button>
          )}
          {!discover && (
            <p className="muted small">
              Mode conduite : la carte suit le bus et une voix annonce les arrêts. Garde l'écran allumé, téléphone branché.
            </p>
          )}
          <details className="more more-gpx">
            <summary>Fichier GPX pour une autre appli (OsmAnd, Organic Maps)</summary>
            <button
              type="button"
              className="btn btn-big"
              onClick={() => {
                const title = `Service ${version.service} ${formatYmd(ymd)}`;
                downloadGpx(title, dayGpx(title, legs));
              }}
            >
              GPX de la journée
            </button>
            <p className="muted small">
              Un seul fichier avec {legs.length === 1 ? "la course" : `les ${legs.length} courses`} du service : tracés et
              arrêts nommés avec leurs heures. Ouvre-le une fois dans OsmAnd ou Organic Maps, hors ligne.
              {legs.length < courseCount && <> {courseCount - legs.length} course(s) introuvable(s) dans l'horaire TEC n'y sont pas.</>}
              {shapeless > 0 && <> {shapeless} course(s) sans tracé connu : seulement leurs arrêts.</>}
            </p>
          </details>
        </div>
      )}
      <h2 className="eyebrow eyebrow-plain steps-title">{discover ? "La journée" : "Ma journée"}, étape par étape</h2>
      <ol className="steps">{steps}</ol>
      {driving && (
        <Suspense fallback={<div className="drive drive-loading"><Illustration name="mapLoading" /><span>Chargement de la carte…</span></div>}>
          <Drive legs={legs} entries={entries} ymd={driving === "road" ? (liveYmd ?? ymd) : ymd} service={version.service} depot={version.depot} prepareSlot={preparedSlot(version.service, version.id)} simulate={driving === "sim"} resume={resumed} onProgress={discover || driving === "sim" ? undefined : (p) => noteProgress(ymd, version.id, p)} onClose={() => setDriving(false)} />
        </Suspense>
      )}
      <p className="muted small">
        Horaires et arrêts : données TEC officielles. Les liens Street View ouvrent Google Maps ; l'image peut dater de
        plusieurs années.
      </p>
    </div>
    </>
  );
}

export function Today() {
  const now = useToday();
  const { bundled, retryBundled, duties, importInvalid } = useDuties();
  const todayYmd = useServiceDay();

  const defaultYmd = useMemo(() => {
    // Yesterday's service still going on after midnight.
    if (todayYmd < toServiceDate(now)) return todayYmd;
    // On a day off, open on the next day a service could run.
    return (duties.state === "ok" && firstDutyDate(duties.versions, todayYmd)) || todayYmd;
  }, [now, todayYmd, duties]);
  // A day picked on the week screen; forgotten once shown, so the next visit opens on today.
  const [picked, setPicked] = useState(() => ({ ymd: peekRequestedDay(), on: todayYmd }));
  useEffect(clearRequestedDay, []);
  // A drive or a simulation on screen keeps its day: midnight must never close it.
  const [drivingYmd, setDrivingYmd] = useState<string | null>(null);
  const setPickedYmd = (day: string) => {
    setDrivingYmd(null);
    setPicked({ ymd: day, on: todayYmd });
  };
  const ymd = drivingYmd ?? dayStillPicked(picked, todayYmd) ?? defaultYmd;
  const [storageError, setStorageError] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);

  // Choices live in storage; this number changes whenever one does.
  useDayChoices();
  const services = duties.state === "ok" ? dutyServices(duties.versions) : [];
  // The chosen service belongs to one date: never carry yesterday's choice over.
  const chosen = duties.state === "ok" ? savedOrPlannedService(duties.versions, services, ymd) : null;
  const pickedVersionId = savedVersionId(ymd);
  const pickedVersion =
    duties.state === "ok" && chosen !== null ? (duties.versions.find((v) => v.service === chosen && v.id === pickedVersionId) ?? null) : null;

  const network = useNetwork();
  const day = network.state === "ok" ? dayCodeOn(network.services, ymd, REGION) : null;

  const plan: DutyPlan | null =
    duties.state === "ok" && chosen !== null && network.state === "ok"
      ? planDutyDay(duties.versions, chosen, ymd, network.services, REGION, feedCovers(network.source, ymd), pickedVersion?.id ?? null, network.packages)
      : null;
  const ready = plan?.status === "ready" ? plan : null;
  const matches = ready && network.state === "ok" ? cachedCourseMatches(ready.version, network.packages, ready.timetableYmd) : null;
  const planned = readPlanDay(ymd);
  const offCode = chosen === null && planned && "off" in planned ? planned.off : null;
  const status = offCode !== null ? "off" : dayStatus(chosen, network.state, plan, matches);
  const plannedHours = planned && "service" in planned && planned.service === chosen ? planHours(planned) : null;
  const shownVersion = plan?.status === "ready" || plan?.status === "no-timetable" ? plan.version : null;

  const card = (start: DayStart | null = null) => (
    <ServiceCard
      ymd={ymd}
      service={chosen}
      version={shownVersion}
      status={status}
      offCode={offCode}
      plannedHours={plannedHours}
      start={start}
      onOpen={() => setSheetOpen(true)}
    />
  );
  const freeCourse = ymd === todayYmd && (
    <>
      <FreeCourseLink />
      <GoToLink />
    </>
  );
  const withSheet = status !== "missing" && duties.state === "ok" && chosen !== null && ready !== null && matches !== null;

  let body: ReactNode = null;
  if (duties.state === "ok" && chosen !== null) {
    if (network.state === "loading") body = <p className="muted">Chargement du calendrier TEC…</p>;
    else if (network.state === "error")
      body = (
        <div className="card alert" role="alert">
          <p>
            <strong>Calendrier TEC indisponible</strong>
          </p>
          <p>Copibus ne peut pas savoir quel type de jour on est. Fie-toi à ta feuille de service papier.</p>
        </div>
      );
    else if (plan?.status === "out-of-range")
      body = (
        <div className="card alert" role="alert">
          <p>
            <strong>Date hors des horaires chargés</strong>
          </p>
          <p>
            Les horaires TEC de Copibus couvrent du {formatYmd(network.source.feed_start)} au{" "}
            {formatYmd(network.source.feed_end)}.
          </p>
        </div>
      );
    else if (plan?.status === "unselected") body = <SelectionAlert selection={plan.selection} service={chosen} ymd={ymd} />;
    else if (plan?.status === "no-timetable")
      body = (
        <div className="card alert" role="alert">
          <p>
            <strong>Pas d'horaires TEC pour cette version</strong>
          </p>
          <p>
            Aucun jour des horaires chargés ne correspond à cette version ({DAY_CODE_LABELS[plan.version.dayCode]}). Copibus ne peut pas
            retrouver ses courses ni sa carte.
          </p>
        </div>
      );
    else if (ready && matches) {
      const { version, timetableYmd } = ready;
      const notes = (
        <>
          {ready.specialDay && (
            <div className="card note" role="status">
              <p>
                <strong>Jour spécial au TEC</strong>
              </p>
              <p>
                Le TEC publie un horaire spécial ce jour-là, mais chaque course de ta feuille ({versionDayMask(version)}) y roule à la même
                minute : Copibus la garde. En cas de doute, fie-toi à la feuille du dépôt.
              </p>
            </div>
          )}
          {timetableYmd !== ymd && (
            <div className="card note" role="status">
              <p>
                <strong>Version choisie à la main</strong>
              </p>
              <p>
                Cette version ne roule pas normalement le {formatYmd(ymd)}. Courses, arrêts et carte viennent des horaires TEC du{" "}
                {longDate.format(ymdToDate(timetableYmd))}, un jour du même type.
              </p>
            </div>
          )}
        </>
      );
      body = (
        <DutySheet
          key={`${ymd}:${version.id}`}
          version={version}
          matches={matches}
          ymd={ymd}
          onDriving={(on) => setDrivingYmd(on ? ymd : null)}
          head={(start) => (
            <>
              {card(start)}
              {freeCourse}
              {notes}
            </>
          )}
        />
      );
    }
  }

  return (
    <section aria-labelledby="today-title" className="today">
      <h1 id="today-title" className="sr-only">
        Mon service
      </h1>

      {importInvalid && (
        <div className="card alert" role="alert">
          <p>
            <strong>Fichier de services illisible</strong>
          </p>
          <p>
            Le fichier de services de ce téléphone n'est plus valide
            {duties.state === "ok" ? " : j'utilise les services préchargés." : "."} Retire-le ou importe-le à nouveau dans l'onglet Moi.
          </p>
        </div>
      )}
      {storageError && (
        <div className="card alert" role="alert">
          <p>
            <strong>Enregistrement impossible</strong>
          </p>
          <p>Le téléphone refuse de garder tes choix (navigation privée ?). Ils seront perdus en fermant l'app.</p>
        </div>
      )}

      {duties.state === "ok" && (
        <>
          <DayNav ymd={ymd} todayYmd={todayYmd} onChange={setPickedYmd} />
          <WeekStrip ymd={ymd} todayYmd={todayYmd} serviceOn={(d) => savedOrPlannedService(duties.versions, services, d)} onChange={setPickedYmd} />
          {!withSheet && card()}
          {status === "missing" && chosen !== null && (
            <div className="card warn-card" role="alert">
              <p>
                <strong>Copibus ne connaît pas encore cette version</strong>
              </p>
              <p>
                Un même numéro de service change beaucoup selon le jour : Copibus ne devine jamais. Photographie la feuille du{" "}
                {chosen} au dépôt pour ce type de jour, et suis la feuille papier en attendant.
              </p>
            </div>
          )}
          {!withSheet && freeCourse}
          {sheetOpen && (
            <ServiceSheet
              ymd={ymd}
              versions={duties.versions}
              day={day}
              special={network.state === "ok" ? specialDaySheet(duties.versions, ymd, network) : undefined}
              onClose={() => setSheetOpen(false)}
              onStorageError={setStorageError}
            />
          )}
          {/* A day with its duty already offers its own simulation: no second "Visionner" card (test of 2026-12-20). */}
          {status !== "missing" && body}
        </>
      )}

      {bundled === undefined && duties.state !== "ok" && <p className="muted">Chargement de tes services…</p>}
      {bundled === null && (
        <div className="card alert" role="alert">
          <p>
            <strong>Services préchargés indisponibles</strong>
          </p>
          <p>Copibus n'a pas pu charger tes services (pas de réseau ?). Réessaie, ou importe ton fichier dans l'onglet Moi.</p>
          <button type="button" className="btn" onClick={retryBundled}>
            Réessayer
          </button>
        </div>
      )}
    </section>
  );
}
