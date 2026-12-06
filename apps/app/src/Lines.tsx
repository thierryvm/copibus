import { useEffect, useMemo, useState } from "react";
import {
  afterMidnightTrips,
  feedCovers,
  formatClock,
  parseLinePackage,
  parseNetworkIndex,
  previousServiceDate,
  toServiceDate,
  tripsOn,
  type LinePackage,
  type NetworkIndex,
  type NetworkIndexEntry,
  type Trip,
} from "@copibus/core";
import { NIGHT_END_HOUR, useToday } from "./useToday.ts";

type Load<T> = { state: "loading" } | { state: "error" } | { state: "ok"; value: T };

async function fetchJson(path: string): Promise<unknown> {
  const res = await fetch(`/data/${path}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function useLoad<T>(path: string | null, parse: (json: unknown) => T): Load<T> | null {
  const [result, setResult] = useState<{ path: string; load: Load<T> } | null>(null);
  useEffect(() => {
    if (path === null) return;
    let alive = true;
    fetchJson(path)
      .then((json) => alive && setResult({ path, load: { state: "ok", value: parse(json) } }))
      .catch(() => alive && setResult({ path, load: { state: "error" } }));
    return () => {
      alive = false;
    };
  }, [path, parse]);
  if (path === null) return null;
  return result?.path === path ? result.load : { state: "loading" };
}

const longDate = new Intl.DateTimeFormat("fr-BE", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

function ymdToLabel(ymd: string): string {
  return longDate.format(new Date(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8)));
}

function LineBadge({ line }: { line: { short_name: string; color: string; text_color: string } }) {
  return (
    <span className="line-badge" style={{ background: `#${line.color}`, color: `#${line.text_color}` }}>
      {line.short_name}
    </span>
  );
}

function TripRow({ trip }: { trip: Trip }) {
  const first = trip.times.at(0);
  const last = trip.times.at(-1);
  if (!first || !last) return null;
  return (
    <li>
      <details className="trip">
        <summary>
          <span className="clock">{formatClock(first.departure)}</span>
          <span className="trip-main">
            <span>
              départ {first.stop.name} {formatClock(first.departure)}
            </span>
            <span className="muted small">
              → {last.stop.name} {formatClock(last.arrival)}
              {trip.shortName && <> · course {trip.shortName}</>}
            </span>
          </span>
        </summary>
        <ol className="stops">
          {trip.times.map((t, i) => (
            <li key={i}>
              <span className="clock">{formatClock(t.departure)}</span>
              <span>
                {t.stop.name}
                {t.stop.quai && <span className="muted small"> · quai {t.stop.quai}</span>}
              </span>
            </li>
          ))}
        </ol>
      </details>
    </li>
  );
}

function NightTrips({ pkg, ymd }: { pkg: LinePackage; ymd: string }) {
  const trips = useMemo(() => afterMidnightTrips(pkg, ymd), [pkg, ymd]);
  if (trips.length === 0) return null;
  return (
    <section className="direction" aria-label="Service d'hier après minuit">
      <h3>
        Service d'hier (après minuit) <span className="muted small">· {trips.length} départs</span>
      </h3>
      <ul className="trips">
        {trips.map((t) => (
          <TripRow key={t.id} trip={t} />
        ))}
      </ul>
    </section>
  );
}

function LineDay({ entry, pkg, ymd }: { entry: NetworkIndexEntry; pkg: LinePackage; ymd: string }) {
  const trips = useMemo(() => tripsOn(pkg, ymd), [pkg, ymd]);
  const directions = useMemo(() => {
    const byDir = new Map<number, Trip[]>();
    for (const t of trips) byDir.set(t.direction, [...(byDir.get(t.direction) ?? []), t]);
    return [...byDir.entries()].sort(([a], [b]) => a - b);
  }, [trips]);

  return (
    <>
      <h2 className="line-title">
        <LineBadge line={entry} /> {entry.long_name}
      </h2>
      {trips.length === 0 ? (
        <div className="card">
          <p>Aucun départ publié pour ce jour sur cette ligne.</p>
        </div>
      ) : (
        directions.map(([dir, list]) => (
          <section key={dir} className="direction" aria-label={`Direction ${list[0]?.headsign ?? dir}`}>
            <h3>
              Vers {list[0]?.headsign ?? `direction ${dir}`} <span className="muted small">· {list.length} départs</span>
            </h3>
            <ul className="trips">
              {list.map((t) => (
                <TripRow key={t.id} trip={t} />
              ))}
            </ul>
          </section>
        ))
      )}
    </>
  );
}

export function Lines() {
  const now = useToday();
  const ymd = toServiceDate(now);
  const night = now.getHours() < NIGHT_END_HOUR;
  const index = useLoad<NetworkIndex>("index.json", parseNetworkIndex);
  const [selected, setSelected] = useState<string | null>(null);
  const entry = index?.state === "ok" ? (index.value.lines.find((l) => l.route_id === selected) ?? null) : null;
  const pkg = useLoad<LinePackage>(entry?.file ?? null, parseLinePackage);

  if (!index || index.state === "loading") {
    return (
      <p className="muted" role="status">
        Chargement du réseau…
      </p>
    );
  }
  if (index.state === "error") {
    return (
      <div className="card alert" role="alert">
        <p>Impossible de lire les horaires. Vérifie la connexion puis rouvre l'application.</p>
      </div>
    );
  }
  const { source, lines } = index.value;
  const covered = feedCovers(source, ymd);

  return (
    <section aria-labelledby="lines-title">
      <p className="eyebrow">{ymdToLabel(ymd)}</p>
      <h1 id="lines-title">Lignes</h1>
      <p className="muted">Horaire public TEC du {ymdToLabel(ymd)} (pas ton service).</p>
      {!covered && (
        <div className="card alert" role="alert">
          <p>
            <strong>Horaires périmés.</strong> Les données publiées couvrent du {ymdToLabel(source.feed_start)} au{" "}
            {ymdToLabel(source.feed_end)}. Ne te fie pas à ces horaires aujourd'hui.
          </p>
        </div>
      )}
      <div className="line-picker" role="group" aria-label="Choisir une ligne">
        {lines.map((l) => (
          <button
            key={l.route_id}
            type="button"
            className="line-chip"
            aria-pressed={l.route_id === selected}
            onClick={() => setSelected(l.route_id)}
          >
            <LineBadge line={l} />
            <span className="small">{l.long_name}</span>
          </button>
        ))}
      </div>
      {entry && pkg?.state === "loading" && (
        <p className="muted" role="status">
          Chargement de la ligne {entry.short_name}…
        </p>
      )}
      {entry && pkg?.state === "error" && (
        <div className="card alert" role="alert">
          <p>Les horaires de la ligne {entry.short_name} sont illisibles. Ne t'y fie pas.</p>
        </div>
      )}
      {entry && pkg?.state === "ok" && pkg.value.route.id !== entry.route_id && (
        <div className="card alert" role="alert">
          <p>Le fichier de la ligne {entry.short_name} ne correspond pas à cette ligne. Ne t'y fie pas.</p>
        </div>
      )}
      {entry && pkg?.state === "ok" && pkg.value.route.id === entry.route_id && (
        <>
          {night && feedCovers(source, previousServiceDate(ymd)) && <NightTrips pkg={pkg.value} ymd={ymd} />}
          {covered && <LineDay entry={entry} pkg={pkg.value} ymd={ymd} />}
        </>
      )}
      <p className="muted small attribution">
        {source.attribution} ({source.licence}). {source.modified} Version des données : {source.feed_version}.
      </p>
    </section>
  );
}
