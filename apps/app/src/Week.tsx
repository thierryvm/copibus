import {
  dayCodeOn,
  dutyServices,
  feedCovers,
  planDutyDay,
  previousServiceDate,
  versionDayMask,
  toServiceDate,
  type DutyVersion,
} from "@copibus/core";
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { parseWeekScreens, type WeekScreenDay } from "@copibus/core";
import { readPictures, type OcrProgress } from "./ocr.ts";
import { DiscoverLink, ServiceSheet, shiftYmd, versionBreaks, versionHours } from "./ServiceCard.tsx";
import { DAY_STATUS_LABELS, cachedCourseMatches, dayStatus, type DayStatus } from "./dayStatus.ts";
import { NIGHT_END_HOUR, useToday } from "./useToday.ts";
import { importPlanningDays, importPlanningText, planHours, readPlanDay, takeImportedCount, takeImportedLast, type PlanningImport } from "./planning.ts";
import {
  DAY_CODE_LABELS,
  REGION,
  requestDay,
  specialDaySheet,
  savedOrPlannedService,
  savedVersionId,
  useDayChoices,
  useDuties,
  useNetwork,
  weekDays,
  weeksBetween,
  ymdToDate,
  type Duties,
  type Network,
} from "./data.ts";

const weekdayShort = new Intl.DateTimeFormat("fr-BE", { weekday: "short" });
const weekdayLong = new Intl.DateTimeFormat("fr-BE", { weekday: "long", day: "numeric", month: "long" });
const shortDate = new Intl.DateTimeFormat("fr-BE", { day: "numeric", month: "long" });

type DayInfo = {
  ymd: string;
  service: string | null;
  version: DutyVersion | null;
  status: DayStatus;
  hours: string | null;
  breaks: string[];
  /** Code of a day without service in the driver's planning (RH, D, MALRH…). */
  offCode: string | null;
  /** The TEC day type ("jour scolaire", "congé scolaire", "dimanche"…), null until the calendar is loaded. */
  dayLabel: string | null;
};

function dayLabelOf(ymd: string, network: Network): string | null {
  if (network.state !== "ok") return null;
  if (ymd < network.source.feed_start) return "jour passé, ses horaires ne sont plus dans Copibus";
  if (!feedCovers(network.source, ymd)) return "horaires pas encore publiés par le TEC";
  const day = dayCodeOn(network.services, ymd, REGION);
  if (day.status !== "known") return "type de jour inconnu";
  return day.special ? `${DAY_CODE_LABELS[day.code]}, horaire spécial` : DAY_CODE_LABELS[day.code];
}

/** One day of the week: the same rules as the day screen, so both always agree. */
function describeDay(ymd: string, duties: Duties, network: Network): DayInfo {
  const planned = readPlanDay(ymd);
  const empty = { ymd, version: null, hours: planHours(planned), breaks: [], dayLabel: dayLabelOf(ymd, network), offCode: null };
  const service = duties.state === "ok"
    ? savedOrPlannedService(duties.versions, dutyServices(duties.versions), ymd)
    : planned && "service" in planned ? planned.service : null;
  if (service === null && planned && "off" in planned) return { ...empty, hours: null, service: null, status: "off", offCode: planned.off };
  // Planning hours belong to the planned service only (also cleared when the driver picked "Aucun").
  if (!(planned && "service" in planned && planned.service === service)) empty.hours = null;
  if (duties.state !== "ok") return { ...empty, service, status: service === null ? "none" : "check" };
  if (service === null || network.state !== "ok") return { ...empty, service, status: dayStatus(service, network.state, null, null) };
  const forced = savedVersionId(ymd);
  const picked = duties.versions.find((v) => v.service === service && v.id === forced) ?? null;
  const plan = planDutyDay(duties.versions, service, ymd, network.services, REGION, feedCovers(network.source, ymd), picked?.id ?? null, network.packages);
  const matches = plan.status === "ready" ? cachedCourseMatches(plan.version, network.packages, plan.timetableYmd) : null;
  const version = plan.status === "ready" || plan.status === "no-timetable" ? plan.version : null;
  return {
    ymd,
    service,
    version,
    status: dayStatus(service, network.state, plan, matches),
    hours: version ? versionHours(version) : empty.hours,
    breaks: version ? versionBreaks(version) : [],
    dayLabel: empty.dayLabel,
    offCode: null,
  };
}

const NOTES: Record<DayStatus, string> = {
  verified: "Prêt",
  gap: "Écart avec les horaires TEC : vérifie ta feuille",
  missing: "Version manquante : scanne la feuille",
  none: "Touche pour choisir le service",
  off: "Pas de service ce jour-là",
  check: "À vérifier sur ta feuille",
  loading: "Chargement du calendrier TEC…",
};

/**
 * Pasting the planning link: on an iPhone, a link opened from a chat lands in
 * Safari, whose storage the home-screen app does not share.
 */
const savedText = (r: PlanningImport) =>
  r.saved > 0
    ? `Planning enregistré : ${r.saved} jour${r.saved > 1 ? "s" : ""} sur ce téléphone. La semaine affichée est celle du dernier jour reçu ; les flèches en haut changent de semaine.`
    : r.found > 0
      ? "Le téléphone refuse d'enregistrer (navigation privée ou mémoire pleine ?). Rien n'a été gardé."
      : "Je n'ai trouvé aucun jour, ou ils sont trop loin dans le passé.";

const shortDay = new Intl.DateTimeFormat("fr-BE", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const dayText = (ymd: string) => shortDay.format(new Date(Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(4, 6)) - 1, Number(ymd.slice(6, 8)))));

type ShotStep = { name: "idle" } | { name: "reading"; progress: OcrProgress | null } | { name: "review"; days: WeekScreenDay[] } | { name: "failed" } | { name: "done"; result: PlanningImport };

/**
 * The main way to give Copibus the week: a screenshot of the Keolis "Mon
 * planning" list, read on the phone (nothing leaves it), checked by the
 * driver, then saved with its history. A link stays possible below.
 */
function PlanningUpdate({ today, onSaved, startOpen }: { readonly today: string; readonly onSaved: (last: string) => void; readonly startOpen: boolean }) {
  const [step, setStep] = useState<ShotStep>({ name: "idle" });
  // The how-to is for an empty week; once the planning is in, it waits behind one button.
  const [open, setOpen] = useState(startOpen);
  const [text, setText] = useState("");
  const [linkResult, setLinkResult] = useState<PlanningImport | "clipboard" | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => () => abortRef.current?.abort(), []);

  async function pick(event: ChangeEvent<HTMLInputElement>) {
    const files = [...(event.target.files ?? [])].filter((f) => f.type.startsWith("image/") && f.size <= 15 * 1024 * 1024).slice(0, 4);
    event.target.value = "";
    if (files.length === 0) return;
    files.sort((a, b) => a.lastModified - b.lastModified);
    abortRef.current?.abort();
    const abort = new AbortController();
    abortRef.current = abort;
    setStep({ name: "reading", progress: null });
    try {
      const texts = await readPictures(files, (progress) => setStep({ name: "reading", progress }), abort.signal);
      if (abort.signal.aborted) return;
      // Only the days are kept, never the picture's text.
      const days = parseWeekScreens(texts, today);
      setStep(days.length > 0 ? { name: "review", days } : { name: "failed" });
    } catch (error) {
      if (abort.signal.aborted) return;
      console.error(error);
      setStep({ name: "failed" });
    }
  }

  function save(days: WeekScreenDay[]) {
    const result = importPlanningDays(days, today);
    setStep({ name: "done", result });
    if (result.last) onSaved(result.last);
  }

  const saveLink = (value: string) => {
    const got = importPlanningText(value, today);
    setLinkResult(got);
    if (got.last) onSaved(got.last);
  };
  const fromClipboard = async () => {
    try {
      const value = await navigator.clipboard.readText();
      setText(value);
      saveLink(value);
    } catch {
      setLinkResult("clipboard");
    }
  };

  if (!open) {
    return (
      <button type="button" className="card plan-update-open" onClick={() => setOpen(true)}>
        <span className="plan-update-open-title">📷 Mettre à jour mon planning</span>
        <span className="muted small">Une capture de « Mon planning » suffit</span>
      </button>
    );
  }

  return (
    <section className="card plan-update" aria-label="Mettre à jour mon planning">
      <h2 className="plan-update-title">Mettre à jour mon planning</h2>
      {(step.name === "idle" || step.name === "failed" || step.name === "done") && (
        <>
          <ol className="plan-steps small">
            <li>Dans l'appli Keolis, ouvre « Mon planning » (la liste des jours).</li>
            <li>Fais une capture d'écran (si la semaine ne tient pas, fais-en deux en faisant défiler).</li>
            <li>Appuie ci-dessous et choisis la ou les captures.</li>
          </ol>
          <label className="btn btn-big btn-file plan-pick">
            📷 Choisir la capture de Mon planning
            <input type="file" accept="image/*" multiple onChange={(e) => void pick(e)} />
          </label>
          <p className="muted small">La capture est lue sur ce téléphone : rien n'est envoyé.</p>
        </>
      )}
      {step.name === "reading" && (
        <p role="status">
          {step.progress?.phase === "reading" ? `Lecture de la capture ${Math.min(step.progress.done + 1, step.progress.total)} sur ${step.progress.total}…` : "Préparation de la lecture (la première fois, ça prend un peu)…"}
        </p>
      )}
      {step.name === "failed" && (
        <p role="status" className="alert-text">
          Je n'ai reconnu aucun jour. Vérifie que la capture montre bien la liste « Mon planning » (jours, numéros de service et heures), puis réessaie.
        </p>
      )}
      {step.name === "review" && (
        <>
          <p>Vérifie avant d'enregistrer :</p>
          <ul className="plan-review" role="list">
            {step.days.map((d) => (
              <li key={d.ymd}>
                <span className="plan-review-day">{dayText(d.ymd)}</span>{" "}
                {"off" in d ? (
                  <strong>{d.off}</strong>
                ) : (
                  <>
                    <strong>{d.service}</strong> {d.start && d.end ? `${d.start} – ${d.end}` : <span className="alert-text">heures illisibles</span>}
                  </>
                )}
              </li>
            ))}
          </ul>
          <div className="plan-actions">
            <button type="button" className="btn" onClick={() => save(step.days)}>
              C'est bon, enregistrer
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setStep({ name: "idle" })}>
              Recommencer
            </button>
          </div>
        </>
      )}
      {step.name === "done" && (
        <p role="status" className={step.result.saved > 0 ? "" : "alert-text"}>
          {savedText(step.result)}
        </p>
      )}
      <details className="paste-plan">
        <summary className="small">On m'a envoyé un lien de planning</summary>
        <button type="button" className="btn" onClick={() => void fromClipboard()}>
          Coller le lien copié
        </button>
        <label className="small">
          Ou colle-le à la main :
          <textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="…#/week?planning=…" />
        </label>
        <button type="button" className="btn" disabled={text.trim() === ""} onClick={() => saveLink(text)}>
          Enregistrer
        </button>
        {linkResult !== null && (
          <p role="status" className={linkResult !== "clipboard" && linkResult.saved > 0 ? "" : "alert-text"}>
            {linkResult === "clipboard" ? "Le téléphone n'a pas donné le presse-papiers : colle le lien dans la case." : savedText(linkResult)}
          </p>
        )}
      </details>
    </section>
  );
}

export function Week() {
  const now = useToday();
  const { duties } = useDuties();
  const network = useNetwork();
  const today = useMemo(() => {
    const ymd = toServiceDate(now);
    return now.getHours() < NIGHT_END_HOUR ? previousServiceDate(ymd) : ymd;
  }, [now]);
  // Opened from a planning link: show the week of its latest day, not only the current one.
  const [offset, setOffset] = useState(() => {
    const last = takeImportedLast();
    return last ? weeksBetween(today, last) : 0;
  });
  const [sheetYmd, setSheetYmd] = useState<string | null>(null);
  const [storageError, setStorageError] = useState(false);
  const [imported] = useState(takeImportedCount);
  // Choices live in storage; this number changes whenever one does.
  useDayChoices();
  const days = weekDays(shiftYmd(today, offset * 7)).map((ymd) => describeDay(ymd, duties, network));
  const first = days[0]?.ymd ?? today;
  const last = days.at(-1)?.ymd ?? today;
  const planned = days.some((d) => d.service !== null || d.offCode !== null);

  return (
    <section aria-labelledby="week-title">
      <div className="week-head">
        <button type="button" className="day-nav-arrow" aria-label="Semaine précédente" onClick={() => setOffset((n) => n - 1)}>
          <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
            <path d="M15 5l-7 7 7 7" />
          </svg>
        </button>
        <div className="week-title">
          <h1 id="week-title">Ma semaine</h1>
          <p className="muted">
            {shortDate.format(ymdToDate(first))} → {shortDate.format(ymdToDate(last))}
          </p>
        </div>
        <button type="button" className="day-nav-arrow" aria-label="Semaine suivante" onClick={() => setOffset((n) => n + 1)}>
          <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
            <path d="M9 5l7 7-7 7" />
          </svg>
        </button>
      </div>
      {offset !== 0 && (
        <button type="button" className="link-btn week-back" onClick={() => setOffset(0)}>
          Revenir à cette semaine
        </button>
      )}
      {imported !== null && (
        <div className="card note" role="status">
          <p>
            <strong>Planning reçu</strong> : {imported} jour{imported > 1 ? "s" : ""} enregistré{imported > 1 ? "s" : ""} sur ce téléphone.
            Copibus choisit les versions tout seul et te dit celles qui manquent.
          </p>
        </div>
      )}
      {storageError && (
        <div className="card alert" role="alert">
          <p>
            <strong>Enregistrement impossible</strong>
          </p>
          <p>Le téléphone refuse de garder tes choix (navigation privée ?).</p>
        </div>
      )}
      {network.state === "error" && (
        <div className="card alert" role="alert">
          <p>
            <strong>Calendrier TEC indisponible</strong>
          </p>
          <p>Copibus ne sait pas quel type de jour c'est (scolaire, congé, dimanche) ni vérifier les versions. Fie-toi à ta feuille papier, et rouvre l'app avec du réseau.</p>
        </div>
      )}
      {duties.state !== "ok" && <p className="muted">Aucun service chargé. Importe tes services dans l'onglet Moi.</p>}
      <ul className="week" role="list">
        {days.map((d) => {
          const isToday = d.ymd === today;
          const date = ymdToDate(d.ymd);
          const label = `${weekdayLong.format(date)}${d.dayLabel ? ` (${d.dayLabel})` : ""}, ${d.offCode !== null ? `pas de service, ${d.offCode}` : d.service === null ? "aucun service" : `service ${d.service}`}, ${DAY_STATUS_LABELS[d.status]}`;
          return (
            <li key={d.ymd}>
              <button
                type="button"
                className={`wk-day wk-${d.status}${isToday ? " is-today" : ""}`}
                aria-current={isToday ? "date" : undefined}
                aria-label={label}
                disabled={duties.state !== "ok"}
                onClick={() => setSheetYmd(d.ymd)}
              >
                <span className="wk-date">
                  <span className="wk-dow">{weekdayShort.format(date).replace(".", "")}</span>
                  <span className="wk-num">{date.getDate()}</span>
                </span>
                <span className="wk-body">
                  <span className="wk-line">
                    {d.offCode !== null ? (
                      <span className="wk-svc wk-offcode">{d.offCode}</span>
                    ) : (
                      <span className={d.service === null ? "wk-svc-empty" : "wk-svc"}>{d.service ?? "Pas dans mon planning"}</span>
                    )}
                    {d.hours && <span className="wk-hours">{d.hours}</span>}
                    {d.version && <span className="mask-text wk-mask">{versionDayMask(d.version)}</span>}
                  </span>
                  {d.breaks.length > 0 && <span className="wk-note">{d.breaks.join(" · ")}</span>}
                  {d.status === "missing" && d.hours && <span className="wk-note">Heures lues dans Mon planning</span>}
                  <span className="wk-note wk-status">{NOTES[d.status]}</span>
                  {d.dayLabel && <span className="wk-note wk-daytype">TEC : {d.dayLabel}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="muted small week-help">
        Touche un jour pour lui donner un service. Copibus choisit seul la bonne version (jour, période scolaire), ou te dit qu'elle manque.
      </p>
      <PlanningUpdate today={toServiceDate(now)} startOpen={!planned} onSaved={(last) => setOffset(weeksBetween(today, last))} />
      <DiscoverLink />
      {network.state === "ok" && (
        <p className="muted week-source">
          Horaires TEC version {network.source.feed_version}, valables du {shortDate.format(ymdToDate(network.source.feed_start))} au{" "}
          {shortDate.format(ymdToDate(network.source.feed_end))}. {network.source.modified}
        </p>
      )}
      {sheetYmd !== null && duties.state === "ok" && (
        <ServiceSheet
          ymd={sheetYmd}
          versions={duties.versions}
          day={network.state === "ok" ? dayCodeOn(network.services, sheetYmd, REGION) : null}
          special={network.state === "ok" ? specialDaySheet(duties.versions, sheetYmd, network) : undefined}
          onClose={() => setSheetYmd(null)}
          onStorageError={setStorageError}
          onOpenDay={() => {
            requestDay(sheetYmd);
            window.location.hash = "#/today";
          }}
        />
      )}
    </section>
  );
}
