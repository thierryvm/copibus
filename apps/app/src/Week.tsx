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
import { Camera, PenLine } from "lucide-react";
import { parseWeekScreens, type WeekScreenDay } from "@copibus/core";
import { OcrEngineError, readPictures, type OcrProgress } from "./ocr.ts";
import { failureMessage } from "./ocrMessages.ts";
import { PlanEditor, planRows } from "./PlanEditor.tsx";
import { DiscoverLink, ServiceSheet, shiftYmd, versionBreaks, versionHours } from "./ServiceCard.tsx";
import { DAY_STATUS_LABELS, cachedCourseMatches, dayStatus, type DayStatus } from "./dayStatus.ts";
import { NIGHT_END_HOUR, useToday } from "./useToday.ts";
import { importPlanningDays, importPlanningText, planHours, planningSavedText, readPlanDay, takeImportedCount, takeImportedLast, type PlanningImport } from "./planning.ts";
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

type ShotStep =
  | { name: "idle" }
  | { name: "reading"; progress: OcrProgress | null }
  | { name: "review"; days: WeekScreenDay[] }
  | { name: "manual" }
  | { name: "failed"; engine?: OcrEngineError["reason"]; picture?: number; total?: number }
  | { name: "done"; result: PlanningImport };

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
      // The engine's own failures say what happened; "no day recognised" is only for a picture read to the end.
      setStep(
        error instanceof OcrEngineError
          ? { name: "failed", engine: error.reason, total: files.length, ...(error.picture === undefined ? {} : { picture: error.picture }) }
          : { name: "failed" },
      );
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
        <span className="plan-update-open-title"><Camera className="ico" aria-hidden="true" /> Mettre à jour mon planning</span>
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
            <Camera className="ico" aria-hidden="true" /> Choisir la capture de Mon planning
            <input type="file" accept="image/*" multiple onChange={(e) => void pick(e)} />
          </label>
          <p className="muted small">La capture est lue sur ce téléphone : rien n'est envoyé. Tu pourras corriger chaque jour avant d'enregistrer.</p>
          <button type="button" className="btn btn-ghost" onClick={() => setStep({ name: "manual" })}>
            <PenLine className="ico" aria-hidden="true" /> Ou saisir ma semaine à la main
          </button>
        </>
      )}
      {step.name === "reading" && (
        <p role="status">
          {step.progress?.phase === "reading" ? `Lecture de la capture ${Math.min(step.progress.done + 1, step.progress.total)} sur ${step.progress.total}…` : "Préparation de la lecture (la première fois, ça prend un peu)…"}
        </p>
      )}
      {step.name === "failed" && (
        <p role="status" className="alert-text">
          {failureMessage(step, "week")}
        </p>
      )}
      {step.name === "review" && (
        <PlanEditor
          initial={planRows(step.days, today)}
          intro="Vérifie et corrige si besoin avant d'enregistrer :"
          onSave={save}
          onCancel={() => setStep({ name: "idle" })}
        />
      )}
      {step.name === "manual" && (
        <PlanEditor
          initial={planRows([], today)}
          intro="Pour chaque jour, choisis Service (numéro et heures de Mon planning) ou Repos / congé. Copibus choisit tout seul la bonne feuille."
          onSave={save}
          onCancel={() => setStep({ name: "idle" })}
        />
      )}
      {step.name === "done" && (
        <p role="status" className={step.result.saved > 0 ? "" : "alert-text"}>
          {planningSavedText(step.result)}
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
            {linkResult === "clipboard" ? "Le téléphone n'a pas donné le presse-papiers : colle le lien dans la case." : planningSavedText(linkResult)}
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
