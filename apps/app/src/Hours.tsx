import { useState } from "react";
import { formatDuration, isSundayOrHoliday, totalHours, weeksOfMonth, type DayHours, type DutyVersion, type HoursTotal } from "@copibus/core";
import { allDayHours, normalizeDuration, readTypedHours, saveTypedHours } from "./hours.ts";
import { useConfirm } from "./Confirm.tsx";
import { formatYmd, useStorageChanges } from "./data.ts";
import { PLAN_KEY_PREFIX } from "./planning.ts";

const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"] as const;
const DAYS = ["lu", "ma", "me", "je", "ve", "sa", "di"] as const;
/** Average week in Wallonia (SCP 140.01), reckoned over a quarter: a landmark, not a limit for one week. */
const WEEK_TARGET = 38 * 60;

function monthLabel(month: string): string {
  return `${MONTHS[Number(month.slice(4, 6)) - 1] ?? ""} ${month.slice(0, 4)}`;
}

function shiftMonth(month: string, by: number): string {
  const n = Number(month.slice(0, 4)) * 12 + Number(month.slice(4, 6)) - 1 + by;
  return `${Math.floor(n / 12)}${String((n % 12) + 1).padStart(2, "0")}`;
}

function dayName(ymd: string): string {
  const d = new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8)));
  return `${DAYS[(d.getUTCDay() + 6) % 7] ?? ""} ${Number(ymd.slice(6, 8))}`;
}

function hhmm(minutes: number | null): string {
  return minutes === null ? "" : `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

function keys(): string[] {
  try {
    return Object.keys(window.localStorage);
  } catch {
    return [];
  }
}

const SOURCE_LABEL = { planning: "recopié de Mon planning", sheet: "fiche du service" } as const;

function Totals({ t }: { t: HoursTotal }) {
  return (
    <dl className="hours-totals">
      <div>
        <dt>Temps de travail (TTE)</dt>
        <dd>{formatDuration(t.work)}</dd>
      </div>
      <div>
        <dt>Avec prime de stationnement (TD)</dt>
        <dd>{formatDuration(t.duty)}</dd>
      </div>
      <div>
        <dt>dont prime de stationnement</dt>
        <dd>{formatDuration(t.premium)}</dd>
      </div>
      <div>
        <dt>Dimanches et jours fériés (TTE)</dt>
        <dd>{formatDuration(t.sundayWork)}</dd>
      </div>
      <div>
        <dt>Amplitude</dt>
        <dd>{formatDuration(t.span)}</dd>
      </div>
      <div>
        <dt>Jours prestés</dt>
        <dd>{t.days}</dd>
      </div>
    </dl>
  );
}

function DayRow({ d, onSaved }: { d: DayHours; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [ask, sheet] = useConfirm();
  const typed = readTypedHours(d.ymd);
  const [work, setWork] = useState(typed?.work ?? hhmm(d.work));
  const [duty, setDuty] = useState(typed?.duty ?? hhmm(d.duty));
  const [error, setError] = useState<string | null>(null);

  const save = () => {
    if (saveTypedHours(d.ymd, { work, duty })) {
      setError(null);
      setEditing(false);
      onSaved();
    } else setError(work.trim() === "" ? "Mets au moins le TTE de la Synthèse." : "TD ne peut pas être plus petit que TTE : vérifie les deux heures de la Synthèse.");
  };
  const clear = async () => {
    const yes = await ask({ title: "Effacer tes heures de ce jour ?", text: "Le TTE et le TD que tu as recopiés sont effacés. Copibus reprend les heures de la feuille, s'il les connaît.", ok: "Effacer" });
    if (!yes) return;
    saveTypedHours(d.ymd, null);
    setEditing(false);
    onSaved();
  };

  return (
    <li className={`hours-day${isSundayOrHoliday(d.ymd) ? " is-sunday" : ""}`}>
      <div className="hours-day-line">
        <span className="hours-day-name">{dayName(d.ymd)}</span>
        <span className="wk-svc">{d.service}</span>
        <span className="hours-day-figs">
          {d.work === null ? (
            <span className="hours-missing">à compléter</span>
          ) : (
            <>
              <strong>{hhmm(d.work)}</strong>
              {d.duty !== null && <span className="muted small">TD {hhmm(d.duty)}</span>}
            </>
          )}
        </span>
        <button type="button" className="btn btn-ghost btn-small" aria-expanded={editing} onClick={() => setEditing(!editing)}>
          {d.work === null ? "Ajouter" : "Corriger"}
        </button>
      </div>
      {d.source && <p className="muted small hours-source">Source : {SOURCE_LABEL[d.source]}</p>}
      {editing && (
        <div className="hours-edit">
          {sheet}
          <p className="small">Dans Mon planning, touche ce jour puis « Synthèse », et recopie (touche une case pour tourner les heures et les minutes) :</p>
          <div className="hours-fields">
            <label>
              TTE
              {/* A time field: the phone's own wheel (iPhone) or clock (Android), no colon to type. */}
              <input type="time" step={60} value={normalizeDuration(work) ?? ""} onChange={(e) => setWork(e.target.value)} />
            </label>
            <label>
              TD
              <input type="time" step={60} value={normalizeDuration(duty) ?? ""} onChange={(e) => setDuty(e.target.value)} />
            </label>
          </div>
          {error && (
            <p role="alert" className="small danger">
              {error}
            </p>
          )}
          <div className="plan-actions">
            <button type="button" className="btn" onClick={save}>
              Enregistrer
            </button>
            {typed && (
              <button type="button" className="btn btn-ghost" onClick={() => void clear()}>
                Revenir à la feuille
              </button>
            )}
          </div>
        </div>
      )}
    </li>
  );
}

/**
 * « Mes heures »: the month's hours worked, week by week, from the plannings
 * kept on this device, to compare with the pay slip.
 */
export function HoursCard({ versions, todayYmd }: { versions: readonly DutyVersion[]; todayYmd: string }) {
  useStorageChanges(PLAN_KEY_PREFIX);
  useStorageChanges("copibus.hours.");
  const [month, setMonth] = useState(todayYmd.slice(0, 6));
  const [, setTick] = useState(0);
  const all = allDayHours(keys(), versions);
  const inMonth = all.filter((d) => d.ymd.startsWith(month));
  const total = totalHours(inMonth);
  const weeks = weeksOfMonth(all, month);

  return (
    <div className="card me-card hours-card">
      <div className="hours-month">
        <button type="button" className="btn btn-ghost btn-small" aria-label="Mois précédent" onClick={() => setMonth(shiftMonth(month, -1))}>
          ‹
        </button>
        <strong className="hours-month-name">{monthLabel(month)}</strong>
        <button type="button" className="btn btn-ghost btn-small" aria-label="Mois suivant" onClick={() => setMonth(shiftMonth(month, 1))}>
          ›
        </button>
      </div>
      {inMonth.length === 0 ? (
        <p className="muted small">Aucun jour de service dans tes plannings ce mois-ci.</p>
      ) : (
        <>
          <Totals t={total} />
          {total.missing > 0 && (
            <p className="small hours-missing">
              {total.missing === 1 ? "Un jour sans heures" : `${total.missing} jours sans heures`} (
              {inMonth
                .filter((d) => d.work === null)
                .map((d) => `${dayName(d.ymd)}, ${d.service}`)
                .join(" ; ")}
              ) : le total est trop court. Ouvre sa semaine ci-dessous et touche « Ajouter ».
            </p>
          )}
          {weeks.map((w) => {
            const t = totalHours(w.days);
            return (
              <details key={w.monday} className="hours-week" open={w.days.some((d) => d.work === null)}>
                <summary>
                  <span>
                    Semaine du {formatYmd(w.monday).slice(0, 5)} · {t.days} j
                  </span>
                  <span className="hours-week-fig">{formatDuration(t.work)}</span>
                  <span className="hours-bar" aria-hidden="true">
                    <span style={{ width: `${Math.min(100, Math.round((t.work / WEEK_TARGET) * 100))}%` }} />
                  </span>
                </summary>
                <ul className="hours-days" role="list">
                  {w.days.map((d) => (
                    <DayRow key={`${d.ymd}:${d.work ?? "-"}:${d.duty ?? "-"}`} d={d} onSaved={() => setTick((n) => n + 1)} />
                  ))}
                </ul>
                {w.monday.slice(0, 6) !== month && <p className="muted small">La semaine commence le mois d'avant : seuls les jours de {monthLabel(month)} sont comptés ici.</p>}
              </details>
            );
          })}
        </>
      )}
      <p className="muted small">
        TTE = temps de travail, TD = travail + prime de stationnement, comme dans la Synthèse de Mon planning. La barre compare chaque semaine à
        38 h, la moyenne à tenir sur un trimestre en Wallonie (pas une limite par semaine). Les heures sup du dimanche et des jours fériés sont
        payées double, d'où leur ligne à part. À vérifier avec ta fiche de paie ; tout reste sur cet appareil.
      </p>
    </div>
  );
}
