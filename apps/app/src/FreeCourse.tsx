import { Suspense, lazy, useEffect, useMemo, useState } from "react";
import {
  busFollowing,
  displayStopName,
  feedCovers,
  formatClock,
  freeCourseName,
  freeDepartures,
  freeDestination,
  toServiceDate,
  type FreeDeparture,
  type LinePackage,
} from "@copibus/core";
import type { DriveLeg } from "./Drive.tsx";
import { sayNow } from "./Mascot.tsx";
import { secondsSinceMidnight } from "./clock.ts";
import { courseLeg } from "./courseLeg.ts";
import { REGION, formatYmd, useDuties, useNetwork, ymdToDate } from "./data.ts";
import { SPRIMONT_DEPOT_KEY, useFlag } from "./settings.ts";
import { depotTripServices, nextVehicleDay, normalizeVehicleCode, vehicleCourses, vehicleCoursesFrom, vehicleSentence } from "./vehicleCode.ts";
import { useToday } from "./useToday.ts";

const Drive = lazy(() => import("./Drive.tsx"));

const dayLabel = new Intl.DateTimeFormat("fr-BE", { weekday: "long", day: "numeric", month: "long" });

/** The last free drive, to pick it up again after the phone reloaded the app. */
const LAST_KEY = "copibus.freeCourse";
/** How many departures are listed at once: enough for the next hour or two on every line. */
const SHOWN = 40;

interface Saved {
  readonly ymd: string;
  readonly trips: readonly string[];
}

/** The saved free drive, or null when absent, unreadable or of another day. */
export function parseSavedFree(raw: string | null, ymd: string): Saved | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as unknown;
    if (typeof v !== "object" || v === null) return null;
    const { ymd: day, trips } = v as { ymd?: unknown; trips?: unknown };
    if (day !== ymd || !Array.isArray(trips) || trips.length === 0 || !trips.every((t) => typeof t === "string")) return null;
    return { ymd: day, trips: trips as string[] };
  } catch {
    return null;
  }
}

function readSaved(ymd: string): Saved | null {
  try {
    return parseSavedFree(window.localStorage.getItem(LAST_KEY), ymd);
  } catch {
    return null;
  }
}

function writeSaved(saved: Saved): void {
  try {
    window.localStorage.setItem(LAST_KEY, JSON.stringify(saved));
  } catch {
    // Not critical: the drive just cannot be picked up again after a reload.
  }
}

/** A departure as a course of the driving screen: route, stops and times straight from the TEC timetable. */
export function freeLeg(d: FreeDeparture): DriveLeg {
  return courseLeg(freeCourseName(d), d, { headsign: freeDestination(d) });
}

/** Where the course leaves from, as the driver says it: "Remouchamps, Gare". */
export function freeOrigin(d: FreeDeparture): string {
  const first = d.trip.times[0];
  return first ? displayStopName(first.stop.name).replace(/, quai \w+$/u, "") : "";
}

/** "13:10" from seconds; the time field wants HH:MM. */
function hhmm(sec: number): string {
  const s = Math.max(0, Math.min(sec, 24 * 3600 - 60));
  return `${String(Math.floor(s / 3600)).padStart(2, "0")}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}`;
}

function fromHhmm(v: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(v);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 : null;
}

function LineBadge({ pkg }: { pkg: LinePackage }) {
  return (
    <span className="line-badge" style={{ background: `#${pkg.route.color}`, color: `#${pkg.route.text_color}` }}>
      {pkg.route.short_name}
    </span>
  );
}

function DepartureRow({
  d,
  packages,
  ymd,
  services,
  suites,
  onGo,
}: {
  d: FreeDeparture;
  packages: readonly LinePackage[];
  ymd: string;
  /** The depot's services that drive this course today ("201"), from the scanned binders. */
  services: readonly string[] | undefined;
  /** Each service's courses of the day, in order. */
  suites: ReadonlyMap<string, readonly FreeDeparture[]>;
  onGo: (list: FreeDeparture[], simulate: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const first = d.trip.times[0];
  // What the same bus does next, worked out only once the row is opened.
  // In the binders, what follows is the rest of the driver's service; elsewhere,
  // the TEC roster of the bus (which follows the bus, not a driver).
  const fromSheets = (services ?? []).flatMap((service) => {
    const rest = (suites.get(service) ?? []).filter((x) => x.departure > d.departure);
    return rest.length > 0 ? [{ service, rest }] : [];
  });
  const inSheets = (services ?? []).length > 0;
  const next = useMemo(() => (open && !inSheets ? busFollowing(packages, ymd, d) : []), [open, inSheets, packages, ymd, d]);
  if (!first) return null;
  return (
    <li>
      <details className="trip free-trip" onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>
          <span className="clock">{formatClock(d.departure)}</span>
          <span className="trip-main">
            <span>
              <LineBadge pkg={d.pkg} /> <strong>{freeOrigin(d)}</strong>
            </span>
            <span>
              <strong>→ {freeDestination(d)}</strong>
            </span>
            <span className="muted small">
              arrivée {formatClock(d.arrival)} · course {freeCourseName(d)}
              {services && services.length > 0 && <> · dans ton {services.join(", ")}</>}
            </span>
            {d.through.length > 0 && <span className="muted small">passe par {d.through.join(" · ")}</span>}
          </span>
        </summary>
        {open && (
          <div className="free-actions">
            <p className="free-actions-title">Cette course</p>
            <div className="free-pair">
              <button type="button" className="btn btn-big btn-go" onClick={() => onGo([d], false)}>
                Guider pour de vrai
              </button>
              <button type="button" className="btn btn-big btn-ghost" onClick={() => onGo([d], true)}>
                ▶ Simuler (à l'arrêt)
              </button>
            </div>
            {fromSheets.map(({ service, rest }) => (
              <div key={service} className="free-actions">
                <p className="free-actions-title">
                  Avec la suite de ton {service} ({rest.length} course{rest.length > 1 ? "s" : ""} de plus)
                </p>
                <div className="free-pair">
                  <button type="button" className="btn btn-big btn-ghost" onClick={() => onGo([d, ...rest], false)}>
                    Guider pour de vrai
                  </button>
                  <button type="button" className="btn btn-big btn-ghost" onClick={() => onGo([d, ...rest], true)}>
                    ▶ Simuler (à l'arrêt)
                  </button>
                </div>
                <p className="muted small">D'après ta farde du {service} : {rest.map((n) => `${formatClock(n.departure)} ${freeCourseName(n)}`).join(", ")}.</p>
              </div>
            ))}
            {next.length > 0 && (
              <>
                <p className="free-actions-title">
                  Avec la suite de ce bus ({next.length} course{next.length > 1 ? "s" : ""} de plus)
                </p>
                <div className="free-pair">
                  <button type="button" className="btn btn-big btn-ghost" onClick={() => onGo([d, ...next], false)}>
                    Guider pour de vrai
                  </button>
                  <button type="button" className="btn btn-big btn-ghost" onClick={() => onGo([d, ...next], true)}>
                    ▶ Simuler (à l'arrêt)
                  </button>
                </div>
                <p className="muted small">
                  Suite d'après le roulement TEC de ce bus :{" "}
                  {next.map((n) => `${formatClock(n.departure)} ${freeCourseName(n)}`).join(", ")}. Un roulement suit le bus, pas le chauffeur :
                  vérifie avec ce que le dépôt t'a donné.
                </p>
              </>
            )}
            <p className="muted small">
              « Pour de vrai » suit ton GPS : en attendant d'être sur la ligne, Ève te dit de rejoindre le départ. « Simuler » fait rouler le bus
              tout seul depuis le départ, pour voir et entendre le parcours.
            </p>
            <ol className="stops">
              {d.trip.times.map((t, i) => (
                <li key={i}>
                  <span className="clock">{formatClock(t.departure)}</span>
                  <span>
                    {displayStopName(t.stop.name)}
                    {t.stop.quai && !/quai/iu.test(displayStopName(t.stop.name)) && <span className="muted small"> · quai {t.stop.quai}</span>}
                  </span>
                </li>
              ))}
            </ol>
          </div>
        )}
      </details>
    </li>
  );
}

/**
 * "Rouler une autre course": the depot changed the driver's service, or gave
 * them a course to cover. Any TEC course of the day, found by line, time and a
 * place it passes, guided like a course of the sheet. The driver's planning
 * and day choices are not touched.
 */
export function FreeCourse() {
  const now = useToday();
  const ymd = toServiceDate(now);
  const network = useNetwork();
  const [route, setRoute] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  // From now by default (the clock), or the whole day (empty) when the driver asks for it.
  const [time, setTime] = useState(() => hhmm(secondsSinceMidnight(ymd, Date.now())));
  const [onlyDepot, setOnlyDepot] = useState(true);
  const [sim, setSim] = useState<{ ymd: string; legs: DriveLeg[]; name: string } | null>(null);
  const [codeOther, setCodeOther] = useState<{ code: string; ymd: string; legs: DriveLeg[] } | null>(null);
  const [driving, setDriving] = useState<{ legs: DriveLeg[]; name: string } | null>(null);
  const [saved, setSaved] = useState<Saved | null>(() => readSaved(ymd));
  const { duties } = useDuties();
  // The depot chosen in "Moi": its binders are the ones loaded here.
  const [fromSprimont] = useFlag(SPRIMONT_DEPOT_KEY);
  const depotName = fromSprimont ? "Sprimont" : "Banneux";
  const [code, setCode] = useState("");
  const [codeMiss, setCodeMiss] = useState<string | null>(null);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  const packages = useMemo(() => (network.state === "ok" ? network.packages : []), [network]);
  const fromSec = fromHhmm(time) ?? 0;
  const depotTrips = useMemo(
    () => (network.state === "ok" && duties.state === "ok" ? depotTripServices(duties.versions, ymd, network, REGION, feedCovers(network.source, ymd)) : new Map<string, string[]>()),
    [network, duties, ymd],
  );
  // Each service of the binders, its courses of the day in order: "the rest of my 201".
  const serviceSuites = useMemo(() => {
    const out = new Map<string, FreeDeparture[]>();
    if (depotTrips.size === 0) return out;
    for (const d of freeDepartures(packages, ymd)) {
      for (const service of depotTrips.get(d.trip.id) ?? []) out.set(service, [...(out.get(service) ?? []), d]);
    }
    return out;
  }, [packages, ymd, depotTrips]);
  const departures = useMemo(
    () =>
      freeDepartures(packages, ymd, { fromSec, graceS: time ? 15 * 60 : 0, routeIds: route ? [route] : undefined, query }).filter(
        (d) => !onlyDepot || depotTrips.has(d.trip.id),
      ),
    [packages, ymd, fromSec, time, route, query, onlyDepot, depotTrips],
  );

  const go = (list: FreeDeparture[], simulate: boolean) => {
    const first = list[0];
    if (!first) return;
    const name = list.map(freeCourseName).join(", ");
    const what = `${list.length === 1 ? "la course" : `${list.length} courses, à commencer par la`} ${freeCourseName(first)} : départ à ${formatClock(first.departure)} de ${freeOrigin(first)}, vers ${freeDestination(first)}.`;
    // Speaking inside the tap unlocks speech on iOS for the whole drive.
    if (simulate) {
      sayNow(`Simulation de ${what}`);
      setSim({ ymd, legs: list.map(freeLeg), name });
      return;
    }
    const record = { ymd, trips: list.map((d) => d.trip.id) };
    writeSaved(record);
    setSaved(record);
    sayNow(`C'est parti pour ${what}`);
    setDriving({ legs: list.map(freeLeg), name });
  };

  // The PFE vehicle code: the depot's sheets say which courses it drives today.
  const loadCode = () => {
    const wanted = normalizeVehicleCode(code);
    if (!wanted || network.state !== "ok" || duties.state !== "ok") return;
    const all = vehicleCourses(duties.versions, wanted, ymd, network, REGION, feedCovers(network.source, ymd));
    const left = vehicleCoursesFrom(all, secondsSinceMidnight(ymd, Date.now()));
    if (left.length === 0) {
      setCodeMiss(all.length === 0 ? wanted : `${wanted}-done`);
      // Not driven (any more) today: the day it runs, to watch it in simulation.
      const source = network.source;
      const other = all.length > 0 ? { ymd, courses: all } : nextVehicleDay(duties.versions, wanted, ymd, network, REGION, (d) => feedCovers(source, d));
      setCodeOther(other ? { code: wanted, ymd: other.ymd, legs: other.courses.map((c) => c.leg) } : null);
      sayNow(vehicleSentence(wanted, undefined));
      return;
    }
    setCodeMiss(null);
    setCodeOther(null);
    const record = { ymd, trips: left.map((c) => c.tripId) };
    writeSaved(record);
    setSaved(record);
    // Speaking inside the tap unlocks speech on iOS for the whole drive.
    sayNow(vehicleSentence(wanted, left[0]));
    setDriving({ legs: left.map((c) => c.leg), name: `véhicule ${wanted}` });
  };

  // The last free drive of the day, rebuilt from the timetable.
  const resume = useMemo(() => {
    if (!saved || packages.length === 0) return null;
    const all = freeDepartures(packages, ymd);
    const list = saved.trips.flatMap((id) => all.filter((d) => d.trip.id === id));
    return list.length === saved.trips.length ? list : null;
  }, [saved, packages, ymd]);

  return (
    <section aria-labelledby="free-title" className="free">
      <a className="link-btn discover-back" href="#/today">
        ‹ Mon service
      </a>
      <h1 id="free-title">Rouler une autre course</h1>
      <p className="muted">
        On t'a changé de service ? Tape le code véhicule du PFE, ou choisis une ligne et une heure : Ève te guide avec l'horaire TEC du
        jour. Ton planning ne change pas.
      </p>

      {network.state === "loading" && <p className="muted" role="status">Chargement des horaires TEC…</p>}
      {network.state === "error" && (
        <div className="card alert" role="alert">
          <p>Horaires TEC indisponibles (pas de réseau ?). Réessaie plus tard.</p>
        </div>
      )}
      {network.state === "ok" && !feedCovers(network.source, ymd) && (
        <div className="card alert" role="alert">
          <p>
            <strong>Horaires périmés.</strong> Les horaires de Copibus couvrent du {formatYmd(network.source.feed_start)} au{" "}
            {formatYmd(network.source.feed_end)} : ne t'y fie pas aujourd'hui.
          </p>
        </div>
      )}

      {network.state === "ok" && (
        <>
          <form
            className="card free-code"
            onSubmit={(e) => {
              e.preventDefault();
              loadCode();
            }}
          >
            <label className="free-field">
              <span>
                <strong>Code véhicule</strong> <span className="muted small">(celui que tu tapes dans le PFE, ex. 505048)</span>
              </span>
              <input inputMode="numeric" autoComplete="off" value={code} placeholder="505048" onChange={(e) => setCode(e.target.value)} />
            </label>
            <button type="submit" className="btn btn-big btn-go" disabled={!normalizeVehicleCode(code) || duties.state !== "ok"}>
              Guider ce véhicule à partir de maintenant
            </button>
            {codeMiss !== null && (
              <p className="muted small" role="status">
                {codeMiss.endsWith("-done")
                  ? `Plus aucune course pour le véhicule ${codeMiss.replace("-done", "")} aujourd'hui.`
                  : `Le véhicule ${codeMiss} ne roule pas aujourd'hui dans les fardes de ton dépôt. Tu peux le voir en simulation un jour où il roule, ou choisir la course ci-dessous.`}
              </p>
            )}
            {codeOther && (
              <button
                type="button"
                className="btn btn-big btn-ghost"
                onClick={() => {
                  sayNow(`Simulation du véhicule ${codeOther.code}.`);
                  setSim({ ymd: codeOther.ymd, legs: codeOther.legs, name: `véhicule ${codeOther.code}` });
                }}
              >
                ▶ Voir le {codeOther.code} en simulation ({dayLabel.format(ymdToDate(codeOther.ymd))})
              </button>
            )}
            <p className="muted small">Pour aujourd'hui seulement : ton planning et ton service prévu ne changent pas.</p>
          </form>
          <h2 className="eyebrow eyebrow-plain">Ou une course au choix</h2>
          {resume && (
            <div className="free-resume">
              <button type="button" className="btn btn-big" onClick={() => go(resume, false)}>
                Reprendre la {freeCourseName(resume[0] as FreeDeparture)} de {formatClock((resume[0] as FreeDeparture).departure)}
              </button>
              {resume.length > 1 && (
                <details className="muted small">
                  <summary>
                    et {resume.length - 1} course{resume.length > 2 ? "s" : ""} après
                  </summary>
                  {resume.slice(1).map((d) => `${formatClock(d.departure)} ${freeCourseName(d)}`).join(" · ")}
                </details>
              )}
            </div>
          )}
          <div className="line-picker free-lines" role="group" aria-label="Quelles courses">
            <button type="button" className="line-chip" aria-pressed={onlyDepot} onClick={() => setOnlyDepot(true)}>
              <span className="small">Mes fardes ({depotName})</span>
            </button>
            <button type="button" className="line-chip" aria-pressed={!onlyDepot} onClick={() => setOnlyDepot(false)}>
              <span className="small">Toutes les courses TEC</span>
            </button>
          </div>
          <div className="line-picker free-lines" role="group" aria-label="Ligne">
            <button type="button" className="line-chip" aria-pressed={route === null} onClick={() => setRoute(null)}>
              <span className="small">Toutes</span>
            </button>
            {network.packages.map((p) => (
              <button key={p.route.id} type="button" className="line-chip" aria-pressed={route === p.route.id} onClick={() => setRoute(p.route.id)}>
                <LineBadge pkg={p} />
              </button>
            ))}
          </div>
          <div className="free-filters">
            <label className="free-field">
              <span className="small">{time ? "À partir de" : "Toute la journée"}</span>
              <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
            </label>
            <button type="button" className="btn btn-ghost free-now" onClick={() => setTime(time ? "" : hhmm(secondsSinceMidnight(ymd, Date.now())))}>
              {time ? "Voir toute la journée" : "À partir de maintenant"}
            </button>
            <label className="free-field free-field-wide">
              <span className="small">Passe par (arrêt, village)</span>
              <input type="search" value={query} placeholder="ex. Banneux, Guillemins" onChange={(e) => setQuery(e.target.value)} />
            </label>
          </div>
          {departures.length === 0 ? (
            <div className="card">
              <p>
                {onlyDepot && depotTrips.size === 0
                  ? "Aucune farde de ton dépôt ne roule aujourd'hui (pas de version scannée pour ce jour). Touche « Toutes les courses TEC »."
                  : "Aucun départ trouvé. Change la ligne, l'heure ou le lieu."}
              </p>
            </div>
          ) : (
            <ul className="trips free-list">
              {departures.slice(0, SHOWN).map((d) => (
                <DepartureRow key={d.trip.id} d={d} packages={packages} ymd={ymd} services={depotTrips.get(d.trip.id)} suites={serviceSuites} onGo={go} />
              ))}
            </ul>
          )}
          {departures.length > SHOWN && <p className="muted small">Les {SHOWN} premiers départs : avance l'heure pour voir la suite.</p>}
          <p className="muted small">
            « Mes fardes » : les courses des feuilles du dépôt de {depotName} (choisi dans Moi) valables aujourd'hui, avec le service qui les fait. « Toutes les courses
            TEC » ajoute celles des autres dépôts (Florzé…). Seulement les lignes que Copibus connaît ({network.packages.map((p) => p.route.short_name).join(", ")}). Horaires et arrêts : données
            TEC officielles.
          </p>
        </>
      )}

      {driving && (
        <Suspense fallback={<div className="drive drive-loading">Chargement de la carte…</div>}>
          <Drive legs={driving.legs} entries={[]} ymd={ymd} service={driving.name} prepareSlot={`free:${ymd}`} onClose={() => setDriving(null)} />
        </Suspense>
      )}
      {sim && (
        <Suspense fallback={<div className="drive drive-loading">Chargement de la carte…</div>}>
          <Drive legs={sim.legs} entries={[]} ymd={sim.ymd} service={sim.name} prepareSlot={`free:${sim.ymd}`} simulate onClose={() => setSim(null)} />
        </Suspense>
      )}
    </section>
  );
}
