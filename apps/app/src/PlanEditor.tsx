import { useRef, useState } from "react";
import { Check } from "lucide-react";
import { dutyServices, feedCovers, isoWeekdayOfYmd, planDutyDay, versionDayMask, type WeekScreenDay } from "@copibus/core";
import { REGION, savedVersionId, useDuties, useNetwork, type Duties, type Network } from "./data.ts";
import { shiftYmd } from "./ServiceCard.tsx";

/**
 * Checking and completing the planning before it is saved, or typing it by
 * hand (Thierry, 2026-12-19: a driver must load his week alone, from a
 * screenshot or by hand). Every day of the week shows; a day the screenshot
 * did not give (JF38 read as "| re") is left to fill in, never guessed.
 */
export type RowKind = "service" | "off" | "empty";
export interface PlanRow {
  readonly ymd: string;
  readonly kind: RowKind;
  readonly service: string;
  readonly start: string;
  readonly end: string;
  readonly off: string;
}

const SERVICE = /^\d{1,4}$/;
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
/** Same codes as a planning link: RH, CA, JF38, MALRH… */
const OFF = /^[A-Z][A-Z0-9]{0,7}$/;

/** The rows from the first to the last day read (at least the 7 days from `from`), the days not read left empty. */
export function planRows(read: readonly WeekScreenDay[], from: string): PlanRow[] {
  const byYmd = new Map(read.map((d) => [d.ymd, d]));
  const ymds = [...byYmd.keys()].sort();
  const first = ymds[0] ?? from;
  const last = ymds.at(-1) ?? shiftYmd(from, 6);
  const rows: PlanRow[] = [];
  for (let ymd = first, n = 0; ymd <= last || n < 7; ymd = shiftYmd(ymd, 1), n++) {
    const d = byYmd.get(ymd);
    if (d && "off" in d) rows.push({ ymd, kind: "off", service: "", start: "", end: "", off: d.off });
    else if (d) rows.push({ ymd, kind: "service", service: d.service, start: d.start ?? "", end: d.end ?? "", off: "" });
    else rows.push({ ymd, kind: "empty", service: "", start: "", end: "", off: "" });
    if (n > 40) break;
  }
  return rows;
}

/** What is wrong with a row, in words, or null when it can be saved (an empty row is simply skipped). */
export function rowProblem(row: PlanRow): string | null {
  if (row.kind === "empty") return null;
  if (row.kind === "off") return OFF.test(row.off) ? null : "Code de repos ou congé : lettres puis chiffres, par ex. RH, CA, JF38.";
  if (!SERVICE.test(row.service)) return "Numéro de service : 1 à 4 chiffres, par ex. 203.";
  if ((row.start === "") !== (row.end === "")) return "Mets les deux heures, ou aucune.";
  if (row.start !== "" && !(CLOCK.test(row.start) && CLOCK.test(row.end))) return "Heures au format 06:23.";
  return null;
}

/** The days to save, empty rows left out. */
export function rowsToDays(rows: readonly PlanRow[]): WeekScreenDay[] {
  return rows.flatMap((r): WeekScreenDay[] => {
    if (r.kind === "off") return [{ ymd: r.ymd, off: r.off }];
    if (r.kind === "service") return [{ ymd: r.ymd, service: r.service, start: r.start || null, end: r.end || null }];
    return [];
  });
}

const WEEKDAY = ["lun.", "mar.", "mer.", "jeu.", "ven.", "sam.", "dim."];
const dayLabel = (ymd: string) => `${WEEKDAY[isoWeekdayOfYmd(ymd) - 1]} ${Number(ymd.slice(6, 8))}/${Number(ymd.slice(4, 6))}`;

/** Which sheet Copibus will use that day, so the driver sees at once when one is missing. */
function VersionHint({ service, ymd, duties, network }: { service: string; ymd: string; duties: Duties; network: Network }) {
  if (!SERVICE.test(service) || duties.state !== "ok" || network.state !== "ok") return null;
  if (!dutyServices(duties.versions).includes(service)) {
    return <p className="small alert-text">Service {service} inconnu de Copibus : scanne sa feuille de farde pour qu'Ève puisse te guider.</p>;
  }
  const plan = planDutyDay(duties.versions, service, ymd, network.services, REGION, feedCovers(network.source, ymd), savedVersionId(ymd), network.packages);
  if (plan.status === "ready" || plan.status === "no-timetable") {
    return <p className="small muted"><Check className="ico ico-ok" aria-hidden="true" /> Feuille {plan.version.id.replace(/^\d+-?/, "") || plan.version.id} (masque {versionDayMask(plan.version)})</p>;
  }
  if (plan.status === "out-of-range") return <p className="small muted">Horaires TEC pas encore publiés pour ce jour.</p>;
  return <p className="small alert-text">Aucune version du {service} pour ce type de jour : scanne la feuille de la farde.</p>;
}

export function PlanEditor({
  initial,
  intro,
  onSave,
  onCancel,
}: {
  initial: readonly PlanRow[];
  intro: string;
  onSave: (days: WeekScreenDay[]) => void;
  onCancel: () => void;
}) {
  const [rows, setRows] = useState<PlanRow[]>(() => [...initial]);
  // Loaded once for every row's hint.
  const { duties } = useDuties();
  const network = useNetwork();
  const [tried, setTried] = useState(false);
  const set = (i: number, patch: Partial<PlanRow>) => setRows((cur) => cur.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const problems = rows.map(rowProblem);
  const empty = rows.filter((r) => r.kind === "empty").length;
  const filled = rows.length - empty;

  const listRef = useRef<HTMLUListElement>(null);
  const wrong = problems.filter((p) => p !== null).length;

  /**
   * A refused save must never look like a dead button (test of 2026-12-20:
   * the error sat on a row far above, off screen): say it next to the button
   * and bring the first wrong day into view.
   */
  function save() {
    setTried(true);
    const first = problems.findIndex((p) => p !== null);
    if (first >= 0) {
      const row = listRef.current?.children[first] as HTMLElement | undefined;
      row?.scrollIntoView({ block: "center", behavior: "smooth" });
      row?.querySelector<HTMLElement>("input, select")?.focus({ preventScroll: true });
      return;
    }
    if (filled === 0) return;
    onSave(rowsToDays(rows));
  }

  return (
    <div className="plan-editor">
      <p>{intro}</p>
      {empty > 0 && <p className="small muted">« À compléter » : jour pas lu ou vide. Choisis Service ou Repos / congé, ou laisse-le tel quel.</p>}
      <ul className="plan-review" role="list" ref={listRef}>
        {rows.map((r, i) => (
          <li key={r.ymd} className={`plan-edit-row${tried && problems[i] ? " is-wrong" : ""}`}>
            <div className="plan-edit-line">
              <span className="plan-review-day">{dayLabel(r.ymd)}</span>
              <select aria-label={`Type du ${dayLabel(r.ymd)}`} value={r.kind} onChange={(e) => set(i, { kind: e.target.value as RowKind })}>
                <option value="service">Service</option>
                <option value="off">Repos / congé</option>
                <option value="empty">À compléter</option>
              </select>
            </div>
            {r.kind === "service" && (
              <div className="plan-edit-line plan-edit-times">
                <input
                  aria-label="Numéro de service"
                  inputMode="numeric"
                  placeholder="203"
                  size={5}
                  value={r.service}
                  onChange={(e) => set(i, { service: e.target.value.replace(/\D/g, "").slice(0, 4) })}
                />
                <input aria-label="Prise de service" type="time" value={r.start} onChange={(e) => set(i, { start: e.target.value })} />
                <span aria-hidden="true">–</span>
                <input aria-label="Fin de service" type="time" value={r.end} onChange={(e) => set(i, { end: e.target.value })} />
              </div>
            )}
            {r.kind === "off" && (
              <div className="plan-edit-line">
                <input
                  aria-label="Code du repos ou du congé"
                  placeholder="RH, CA, JF38…"
                  size={8}
                  value={r.off}
                  onChange={(e) => set(i, { off: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8) })}
                />
              </div>
            )}
            {r.kind === "service" && <VersionHint service={r.service} ymd={r.ymd} duties={duties} network={network} />}
            {tried && problems[i] && <p className="small alert-text">{problems[i]}</p>}
          </li>
        ))}
      </ul>
      {empty > 0 && filled > 0 && (
        <p className="small muted">
          {empty} jour{empty > 1 ? "s" : ""} « À compléter » ne {empty > 1 ? "seront" : "sera"} pas enregistré{empty > 1 ? "s" : ""}.
        </p>
      )}
      {tried && wrong > 0 && (
        <p className="small alert-text" role="alert">
          Pas encore enregistré : {wrong === 1 ? "un jour est à corriger" : `${wrong} jours sont à corriger`} (en orange plus haut).
        </p>
      )}
      {tried && wrong === 0 && filled === 0 && (
        <p className="small alert-text" role="alert">
          Pas encore enregistré : remplis au moins un jour.
        </p>
      )}
      <div className="plan-actions">
        <button type="button" className="btn" onClick={save}>
          C'est bon, enregistrer
        </button>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Annuler
        </button>
      </div>
    </div>
  );
}
