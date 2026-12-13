import { Suspense, lazy, useEffect, useMemo, useState, type ChangeEvent, type ReactNode } from "react";
import {
  decodePolyline,
  dutyServices,
  feedCovers,
  findCourseTrip,
  firstDutyDate,
  dayGpx,
  readableDays,
  formatClock,
  gpxDocument,
  gpxFileName,
  haversine,
  headingAlong,
  parseDutyFile,
  parseServiceTime,
  planDutyDay,
  previousServiceDate,
  stopLabel,
  streetViewUrl,
  toServiceDate,
  tripGpx,
  vehicleChanges,
  type CourseMatch,
  type DayCode,
  type DutyEntry,
  type DutyPlan,
  type DutySelection,
  type DutyVersion,
  dayCodeOn,
  serviceVersionsOn,
  type LatLon,
  type LinePackage,
  type Stop,
  type VehicleChange,
} from "@copibus/core";
import type { DriveLeg } from "./Drive.tsx";
import { sayNow } from "./Mascot.tsx";
import { ScreenOnCard } from "./ScreenOn.tsx";
import { secondsSinceMidnight } from "./clock.ts";
import { prepareDay, probesPresent } from "./prefetch.ts";
import { useOnline } from "./useOnline.ts";
import { NIGHT_END_HOUR, useToday } from "./useToday.ts";
import {
  DAY_CODE_LABELS,
  DUTIES_KEY,
  MAX_FILE_BYTES,
  REGION,
  SERVICE_KEY_PREFIX,
  VERSION_KEY_PREFIX,
  clock,
  formatYmd,
  savedOrPlannedService,
  readPrepared,
  savePrepared,
  preparedSlot,
  clearRequestedDay,
  currentStepIndex,
  peekRequestedDay,
  readStorage,
  useDuties,
  useNetwork,
  writeStorage,
  ymdToDate,
  type Duties,
} from "./data.ts";

const Drive = lazy(() => import("./Drive.tsx"));

/** How often the open step follows the clock. */
const AUTO_ADVANCE_MS = 30_000;

const longDate = new Intl.DateTimeFormat("fr-BE", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

function ymdToInput(ymd: string): string {
  return `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
}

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
  return (
    <a className="sv-link" href={streetViewUrl(stop.lat, stop.lon, heading)} target="_blank" rel="noopener noreferrer">
      {label}
    </a>
  );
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
          Course {course} · direction <strong>{trip.headsign}</strong>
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
          <RouteTrace line={shape} label={`Tracé de la course ${course}, de ${first.stop.name} (vert) à ${last.stop.name} (rouge)`} />
          <p className="muted small">
            Vert : départ. Rouge : terminus. Le fichier GPX (tracé et arrêts nommés) s'ouvre hors ligne dans OsmAnd ou
            Organic Maps.
          </p>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              const title = `${formatClock(first.departure)} ${course} ${first.stop.name} → ${last.stop.name}`;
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

type PrepState =
  | { status: "idle" }
  | { status: "running"; percent: number }
  | { status: "done"; complete: boolean }
  | { status: "failed" };

function preparedState(ymd: string, slot: string): PrepState {
  const saved = readPrepared(ymd, slot);
  return saved ? { status: "done", complete: saved.complete } : { status: "idle" };
}

const localYmd = (d: Date): string =>
  `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;

/** The day `days` after (or before) a YYYYMMDD day, in local time. */
function shiftYmd(ymd: string, days: number): string {
  const d = ymdToDate(ymd);
  d.setDate(d.getDate() + days);
  return localYmd(d);
}

/** Downloads the map, the routes and the voice of the day ahead, for driving without network. */
function PrepareDay({ legs, ymd, slot }: { legs: readonly DriveLeg[]; ymd: string; slot: string }) {
  const online = useOnline();
  const today = useToday();
  const [state, setState] = useState<PrepState>(() => preparedState(ymd, slot));

  // The browser may have evicted the cache since: check a few saved files.
  useEffect(() => {
    const saved = readPrepared(ymd, slot);
    if (!saved) return;
    let alive = true;
    void probesPresent(saved.probes).then((present) => {
      if (alive && !present) setState({ status: "idle" });
    });
    return () => {
      alive = false;
    };
  }, [ymd, slot]);

  async function run() {
    setState({ status: "running", percent: 0 });
    try {
      const result = await prepareDay(
        // A course without a shape still has its stops to cover.
        legs.map((l) => (l.line.length > 1 ? l.line : l.stops.map((s): LatLon => [s.stop.lat, s.stop.lon]))),
        (percent) => setState({ status: "running", percent }),
      );
      savePrepared(ymd, slot, { complete: result.complete, probes: result.probes }, localYmd(today));
      setState({ status: "done", complete: result.complete });
    } catch (error) {
      // Never leave the button stuck on "running": say it failed and let the driver retry.
      console.error(error);
      setState({ status: "failed" });
    }
  }

  const label =
    state.status === "running"
      ? `Téléchargement… ${state.percent} %`
      : state.status === "done" && state.complete
        ? "Journée prête, même sans réseau"
        : "Préparer ma journée (carte, tracés, voix)";
  return (
    <div className={`prep prep-${state.status}${state.status === "done" && state.complete ? " prep-ready" : ""}`}>
      <button
        type="button"
        className="btn btn-big btn-prep"
        disabled={state.status === "running" || !online}
        aria-busy={state.status === "running"}
        onClick={() => void run()}
      >
        {state.status === "running" && (
          <span className="prep-bar" aria-hidden="true" style={{ width: `${state.percent}%` }} />
        )}
        <span className="prep-label">{label}</span>
      </button>
      <p className="muted small" role="status">
        {!online && state.status !== "done"
          ? "Pas de réseau : connecte-toi (wifi ou données mobiles) pour préparer la journée."
          : state.status === "failed"
            ? "Le téléchargement a échoué. Touche le bouton pour réessayer."
            : state.status === "done" && !state.complete
            ? "Journée préparée en partie : une partie de la carte n'a pas pu être téléchargée. Garde du réseau en route, ou réessaie."
            : state.status === "done"
              ? "Carte et tracés gardés sur le téléphone. Touche encore pour les rafraîchir."
              : state.status === "running"
                ? "Reste sur cet écran jusqu'à la fin."
                : "À faire avant de partir, en wifi ou en 4G/5G : la carte suivra même sans réseau."}
      </p>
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

/**
 * One service version on a date. `timetableYmd` is the date whose TEC
 * timetable gives the courses: the date itself, or a date of the same kind
 * when the driver picked a version that does not normally run that day.
 */
function DutySheet({ version, dayCode, packages, ymd, timetableYmd }: { version: DutyVersion; dayCode: DayCode; packages: readonly LinePackage[]; ymd: string; timetableYmd: string }) {
  const entries = version.entries;
  const changes = useMemo(() => new Map(vehicleChanges(entries).map((c) => [c.index, c])), [entries]);
  const matches = useMemo(
    () =>
      entries.map((e) => {
        if (e.kind !== "COM" || !e.course) return null;
        let start: number | undefined;
        try {
          start = parseServiceTime(e.start);
        } catch {
          start = undefined;
        }
        return findCourseTrip(packages, e.course, timetableYmd, start);
      }),
    [entries, packages, timetableYmd],
  );
  const end = entries.find((e) => e.kind === "end");
  const [driving, setDriving] = useState(false);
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
            title: `${formatClock(first.departure)} ${course} ${first.stop.name} → ${last.stop.name}`,
            line: pattern ? decodePolyline(pattern.shape) : [],
            stops: trip.times,
            route: { shortName: pkg.route.short_name, color: pkg.route.color, textColor: pkg.route.text_color },
            headsign: trip.headsign,
          },
        ];
      }),
    [matches, entries],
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
    const otherPole = poleChanges[i] ?? null;
    // An empty run toward a found course ends at that course's first stop.
    const nextMatch = matches[i + 1];
    const hlpTarget = entry.kind === "HLP" && nextMatch?.status === "found" ? (nextMatch.trip.times[0]?.stop ?? null) : null;
    const prevMatch = i > 0 ? matches[i - 1] : undefined;
    const hlpFrom = prevMatch?.status === "found" ? (prevMatch.trip.times[prevMatch.trip.times.length - 1]?.stop ?? null) : null;
    const badge = STEP_BADGES[entry.kind];
    const change = changes.get(i);
    const isOpen = open === i;
    const summary =
      entry.kind === "end" ? `Fin à ${entry.place}` : entry.kind === "break" ? `Pause à ${entry.place}` : next ? `${entry.place} → ${next.place}` : entry.place;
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
          {badge && <span className={badge.className}>{badge.text}</span>}
          <span className="step-summary">{summary}</span>
          {(change || otherPole) && <span className="step-flag" aria-label="À lire">!</span>}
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
          {entry.note && <p className="note">{entry.note}</p>}
          {otherPole && (
            <p className="note">
              Dépose à <strong>{stopLabel(otherPole.from)}</strong>, puis va à <strong>{stopLabel(otherPole.to)}</strong> pour
              charger.
            </p>
          )}
          {hlpTarget && (
            <p className="small">
              Place-toi à <strong>{stopLabel(hlpTarget)}</strong>.{" "}
              <StreetViewLink stop={hlpTarget} heading={null} label="Voir l'arrêt (Street View)" />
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
          {entry.kind === "COM" && entry.course && match && (match.status === "found" ? (
            <CourseDetail course={entry.course} match={match} start={entry.start} />
          ) : (
            <CourseAlert course={entry.course} match={match} />
          ))}
          {entry.kind === "COM" && !entry.course && <p className="muted small">Pas de numéro de course sur la feuille.</p>}
        </div>
      </li>
    );
  });

  return (
    <div className="card duty">
      <div className="duty-head">
        <span className="duty-number">Service {version.service}</span>
        <span className="muted small">
          {DAY_CODE_LABELS[dayCode]}
          {end && <> · fin {clock(end.start)}</>}
        </span>
      </div>
      {legs.length > 0 && (
        <div className="day-gpx">
          <PrepareDay key={`${ymd}:${version.id}`} legs={legs} ymd={ymd} slot={preparedSlot(version.service, version.id)} />
          <button
            type="button"
            className="btn btn-big btn-go"
            onClick={() => {
              // Speaking inside the tap unlocks speech on iOS for the whole drive.
              sayNow("C'est parti.");
              setDriving(true);
            }}
          >
            C'est parti
          </button>
          <p className="muted small">
            Mode conduite : la carte suit le bus et une voix annonce les arrêts. Garde l'écran allumé, téléphone branché.
          </p>
          <details className="more">
            <summary>Fichier GPX pour une autre appli</summary>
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
      <h2 className="eyebrow eyebrow-plain steps-title">Ma journée, étape par étape</h2>
      <ol className="steps">{steps}</ol>
      {driving && (
        <Suspense fallback={<div className="drive drive-loading">Chargement de la carte…</div>}>
          <Drive legs={legs} entries={entries} ymd={ymd} service={version.service} onClose={() => setDriving(false)} />
        </Suspense>
      )}
      <p className="muted small">
        Horaires et arrêts : données TEC officielles. Les liens Street View ouvrent Google Maps ; l'image peut dater de
        plusieurs années.
      </p>
    </div>
  );
}

function ImportCard({
  duties,
  imported,
  added,
  standalone,
  onChange,
}: {
  duties: Duties;
  imported: boolean;
  added: number;
  /** The import is used alone: the shipped duties are unavailable. */
  standalone: boolean;
  onChange: (raw: string | null) => void;
}) {
  const [error, setError] = useState<string | null>(null);

  async function onFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      setError("Ce fichier est trop gros pour être un fichier de services.");
      return;
    }
    try {
      const text = await file.text();
      parseDutyFile(JSON.parse(text));
      setError(null);
      onChange(text);
    } catch {
      setError("Ce fichier n'est pas un fichier de services Copibus valide. Rien n'a été importé.");
    }
  }

  return (
    <div className="card duty-import">
      {duties.state === "ok" && imported && (
        <p>
          {standalone
            ? "Services préchargés indisponibles : j'utilise ton fichier seul. Il reste sur ce téléphone."
            : added > 0
            ? `Ton fichier ajoute ${added} version(s) aux services préchargés. Il reste sur ce téléphone.`
            : "Ton fichier n'ajoute rien : tous ses services sont déjà préchargés. Tu peux le retirer."}
        </p>
      )}
      {duties.state === "ok" && !imported && (
        <p className="muted">
          Services préchargés : {dutyServices(duties.versions).join(", ")}. Rien à importer. Tu peux quand même charger ton
          propre fichier.
        </p>
      )}
      {duties.state === "none" && <p className="muted">Importe ton fichier de services pour voir ton service du jour.</p>}
      {error && (
        <p role="alert">
          <strong className="danger">{error}</strong>
        </p>
      )}
      <div className="duty-actions">
        <label className="btn btn-file">
          {imported ? "Remplacer mon fichier" : "Importer mes services"}
          <input type="file" accept="application/json,.json" onChange={onFile} />
        </label>
        {imported && (
          <button type="button" className="btn btn-ghost" onClick={() => onChange(null)}>
            Retirer mon fichier
          </button>
        )}
      </div>
    </div>
  );
}

export function Today() {
  const now = useToday();
  const { setRaw, bundled, retryBundled, duties, added, importInvalid, standalone, imported } = useDuties();

  const defaultYmd = useMemo(() => {
    const today = toServiceDate(now);
    // Before 03:00 the driver is most likely finishing yesterday's service.
    if (now.getHours() < NIGHT_END_HOUR) return previousServiceDate(today);
    // On a day off (a Sunday), open on the next day a service could run.
    return (duties.state === "ok" && firstDutyDate(duties.versions, today)) || today;
  }, [now, duties]);
  // A day picked on the week screen; forgotten once shown, so the next visit opens on today.
  const [pickedYmd, setPickedYmd] = useState<string | null>(peekRequestedDay);
  useEffect(clearRequestedDay, []);
  const ymd = pickedYmd ?? defaultYmd;
  const [storageError, setStorageError] = useState(false);

  const [service, setService] = useState<string | null>(null);
  const [serviceYmd, setServiceYmd] = useState<string | null>(null);
  const services = duties.state === "ok" ? dutyServices(duties.versions) : [];
  // The chosen service belongs to one date: never carry yesterday's choice over.
  // A saved choice counts only while the services still list it (a new file
  // may drop it); otherwise the service read for that exact date is the one.
  const chosen =
    serviceYmd === ymd
      ? service
      : duties.state === "ok"
        ? savedOrPlannedService(duties.versions, services, ymd)
        : null;

  const network = useNetwork();
  const chipDay = network.state === "ok" ? dayCodeOn(network.services, ymd, REGION) : null;

  function changeDuties(next: string | null) {
    setStorageError(!writeStorage(DUTIES_KEY, next));
    setRaw(next);
  }

  // A version picked by hand for this date, by its id; null lets Copibus choose.
  const [versionPick, setVersionPick] = useState<{ ymd: string; id: string | null } | null>(null);
  // Another tab may change the saved version: drop the in-memory pick so the
  // next render reads storage again.
  useEffect(() => {
    function onStorage(e: StorageEvent) {
      if (e.key === null || e.key.startsWith(VERSION_KEY_PREFIX)) setVersionPick(null);
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  const pickedVersionId = versionPick?.ymd === ymd ? versionPick.id : readStorage(VERSION_KEY_PREFIX + ymd);
  const serviceVersions = duties.state === "ok" && chosen !== null ? duties.versions.filter((v) => v.service === chosen) : [];
  const pickedVersion = serviceVersions.find((v) => v.id === pickedVersionId) ?? null;

  function chooseService(next: string) {
    const saved = writeStorage(SERVICE_KEY_PREFIX + ymd, next);
    setService(next);
    setServiceYmd(ymd);
    // A version belongs to one service: a new service starts from Copibus's choice.
    setStorageError(!(writeStorage(VERSION_KEY_PREFIX + ymd, null) && saved));
    setVersionPick({ ymd, id: null });
  }

  function chooseVersion(id: string | null) {
    setStorageError(!writeStorage(VERSION_KEY_PREFIX + ymd, id));
    setVersionPick({ ymd, id });
  }

  const plan: DutyPlan | null =
    duties.state === "ok" && chosen !== null && network.state === "ok"
      ? planDutyDay(duties.versions, chosen, ymd, network.services, REGION, feedCovers(network.source, ymd), pickedVersion?.id ?? null)
      : null;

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
    else if (plan?.status === "ready") {
      const { version, timetableYmd } = plan;
      body = (
        <>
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
          <ScreenOnCard />
          <DutySheet
            key={`${ymd}:${version.id}`}
            version={version}
            dayCode={version.dayCode}
            packages={network.packages}
            ymd={ymd}
            timetableYmd={timetableYmd}
          />
        </>
      );
    }
  }
  // With a single version the picker stays hidden, unless the driver forced
  // it or Copibus cannot use it on this date: then "Auto" and the version
  // remain reachable to undo or force the choice.
  const showVersionPicker =
    serviceVersions.length > 1 || (serviceVersions.length === 1 && (pickedVersion !== null || (plan !== null && plan.status !== "ready")));

  return (
    <section aria-labelledby="today-title">
      <p className="eyebrow">{longDate.format(ymdToDate(ymd))}</p>
      <h1 id="today-title">Mon service</h1>

      {importInvalid && (
        <div className="card alert" role="alert">
          <p>
            <strong>Fichier de services illisible</strong>
          </p>
          <p>
            Le fichier de services de ce téléphone n'est plus valide
            {duties.state === "ok" ? " : j'utilise les services préchargés." : "."} Retire-le ou importe-le à nouveau.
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
          <div className="day-shift" role="group" aria-label="Changer de jour">
            <button type="button" className="btn btn-ghost" aria-label="Jour précédent" onClick={() => setPickedYmd(shiftYmd(ymd, -1))}>
              ‹ Veille
            </button>
            <button type="button" className="btn btn-ghost" aria-pressed={ymd === localYmd(now)} onClick={() => setPickedYmd(localYmd(now))}>
              Aujourd'hui
            </button>
            <button type="button" className="btn btn-ghost" aria-pressed={ymd === shiftYmd(localYmd(now), 1)} onClick={() => setPickedYmd(shiftYmd(localYmd(now), 1))}>
              Demain
            </button>
            <button type="button" className="btn btn-ghost" aria-label="Jour suivant" onClick={() => setPickedYmd(shiftYmd(ymd, 1))}>
              Lendemain ›
            </button>
          </div>
          <label className="field">
            <span className="muted small">Autre jour</span>
            <input
              type="date"
              value={ymdToInput(ymd)}
              onChange={(e) => setPickedYmd(e.target.value ? e.target.value.replaceAll("-", "") : null)}
            />
          </label>
          <div className="service-picker" role="group" aria-label="Mon service ce jour-là">
            {services.map((s) => {
              // The mask of the version that runs on this date, never the union of all versions.
              const onDay = serviceVersionsOn(duties.versions, s, ymd, chipDay);
              const mask = onDay.length === 0 ? "pas ce jour" : onDay.map((v) => readableDays(v.days)).join(" / ");
              const spoken = onDay.length === 0 ? "aucune version ce jour" : onDay.map((v) => readableDays(v.days)).join(" ou ");
              return (
                <button
                  key={s}
                  type="button"
                  className="line-chip service-chip"
                  aria-pressed={chosen === s}
                  aria-label={`Service ${s}, ${spoken}`}
                  onClick={() => chooseService(s)}
                >
                  <span>{s}</span>
                  <span className="chip-days">{mask}</span>
                </button>
              );
            })}
          </div>
          {chosen === null && <p className="muted">Choisis ton service pour ce jour.</p>}
          {showVersionPicker && (
            <div className="version-picker" role="group" aria-label={`Version du service ${chosen}`}>
              <button type="button" className="line-chip version-chip" aria-pressed={pickedVersion === null} onClick={() => chooseVersion(null)}>
                <span>Auto</span>
                <span className="chip-days">selon le jour</span>
              </button>
              {serviceVersions.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  className="line-chip version-chip"
                  aria-pressed={pickedVersion?.id === v.id}
                  onClick={() => chooseVersion(v.id)}
                >
                  <span>{v.date ? formatYmd(v.date) : readableDays(v.days)}</span>
                  <span className="chip-days">
                    {v.date ? `${readableDays(v.days)} · ` : ""}{DAY_CODE_LABELS[v.dayCode]}
                  </span>
                </button>
              ))}
            </div>
          )}
          {body}
        </>
      )}

      {bundled === undefined && duties.state !== "ok" && <p className="muted">Chargement de tes services…</p>}
      {bundled === null && (
        <div className="card alert" role="alert">
          <p>
            <strong>Services préchargés indisponibles</strong>
          </p>
          <p>Copibus n'a pas pu charger tes services (pas de réseau ?). Réessaie, ou importe ton fichier ci-dessous.</p>
          <button type="button" className="btn" onClick={retryBundled}>
            Réessayer
          </button>
        </div>
      )}
      <ImportCard
        duties={duties}
        imported={imported}
        added={added}
        standalone={standalone}
        onChange={changeDuties}
      />
    </section>
  );
}
