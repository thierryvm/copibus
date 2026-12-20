import { useEffect, useMemo, useState } from "react";
import { dutyServices, feedCovers, planDutyDay, toServiceDate, type DutyVersion } from "@copibus/core";
import { DAY_STATUS_LABELS, cachedCourseMatches } from "./dayStatus.ts";
import { versionStatus } from "./Me.tsx";
import { DutyMask, versionBreaks, versionHours, versionKind } from "./ServiceCard.tsx";
import { DutySheet } from "./Today.tsx";
import { REGION, formatYmd, useDuties, useNetwork, ymdToDate } from "./data.ts";
import { useToday } from "./useToday.ts";
import { Illustration } from "./Illustration.tsx";

const longDate = new Intl.DateTimeFormat("fr-BE", { weekday: "long", day: "numeric", month: "long" });

/** The version asked in the URL: #/discover?v=204-NSA. */
export function versionFromHash(hash: string): string | null {
  const query = hash.split("?")[1];
  if (!query) return null;
  return new URLSearchParams(query).get("v");
}

/** Link to discover one version (or the list, without id). */
export function discoverHref(versionId?: string): string {
  return versionId ? `#/discover?v=${encodeURIComponent(versionId)}` : "#/discover";
}

/** Versions grouped by service number, in catalogue order. */
export function groupByService(versions: readonly DutyVersion[]): { service: string; versions: DutyVersion[] }[] {
  return dutyServices(versions).map((service) => ({ service, versions: versions.filter((v) => v.service === service) }));
}

function useHashVersion(): string | null {
  const [id, setId] = useState(() => versionFromHash(window.location.hash));
  useEffect(() => {
    const onHash = () => setId(versionFromHash(window.location.hash));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  return id;
}

/**
 * "Découvrir un service": any service, any version, whatever the day, to look
 * at its route and watch it in simulation. Nothing of the driver's planning
 * or day choices is read or changed here, so it can be shown to a colleague.
 */
export function Discover() {
  const now = useToday();
  const todayYmd = toServiceDate(now);
  const { duties } = useDuties();
  const network = useNetwork();
  const versionId = useHashVersion();
  const versions = useMemo(() => (duties.state === "ok" ? duties.versions : []), [duties]);
  const version = versionId === null ? null : (versions.find((v) => v.id === versionId) ?? null);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [versionId]);

  if (duties.state !== "ok") return <p className="muted">Chargement des services…</p>;

  if (version === null) {
    return (
      <section aria-labelledby="discover-title" className="discover">
        <Illustration name="hero" />
        <h1 id="discover-title">
          Découvrir un service
        </h1>
        <p className="muted">
          Choisis n'importe quel service, n'importe quelle version, pour regarder son parcours et le visionner en simulation, comme en
          conduite. Ton planning et tes choix de jours ne changent pas.
        </p>
        {versionId !== null && (
          <div className="card alert" role="alert">
            <p>Ce service n'est plus dans le catalogue de ce téléphone.</p>
          </div>
        )}
        {groupByService(versions).map((g) => (
          <div key={g.service} className="discover-group">
            <h2 className="me-title">Service {g.service}</h2>
            <ul className="me-list" role="list">
              {g.versions.map((v) => {
                const status = versionStatus(v, network, todayYmd);
                const hours = versionHours(v);
                return (
                  <li key={v.id}>
                    <a className="me-row discover-row" href={discoverHref(v.id)}>
                      <span className="wk-svc">{v.service}</span>
                      <span className="me-row-text">
                        <span>
                          {v.date ? `Le ${formatYmd(v.date)}` : versionKind(v)}
                          {hours ? <span className="muted small"> · {hours}</span> : null}
                        </span>
                        <DutyMask version={v} />
                      </span>
                      <span className={`pill pill-${status}`}>{DAY_STATUS_LABELS[status]}</span>
                    </a>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        <a className="sheet-lines" href="#/lines">
          Ou regarder une ligne seule, n'importe quel jour
        </a>
      </section>
    );
  }

  let body;
  if (network.state === "loading") body = <p className="muted">Chargement des horaires TEC…</p>;
  else if (network.state === "error")
    body = (
      <div className="card alert" role="alert">
        <p>Horaires TEC indisponibles (pas de réseau ?). Réessaie plus tard.</p>
      </div>
    );
  else {
    const plan = planDutyDay(versions, version.service, todayYmd, network.services, REGION, feedCovers(network.source, todayYmd), version.id);
    if (plan.status !== "ready")
      body = (
        <div className="card alert" role="alert">
          <p>
            <strong>Pas d'horaires TEC pour cette version</strong>
          </p>
          <p>Aucun jour des horaires chargés ne correspond à cette version : Copibus ne peut pas retrouver ses courses ni sa carte.</p>
        </div>
      );
    else {
      const matches = cachedCourseMatches(plan.version, network.packages, plan.timetableYmd);
      body = (
        <>
          <p className="muted small">
            Courses, arrêts et carte d'après les horaires TEC du {longDate.format(ymdToDate(plan.timetableYmd))}, un jour où cette
            version roule.
          </p>
          <DutySheet key={`discover:${version.id}`} version={plan.version} matches={matches} ymd={plan.timetableYmd} liveYmd={todayYmd} discover />
        </>
      );
    }
  }

  const hours = versionHours(version);
  const breaks = versionBreaks(version);
  return (
    <section aria-labelledby="discover-title" className="discover">
      <a className="link-btn discover-back" href={discoverHref()}>
        ‹ Tous les services
      </a>
      <div className="card discover-head">
        <p className="eyebrow eyebrow-plain">Découverte · ton planning ne change pas</p>
        <h1 id="discover-title" className="discover-title">
          Service {version.service}
        </h1>
        <p className="discover-kind">
          {versionKind(version)} <DutyMask version={version} />
        </p>
        {(hours || breaks.length > 0) && (
          <p>
            {hours && <strong>{hours}</strong>}
            {breaks.map((b) => ` · ${b}`).join("")}
          </p>
        )}
      </div>
      {body}
    </section>
  );
}
