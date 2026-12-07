import { dayCodeOn, dutyServices, feedCovers, previousServiceDate, selectDutyVersion, toServiceDate } from "@copibus/core";
import { useMemo } from "react";
import { NIGHT_END_HOUR, useToday } from "./useToday.ts";
import {
  DAY_CODE_LABELS,
  REGION,
  SERVICE_KEY_PREFIX,
  clock,
  requestDay,
  savedOrPlannedService,
  useDuties,
  useNetwork,
  useStorageChanges,
  weekDays,
  ymdToDate,
  type Duties,
  type Network,
} from "./data.ts";

const weekday = new Intl.DateTimeFormat("fr-BE", { weekday: "long" });
const shortDate = new Intl.DateTimeFormat("fr-BE", { day: "numeric", month: "long" });

type DayInfo = {
  ymd: string;
  service: string | null;
  hours: string | null;
  /** Breaks of the day, as "Pause 10:05 – 10:40 à Place". */
  breaks: string[];
  note: string | null;
  /** Something the driver should check on the paper sheet. */
  warning: string | null;
};

function describeDay(ymd: string, duties: Duties, network: Network): DayInfo {
  if (duties.state !== "ok") return { ymd, service: null, hours: null, breaks: [], note: null, warning: null };
  const service = savedOrPlannedService(duties.versions, dutyServices(duties.versions), ymd);
  if (service === null) return { ymd, service, hours: null, breaks: [], note: null, warning: null };
  if (network.state === "loading") return { ymd, service, hours: null, breaks: [], note: null, warning: null };
  if (network.state === "error" || !feedCovers(network.source, ymd))
    return { ymd, service, hours: null, breaks: [], note: null, warning: "Type de jour inconnu : vérifie ta feuille." };
  const day = dayCodeOn(network.services, ymd, REGION);
  const selection = selectDutyVersion(duties.versions, service, ymd, day);
  const note = day.status === "known" ? DAY_CODE_LABELS[day.code] : null;
  if (selection.status !== "found")
    return { ymd, service, hours: null, breaks: [], note, warning: "Pas de version claire pour ce jour : vérifie ta feuille." };
  const entries = selection.version.entries;
  const start = entries[0];
  const end = entries.find((e) => e.kind === "end") ?? entries.at(-1);
  const hours = start && end ? `${clock(start.start)} – ${clock(end.start)}` : null;
  const breaks = entries.flatMap((e, i) => {
    if (e.kind !== "break") return [];
    const next = entries[i + 1];
    return [`Pause ${clock(e.start)}${next ? ` – ${clock(next.start)}` : ""} à ${e.place}`];
  });
  return { ymd, service, hours, breaks, note, warning: null };
}

export function Week() {
  const now = useToday();
  const { duties } = useDuties();
  const network = useNetwork();
  const today = useMemo(() => {
    const ymd = toServiceDate(now);
    return now.getHours() < NIGHT_END_HOUR ? previousServiceDate(ymd) : ymd;
  }, [now]);
  // A service chosen in another tab changes this number and renders the week
  // again; seven days are cheap enough to describe on every render.
  useStorageChanges(SERVICE_KEY_PREFIX);
  const days = weekDays(today).map((ymd) => describeDay(ymd, duties, network));

  return (
    <section aria-labelledby="week-title">
      <p className="eyebrow eyebrow-plain">
        Du {shortDate.format(ymdToDate(days[0]?.ymd ?? today))} au {shortDate.format(ymdToDate(days.at(-1)?.ymd ?? today))}
      </p>
      <h1 id="week-title">Ma semaine</h1>
      {duties.state !== "ok" && <p className="muted">Aucun service chargé. Importe tes services dans l'onglet Aujourd'hui.</p>}
      {network.state === "loading" && duties.state === "ok" && <p className="muted">Chargement du calendrier TEC…</p>}
      <ul className="week" role="list">
        {days.map((d) => {
          const date = ymdToDate(d.ymd);
          const isToday = d.ymd === today;
          return (
            <li key={d.ymd}>
              <a
                className={`week-day${isToday ? " is-today" : ""}${d.warning ? " has-warning" : ""}${d.service === null ? " is-empty" : ""}`}
                href="#/today"
                aria-current={isToday ? "date" : undefined}
                onClick={() => requestDay(d.ymd)}
              >
                <span className="week-date">
                  <span className="week-weekday">{weekday.format(date)}</span>
                  <span className="week-dm">{shortDate.format(date)}</span>
                </span>
                <span className="week-body">
                  {d.service === null ? (
                    <span className="week-service">Aucun service choisi</span>
                  ) : (
                    <>
                      <span className="week-service">Service {d.service}</span>
                      {d.hours && <span className="week-hours">{d.hours}</span>}
                      {d.breaks.map((b) => (
                        <span key={b} className="week-break">
                          {b}
                        </span>
                      ))}
                      {d.note && <span className="week-note">{d.note}</span>}
                      {d.warning && <span className="week-warning">{d.warning}</span>}
                    </>
                  )}
                </span>
                {isToday && <span className="week-badge">Aujourd'hui</span>}
              </a>
            </li>
          );
        })}
      </ul>
      {network.state === "ok" && (
        <p className="muted week-source">
          Horaires TEC version {network.source.feed_version}, valables du {shortDate.format(ymdToDate(network.source.feed_start))} au{" "}
          {shortDate.format(ymdToDate(network.source.feed_end))}. {network.source.modified}
        </p>
      )}
    </section>
  );
}
