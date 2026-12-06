import { Suspense, lazy, useEffect, useMemo, useState, type ChangeEvent, type ReactNode } from "react";
import {
  dayCodeOn,
  decodePolyline,
  dutyServices,
  feedCovers,
  findCourseTrip,
  firstDutyDate,
  plannedService,
  dayGpx,
  formatClock,
  gpxDocument,
  gpxFileName,
  haversine,
  headingAlong,
  parseDutyFile,
  parseLinePackage,
  parseNetworkIndex,
  parseServiceTime,
  previousServiceDate,
  selectDutyVersion,
  stopLabel,
  streetViewUrl,
  toServiceDate,
  tripGpx,
  vehicleChanges,
  type CourseMatch,
  type DayCode,
  type DayCodeResult,
  type DutyEntry,
  type DutySelection,
  type DutyVersion,
  type LatLon,
  type LinePackage,
  type Service,
  type Source,
  type Stop,
  type VehicleChange,
} from "@copibus/core";
import type { DriveLeg } from "./Drive.tsx";
import { sayNow } from "./Mascot.tsx";
import { ScreenOnCard } from "./ScreenOn.tsx";
import { NIGHT_END_HOUR, useToday } from "./useToday.ts";

const Drive = lazy(() => import("./Drive.tsx"));

const DUTIES_KEY = "copibus.duties";
const SERVICE_KEY_PREFIX = "copibus.service.";
/** Duty files are small; anything larger is not one. */
const MAX_FILE_BYTES = 512 * 1024;
/** TEC Liège-Verviers region, the one the Banneux depot belongs to. */
const REGION = "L";

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string | null): boolean {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

type Duties = { state: "none" } | { state: "invalid" } | { state: "ok"; versions: DutyVersion[] };

/** The duty file shipped with the app, so a driver finds their services without importing anything. */
const BUNDLED_DUTIES_PATH = "duties.json";

/** A slow network must not leave the driver on "loading" forever. */
const BUNDLED_TIMEOUT_MS = 10_000;

/**
 * The shipped duty file as text: undefined while loading, null when missing,
 * unreadable or too slow to come. `retry` fetches it again.
 */
function useBundledDuties(): { text: string | null | undefined; retry: () => void } {
  const [text, setText] = useState<string | null | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    fetch(`/data/${BUNDLED_DUTIES_PATH}`, { signal: AbortSignal.timeout(BUNDLED_TIMEOUT_MS) })
      .then((res) => (res.ok ? res.text() : null))
      .then((body) => {
        if (alive) setText(body !== null && body.length <= MAX_FILE_BYTES ? body : null);
      })
      .catch(() => {
        if (alive) setText(null);
      });
    return () => {
      alive = false;
    };
  }, [attempt]);
  const retry = () => {
    setText(undefined);
    setAttempt((n) => n + 1);
  };
  return { text, retry };
}

function parseStored(raw: string | null): Duties {
  if (raw === null) return { state: "none" };
  try {
    return { state: "ok", versions: parseDutyFile(JSON.parse(raw)) };
  } catch {
    return { state: "invalid" };
  }
}

type Network =
  | { state: "loading" }
  | { state: "error" }
  | { state: "ok"; source: Source; services: Service[]; packages: LinePackage[] };

async function fetchJson(path: string): Promise<unknown> {
  const res = await fetch(`/data/${path}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/**
 * Every line package: the day code depends on the whole network, and the
 * courses of a service are looked up in the timetables.
 */
function useNetwork(): Network {
  const [network, setNetwork] = useState<Network>({ state: "loading" });
  useEffect(() => {
    let alive = true;
    (async () => {
      const index = parseNetworkIndex(await fetchJson("index.json"));
      const packages = await Promise.all(index.lines.map(async (l) => parseLinePackage(await fetchJson(l.file))));
      return { source: index.source, services: packages.flatMap((p) => p.services), packages };
    })()
      .then((value) => alive && setNetwork({ state: "ok", ...value }))
      .catch(() => alive && setNetwork({ state: "error" }));
    return () => {
      alive = false;
    };
  }, []);
  return network;
}

const DAY_CODE_LABELS: Record<DayCode, string> = {
  N3: "jour scolaire",
  ME: "mercredi scolaire",
  VA: "congé scolaire",
  SA: "samedi",
  DI: "dimanche",
  FE: "jour férié",
};


const longDate = new Intl.DateTimeFormat("fr-BE", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

function ymdToDate(ymd: string): Date {
  return new Date(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8));
}

function ymdToInput(ymd: string): string {
  return `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
}

function formatYmd(ymd: string): string {
  return `${ymd.slice(6, 8)}/${ymd.slice(4, 6)}/${ymd.slice(0, 4)}`;
}

/** Times past midnight are written 24:xx, 25:xx on the sheet; show the clock time. */
function clock(hhmm: string): string {
  const [h = "0", m = "00"] = hhmm.split(":");
  return `${String(Number(h) % 24).padStart(2, "0")}:${m}`;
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
          ? `Le service ${service} n'est pas dans tes services importés.`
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
      <p className="muted small">Fie-toi à ta feuille de service papier.</p>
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

function DutySheet({ version, day, packages, ymd }: { version: DutyVersion; day: Extract<DayCodeResult, { status: "known" }>; packages: readonly LinePackage[]; ymd: string }) {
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
        return findCourseTrip(packages, e.course, ymd, start);
      }),
    [entries, packages, ymd],
  );
  const end = entries.find((e) => e.kind === "end");
  const [driving, setDriving] = useState(false);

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
    return (
      <li key={i} className={`step step-${entry.kind}`}>
        <div className="step-time">
          <span className="clock">{clock(entry.start)}</span>
          {badge && <span className={badge.className}>{badge.text}</span>}
          {entry.vehicle && <span className="muted small">bus {entry.vehicle}</span>}
        </div>
        <div className="step-body">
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
            <p className="warn">
              Tu es arrivé à <strong>{stopLabel(otherPole.from)}</strong> ; cette course part de{" "}
              <strong>{stopLabel(otherPole.to)}</strong>. Change de poteau.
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
          {DAY_CODE_LABELS[day.code]}
          {end && <> · fin {clock(end.start)}</>}
        </span>
      </div>
      {legs.length > 0 && (
        <div className="day-gpx">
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
        </div>
      )}
      <ol className="steps">{steps}</ol>
      {driving && (
        <Suspense fallback={<div className="drive drive-loading">Chargement de la carte…</div>}>
          <Drive legs={legs} ymd={ymd} service={version.service} onClose={() => setDriving(false)} />
        </Suspense>
      )}
      <p className="muted small">
        Horaires et arrêts : données TEC officielles. Les liens Street View ouvrent Google Maps ; l'image peut dater de
        plusieurs années.
      </p>
    </div>
  );
}

function ImportCard({ duties, imported, onChange }: { duties: Duties; imported: boolean; onChange: (raw: string | null) => void }) {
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
          {dutyServices(duties.versions).length} service(s) importé(s), {duties.versions.length} version(s). Ils restent
          sur ce téléphone.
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
          {imported ? "Remplacer mes services" : "Importer mes services"}
          <input type="file" accept="application/json,.json" onChange={onFile} />
        </label>
        {imported && (
          <button type="button" className="btn btn-ghost" onClick={() => onChange(null)}>
            Revenir aux services préchargés
          </button>
        )}
      </div>
    </div>
  );
}

export function Today() {
  const now = useToday();
  const [raw, setRaw] = useState<string | null>(() => readStorage(DUTIES_KEY));
  const { text: bundled, retry: retryBundled } = useBundledDuties();
  // An import made in another tab of the app applies here too.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === DUTIES_KEY || e.key === null) setRaw(readStorage(DUTIES_KEY));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  // A file the driver imported wins over the one shipped with the app.
  const imported = raw !== null;
  const duties = useMemo(() => parseStored(raw ?? bundled ?? null), [raw, bundled]);

  const defaultYmd = useMemo(() => {
    const today = toServiceDate(now);
    // Before 03:00 the driver is most likely finishing yesterday's service.
    if (now.getHours() < NIGHT_END_HOUR) return previousServiceDate(today);
    // On a day off (a Sunday), open on the next day a service could run.
    return (duties.state === "ok" && firstDutyDate(duties.versions, today)) || today;
  }, [now, duties]);
  const [pickedYmd, setPickedYmd] = useState<string | null>(null);
  const ymd = pickedYmd ?? defaultYmd;
  const [storageError, setStorageError] = useState(false);

  const [service, setService] = useState<string | null>(null);
  const [serviceYmd, setServiceYmd] = useState<string | null>(null);
  const services = duties.state === "ok" ? dutyServices(duties.versions) : [];
  // The chosen service belongs to one date: never carry yesterday's choice over.
  // A saved choice counts only while the services still list it (a new file
  // may drop it); otherwise the service read for that exact date is the one.
  const saved = readStorage(SERVICE_KEY_PREFIX + ymd);
  const chosen =
    serviceYmd === ymd
      ? service
      : saved !== null && services.includes(saved)
        ? saved
        : duties.state === "ok"
          ? plannedService(duties.versions, ymd)
          : null;

  const network = useNetwork();

  function changeDuties(next: string | null) {
    setStorageError(!writeStorage(DUTIES_KEY, next));
    setRaw(next);
  }

  function chooseService(next: string) {
    writeStorage(SERVICE_KEY_PREFIX + ymd, next);
    setService(next);
    setServiceYmd(ymd);
  }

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
    else if (!feedCovers(network.source, ymd))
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
    else {
      const day = dayCodeOn(network.services, ymd, REGION);
      const selection = selectDutyVersion(duties.versions, chosen, ymd, day);
      body =
        selection.status === "found" && day.status === "known" ? (
          <>
            <ScreenOnCard />
            <DutySheet version={selection.version} day={day} packages={network.packages} ymd={ymd} />
          </>
        ) : selection.status === "found" ? null : (
          <SelectionAlert selection={selection} service={chosen} ymd={ymd} />
        );
    }
  }

  return (
    <section aria-labelledby="today-title">
      <p className="eyebrow">{longDate.format(ymdToDate(ymd))}</p>
      <h1 id="today-title">Mon service</h1>

      {duties.state === "invalid" && (
        <div className="card alert" role="alert">
          <p>
            <strong>Fichier de services illisible</strong>
          </p>
          <p>Le fichier de services de ce téléphone n'est plus valide. Reviens aux services préchargés ou importe-le à nouveau.</p>
        </div>
      )}
      {storageError && (
        <div className="card alert" role="alert">
          <p>
            <strong>Enregistrement impossible</strong>
          </p>
          <p>Le téléphone refuse de garder les services (navigation privée ?). Ils seront perdus en fermant l'app.</p>
        </div>
      )}

      {duties.state === "ok" && (
        <>
          <label className="field">
            <span className="muted small">Jour</span>
            <input
              type="date"
              value={ymdToInput(ymd)}
              onChange={(e) => setPickedYmd(e.target.value ? e.target.value.replaceAll("-", "") : null)}
            />
          </label>
          <div className="service-picker" role="group" aria-label="Mon service ce jour-là">
            {services.map((s) => (
              <button key={s} type="button" className="line-chip" aria-pressed={chosen === s} onClick={() => chooseService(s)}>
                {s}
              </button>
            ))}
          </div>
          {chosen === null && <p className="muted">Choisis ton service pour ce jour.</p>}
          {body}
        </>
      )}

      {!imported && bundled === undefined && <p className="muted">Chargement de tes services…</p>}
      {!imported && bundled === null && (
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
      <ImportCard duties={duties} imported={imported} onChange={changeDuties} />
    </section>
  );
}
