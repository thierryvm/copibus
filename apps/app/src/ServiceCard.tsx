import { Fragment, useEffect, useRef, useState } from "react";
import { ArrowRightLeft, Check, Navigation, Play } from "lucide-react";
import {
  dutyServices,
  isoWeekdayOfYmd,
  readableDays,
  serviceVersionsOn,
  versionDayMask,
  type DayCodeResult,
  type DutyVersion,
  type IsoWeekday,
} from "@copibus/core";
import { DAY_STATUS_LABELS, type DayStatus } from "./dayStatus.ts";
import { readPlanDay } from "./planning.ts";
import { DAY_CODE_LABELS, NO_SERVICE, clock, readDayChoice, restoreDayChoice, saveDayService, saveDayVersion, savedOrPlannedService, savedVersionId, useDayChoices, ymdToDate } from "./data.ts";

const dayMonth = new Intl.DateTimeFormat("fr-BE", { weekday: "long", day: "numeric", month: "long" });

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Whole days from `from` to `to` (YYYYMMDD), in local time. */
export function daysBetween(from: string, to: string): number {
  return Math.round((ymdToDate(to).getTime() - ymdToDate(from).getTime()) / 86_400_000);
}

/** "Aujourd'hui", "Demain", "Hier", "Dans 3 jours", "Il y a 2 jours". */
export function relativeDay(ymd: string, todayYmd: string): string {
  const n = daysBetween(todayYmd, ymd);
  if (n === 0) return "Aujourd'hui";
  if (n === 1) return "Demain";
  if (n === -1) return "Hier";
  return n > 0 ? `Dans ${n} jours` : `Il y a ${-n} jours`;
}

function toYmd(d: Date): string {
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
}

/** The day `days` after (or before) a YYYYMMDD day, in local time. */
export function shiftYmd(ymd: string, days: number): string {
  const d = ymdToDate(ymd);
  d.setDate(d.getDate() + days);
  return toYmd(d);
}

/** Date with arrows: one tap per day, a tap on the date opens the phone's calendar. */
export function DayNav({ ymd, todayYmd, onChange }: { ymd: string; todayYmd: string; onChange: (ymd: string) => void }) {
  const rel = relativeDay(ymd, todayYmd);
  return (
    <div className="day-nav-wrap">
      <div className="day-nav" role="group" aria-label="Changer de jour">
        <button type="button" className="day-nav-arrow" aria-label="Jour précédent" onClick={() => onChange(shiftYmd(ymd, -1))}>
          <Chevron dir="left" />
        </button>
        <label className="day-nav-date">
          <span className="day-nav-long">{capitalize(dayMonth.format(ymdToDate(ymd)))}</span>
          <span className={`day-nav-rel${ymd === todayYmd ? " is-today" : ""}`}>{rel}</span>
          <input
            type="date"
            className="day-nav-input"
            aria-label="Choisir une date"
            value={`${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`}
            onChange={(e) => {
              if (e.target.value) onChange(e.target.value.replaceAll("-", ""));
            }}
          />
        </label>
        <button type="button" className="day-nav-arrow" aria-label="Jour suivant" onClick={() => onChange(shiftYmd(ymd, 1))}>
          <Chevron dir="right" />
        </button>
      </div>
      {ymd !== todayYmd && (
        <button type="button" className="link-btn" onClick={() => onChange(todayYmd)}>
          Revenir à aujourd'hui
        </button>
      )}
    </div>
  );
}

function Chevron({ dir }: { dir: "left" | "right" }) {
  return (
    <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <path d={dir === "left" ? "M15 5l-7 7 7 7" : "M9 5l7 7-7 7"} />
    </svg>
  );
}

const LETTERS = ["L", "M", "M", "J", "V", "S", "D"] as const;

/** The day mask drawn as on the sheet: the version's days filled, the date's weekday outlined. */
export function MaskCells({ days, weekday }: { days: readonly IsoWeekday[]; weekday?: IsoWeekday | undefined }) {
  return (
    <span className="mask-cells" aria-hidden="true">
      {LETTERS.map((l, i) => {
        const d = (i + 1) as IsoWeekday;
        return (
          <span key={i} className={`mask-cell${days.includes(d) ? " is-on" : ""}${d === weekday ? " is-day" : ""}`}>
            {l}
          </span>
        );
      })}
    </span>
  );
}

/**
 * The sheet's day mask (12*45, **3**…) next to the drawn days, so the stars
 * read as the sheet's code and not as stray formatting.
 */
export function DutyMask({ version, weekday }: { version: DutyVersion; weekday?: IsoWeekday | undefined }) {
  const mask = versionDayMask(version);
  return (
    <span className="duty-mask" aria-label={`Jours : ${readableDays(version.days)}, masque de la feuille ${mask}`}>
      <MaskCells days={version.days} weekday={weekday} />
      <span className="mask-text" aria-hidden="true">{mask}</span>
    </span>
  );
}

/** "Jour scolaire", "Dimanche"…: the version's kind of day, without its days (the mask shows them). */
export function versionKind(version: DutyVersion): string {
  return capitalize(DAY_CODE_LABELS[version.dayCode]);
}

/** "Dimanche · dimanche" reads badly: the day code alone when it already names the days. */
export function versionLabel(version: DutyVersion): string {
  const code = DAY_CODE_LABELS[version.dayCode];
  // Non-breaking spaces: "lu ma je ve" never splits over two lines.
  const days = readableDays(version.days).replaceAll(" ", "\u00a0");
  return capitalize(code.includes(days) ? code : `${code} · ${days}`);
}

/** "08:24 → 20:20" from the first entry to the end of the day; null when the sheet has neither. */
export function versionHours(version: DutyVersion): string | null {
  const start = version.entries[0];
  const end = version.entries.find((e) => e.kind === "end") ?? version.entries.at(-1);
  return start && end ? `${clock(start.start)} → ${clock(end.start)}` : null;
}

/** Breaks of the day, as "coupure 15:33 → 17:47". */
export function versionBreaks(version: DutyVersion): string[] {
  return version.entries.flatMap((e, i) => {
    if (e.kind !== "break") return [];
    const next = version.entries[i + 1];
    return [`coupure ${clock(e.start)}${next ? ` → ${clock(next.start)}` : ""}`];
  });
}

/** What the driver needs before leaving: when the duty starts, when the first course leaves, and the way to go. */
export interface DayStart {
  readonly times: readonly { readonly time: string; readonly label: string; readonly where: string }[];
  readonly go: () => void;
}

/**
 * The day in one card: service, version, hours, day mask and what Copibus
 * checked. A tap opens the sheet to change the service or the version.
 */
export function ServiceCard({
  ymd,
  service,
  version,
  status,
  onOpen,
  offCode = null,
  plannedHours = null,
  start = null,
}: {
  ymd: string;
  service: string | null;
  version: DutyVersion | null;
  status: DayStatus;
  onOpen: () => void;
  /** A day without service in the driver's planning (RH, D…). */
  offCode?: string | null;
  /** Hours from the driver's planning, shown while no version gives them. */
  plannedHours?: string | null;
  /** The day can be driven: its two first times and the button to go. */
  start?: DayStart | null;
}) {
  const weekday = isoWeekdayOfYmd(ymd);
  const hours = version ? versionHours(version) : plannedHours;
  const breaks = version ? versionBreaks(version) : [];
  const title = offCode !== null ? "Pas de service" : service === null ? "Pas encore de service" : `Service ${service}`;
  const sub =
    offCode !== null
      ? `Mon planning : ${offCode}`
      : service === null
      ? "Touche pour choisir le service de ce jour"
      : version
        ? versionLabel(version)
        : status === "missing"
          ? `Pas de version connue pour un ${dayMonth.format(ymdToDate(ymd)).split(" ")[0]}`
          : "Version à vérifier";
  if (start && version) {
    const end = version.entries.find((e) => e.kind === "end") ?? version.entries.at(-1);
    return (
      <div className={`svc-card svc-${status}`} role="group" aria-label={title}>
        <span className="svc-top">
          <span className="svc-title">{title}</span>
          <span className={`pill pill-${status}`}>{DAY_STATUS_LABELS[status]}</span>
        </span>
        <span className="svc-times">
          {start.times.map((t) => (
            <Fragment key={t.label}>
              <strong className="svc-time">{t.time}</strong>
              <span>
                <strong>{t.label}</strong>, {t.where}
              </span>
            </Fragment>
          ))}
        </span>
        <button type="button" className="btn btn-big btn-go" onClick={start.go}>
          C'est parti
        </button>
        <span className="svc-foot svc-foot-day">
          <span className="svc-rest">
            {breaks.map((b) => (
              <span key={b}>{capitalize(b)}</span>
            ))}
            {end && <span>Fin de service {clock(end.start)}</span>}
            <span aria-label={`${versionLabel(version)}, masque de la feuille ${versionDayMask(version)}`}>
              {versionKind(version)} · {versionDayMask(version)}
            </span>
          </span>
          <button type="button" className="svc-change" onClick={onOpen} aria-label="Changer de service ou de version">
            Changer
          </button>
        </span>
      </div>
    );
  }
  return (
    <button
      type="button"
      className={`svc-card svc-${status}`}
      onClick={onOpen}
      aria-label={`${title}. ${sub}. ${DAY_STATUS_LABELS[status]}. Toucher pour changer.`}
    >
      <span className="svc-top">
        <span className="svc-title">{title}</span>
        {service !== null && <span className={`pill pill-${status}`}>{DAY_STATUS_LABELS[status]}</span>}
      </span>
      <span className="svc-sub">{sub}</span>
      {(hours || breaks.length > 0) && (
        <span className="svc-hours">
          {hours && <strong>{hours}</strong>}
          {breaks.map((b) => (
            <Fragment key={b}>{" "}<span className="svc-break">· {b}</span></Fragment>
          ))}
        </span>
      )}
      <span className="svc-foot">
        <MaskCells days={version?.days ?? []} weekday={weekday} />
        {version && <span className="mask-text">{versionDayMask(version)}</span>}
        <span className="svc-change">{service === null ? "Choisir" : "Changer"}</span>
      </span>
    </button>
  );
}

/** A TEC special day's regular sheet, when every course is identical (null otherwise). */
export type SpecialDaySheet = (service: string) => DutyVersion | null;

/** The versions of a service on a day; on a TEC special day, the regular sheet kept when its courses are identical. */
function versionsOnDay(versions: readonly DutyVersion[], service: string, ymd: string, day: DayCodeResult, special?: SpecialDaySheet): readonly DutyVersion[] {
  const onDay = serviceVersionsOn(versions, service, ymd, day);
  if (onDay.length > 0 || day.status !== "known" || !day.special || !special) return onDay;
  const same = special(service);
  return same ? [same] : [];
}

/** What the sheet says once a service is picked for the date, or a version forced. */
export function pickResult(
  versions: readonly DutyVersion[],
  service: string,
  ymd: string,
  day: DayCodeResult | null,
  forced: DutyVersion | null,
  special?: SpecialDaySheet,
) {
  if (forced) {
    return {
      ok: true,
      title: `Version forcée : ${versionLabel(forced).toLowerCase()}`,
      text: `Masque ${versionDayMask(forced)}. Choisie à la main d'après ta feuille ; « Auto » rend le choix à Copibus.`,
    };
  }
  const weekdayName = dayMonth.format(ymdToDate(ymd)).split(" ")[0] ?? "";
  // Without the TEC day type, only a version read for this exact date is sure.
  const dayKnown = day !== null && day.status === "known";
  const onDay = dayKnown ? versionsOnDay(versions, service, ymd, day, special) : versions.filter((v) => v.service === service && v.date === ymd);
  const only = onDay[0];
  if (onDay.length === 1 && only) {
    return { ok: true, title: `Version trouvée : ${versionLabel(only).toLowerCase()}`, text: `Masque ${versionDayMask(only)}. Copibus la reprendra tout seul pour ce type de jour.` };
  }
  if (onDay.length > 1) {
    return { ok: false, title: "Plusieurs versions possibles", text: "Copibus ne choisit pas à ta place : force la bonne version ci-dessous, d'après ta feuille." };
  }
  if (!dayKnown) {
    return { ok: false, title: "Type de jour inconnu", text: "Les horaires TEC ne disent pas (encore) quel type de jour c'est. Fie-toi à ta feuille de service." };
  }
  const dayKind = DAY_CODE_LABELS[day.code] ?? weekdayName;
  const known = versions.filter((v) => v.service === service).map((v) => versionDayMask(v));
  return {
    ok: false,
    title: "Version pas encore connue",
    text:
      known.length > 0
        ? `Copibus connaît le ${service} en ${known.join(", ")}, mais pas pour un jour comme celui-ci (${dayKind}). Un même numéro change beaucoup selon le jour : il ne devine jamais. Photographie la feuille au dépôt.`
        : `Copibus ne connaît pas encore le ${service}. Photographie la feuille au dépôt.`,
  };
}

/**
 * The line under a service number in the sheet: does Copibus have its sheet
 * for this very day? "08:24 → 20:20" (shown with a check icon), "pas pour ce jour", "plusieurs".
 */
function OptionHint({ hint }: { hint: { text: string; known: boolean } }) {
  return (
    <span className="sheet-opt-sub">
      {hint.known && <Check className="ico ico-ok" aria-hidden="true" />} {hint.text}
    </span>
  );
}

/** One service number to touch, in the sheet of a day and in the welcome. */
export function ServiceOption({
  service,
  hint,
  mask = null,
  pressed,
  onPick,
}: {
  service: string;
  hint: { text: string; known: boolean };
  mask?: string | null;
  pressed?: boolean;
  onPick: () => void;
}) {
  return (
    <button type="button" className="sheet-opt" aria-pressed={pressed} onClick={onPick}>
      <span>{service}</span>
      <OptionHint hint={hint} />
      {mask && <span className="sheet-opt-mask">{mask}</span>}
    </button>
  );
}

export function optionHint(
  versions: readonly DutyVersion[],
  service: string,
  ymd: string,
  day: DayCodeResult | null,
  planned: string | null,
  special?: SpecialDaySheet,
): { text: string; known: boolean } {
  const mine = planned === service ? "ton planning · " : "";
  if (day === null || day.status !== "known") return { text: `${mine}jour inconnu`, known: false };
  const onDay = versionsOnDay(versions, service, ymd, day, special);
  const only = onDay[0];
  if (onDay.length === 1 && only) return { text: `${mine}${versionHours(only) ?? "connu"}`, known: true };
  if (onDay.length > 1) return { text: `${mine}plusieurs versions`, known: false };
  return { text: versions.some((v) => v.service === service) ? `${mine}pas pour ce jour` : `${mine}inconnu`, known: false };
}

/** The mask of the one version that runs this day ("12*45"), as on the paper sheet. */
export function optionMask(versions: readonly DutyVersion[], service: string, ymd: string, day: DayCodeResult | null, special?: SpecialDaySheet): string | null {
  if (day === null || day.status !== "known") return null;
  const onDay = versionsOnDay(versions, service, ymd, day, special);
  const only = onDay[0];
  return onDay.length === 1 && only ? `${only.id.split("-").slice(1).join("-")} · ${versionDayMask(only)}` : null;
}

/** Bottom sheet "Quel service ce jour-là ?": service, then Copibus's version or a missing-version alert. */
export function ServiceSheet({
  ymd,
  versions,
  day,
  onClose,
  onStorageError,
  onOpenDay,
  special,
}: {
  ymd: string;
  versions: readonly DutyVersion[];
  day: DayCodeResult | null;
  /** On a TEC special day: the regular sheet of a service, when all its courses run identically. */
  special?: SpecialDaySheet | undefined;
  onClose: () => void;
  onStorageError: (failed: boolean) => void;
  /** Shown from the week: opens that day's detail. */
  onOpenDay?: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  // Choices are read from storage on each render: re-render when one changes.
  useDayChoices();
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  // The day as it was when the sheet opened: « Annuler » puts it back.
  const [before] = useState(() => readDayChoice(ymd));
  const now = readDayChoice(ymd);
  const removed = now.service === NO_SERVICE && before.service !== NO_SERVICE;
  const planned = readPlanDay(ymd);
  const catalogue = dutyServices(versions);
  // A service of the driver's planning is offered even before Copibus knows a version of it.
  const services = planned && "service" in planned && !catalogue.includes(planned.service) ? [...catalogue, planned.service] : catalogue;
  const chosen = savedOrPlannedService(versions, services, ymd);
  const own = chosen === null ? [] : versions.filter((v) => v.service === chosen);
  // A saved id the current services no longer have counts as "Auto", as for the day screen.
  const forced = own.find((v) => v.id === savedVersionId(ymd)) ?? null;
  const forcedId = forced?.id ?? null;
  const result = chosen === null ? null : pickResult(versions, chosen, ymd, day, forced, special);
  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-labelledby="sheet-title"
      onClose={onClose}
      onClick={(e) => {
        // A tap on the dimmed backdrop closes the sheet.
        if (e.target === e.currentTarget) ref.current?.close();
      }}
    >
      <div className="sheet-body">
        <div className="sheet-head">
          <div>
            <p className="eyebrow eyebrow-plain">{capitalize(dayMonth.format(ymdToDate(ymd)))}</p>
            {/* Focus lands on the title, not on « Fermer » (iOS drew it as selected). */}
            <h2 id="sheet-title" tabIndex={-1} autoFocus>Quel service ce jour&#8209;là&nbsp;?</h2>
          </div>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              if (now.service !== before.service || now.version !== before.version) onStorageError(!restoreDayChoice(ymd, before));
              ref.current?.close();
            }}
          >
            Annuler
          </button>
        </div>
        <div className="sheet-grid" role="group" aria-label="Services">
          {services.map((s) => (
            <ServiceOption
              key={s}
              service={s}
              pressed={chosen === s}
              hint={optionHint(versions, s, ymd, day, planned && "service" in planned ? planned.service : null, special)}
              mask={optionMask(versions, s, ymd, day, special)}
              onPick={() => onStorageError(!saveDayService(ymd, s))}
            />
          ))}
          <button type="button" className="sheet-opt sheet-opt-off" aria-pressed={now.service === NO_SERVICE} onClick={() => onStorageError(!saveDayService(ymd, null))}>
            Aucun
          </button>
        </div>
        {removed && (
          <div className="sheet-result is-warn" role="status">
            <p>
              <strong>Aucun service ce jour-là</strong>
            </p>
            <p>Touché par erreur ? « Annuler » remet le jour comme avant.</p>
          </div>
        )}
        {result && (
          <div className={`sheet-result${result.ok ? " is-ok" : " is-warn"}`} role="status">
            <p>
              <strong>{result.title}</strong>
            </p>
            <p>{result.text}</p>
          </div>
        )}
        {own.length > 0 && (
          <details className="more more-gpx" open={forcedId !== null || (result !== null && !result.ok && own.length > 1)}>
            <summary>Forcer une version (d'après ta feuille)</summary>
            <div className="version-picker" role="group" aria-label={`Version du service ${chosen}`}>
              <button type="button" className="line-chip version-chip" aria-pressed={forcedId === null} onClick={() => onStorageError(!saveDayVersion(ymd, null))}>
                <span>Auto</span>
                <span className="chip-days">selon le jour</span>
              </button>
              {own.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  className="line-chip version-chip"
                  aria-pressed={forcedId === v.id}
                  onClick={() => onStorageError(!saveDayVersion(ymd, v.id))}
                >
                  <span>{versionLabel(v)}</span>
                  <span className="chip-days">
                    {versionDayMask(v)}
                    {versionHours(v) ? ` · ${versionHours(v)}` : ""}
                  </span>
                </button>
              ))}
            </div>
          </details>
        )}
        <button type="button" className={`btn btn-big${result === null || result.ok ? "" : " btn-ghost"}`} onClick={() => ref.current?.close()}>
          {result === null || result.ok ? "Valider" : "Plus tard"}
        </button>
        {onOpenDay && chosen !== null && (
          <button type="button" className="btn btn-ghost" onClick={onOpenDay}>
            Voir le détail de ce jour
          </button>
        )}
        <a className="sheet-lines" href="#/discover" onClick={() => ref.current?.close()}>
          Découvrir n'importe quel service, sans changer ce jour
        </a>
        <a className="sheet-lines" href="#/lines" onClick={() => ref.current?.close()}>
          Ou lancer une ligne seule, n'importe quel jour
        </a>
      </div>
    </dialog>
  );
}

/** The way into "Découvrir un service", big enough to be found: any service, any day, in simulation. */
/** The way out when the depot hands the driver another service or a course to cover. */
export function FreeCourseLink() {
  return (
    <a className="discover-link free-link" href="#/course">
      <span className="discover-link-play" aria-hidden="true">
        <ArrowRightLeft className="ico" aria-hidden="true" />
      </span>
      <span className="discover-link-text">
        <strong>On t'a changé de service ?</strong>
        <span className="muted small">Rouler une autre course : une ligne, une heure, et Ève te guide</span>
      </span>
    </a>
  );
}

/** The free GPS: any address, a road a bus can take, Ève's turn-by-turn. */
export function GoToLink() {
  return (
    <a className="discover-link free-link" href="#/gps">
      <span className="discover-link-play" aria-hidden="true">
        <Navigation className="ico" aria-hidden="true" />
      </span>
      <span className="discover-link-text">
        <strong>Aller à une adresse</strong>
        <span className="muted small">GPS pour bus : tape une rue ou un lieu, Ève te guide</span>
      </span>
    </a>
  );
}

export function DiscoverLink() {
  return (
    <a className="discover-link" href="#/discover">
      <span className="discover-link-play" aria-hidden="true">
        <Play className="ico" />
      </span>
      <span className="discover-link-text">
        <strong>Visionner un parcours</strong>
        <span className="muted small">N'importe quel service, n'importe quel jour, en simulation</span>
      </span>
    </a>
  );
}
