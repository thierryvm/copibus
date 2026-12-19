import { useMemo, useState } from "react";
import {
  DAY_CODES,
  buildOmDraft,
  dayCodeOn,
  findCourseTrip,
  formatClock,
  omBlockers,
  omDayCode,
  omDays,
  omMinutes,
  omToVersion,
  sheetDayMask,
  stopLabel,
  tidyStopName,
  toServiceDate,
  type DayCode,
  type DutyVersion,
  type IsoWeekday,
  type LinePackage,
  type OmDraft,
  type OmItem,
  type OmSheet,
  type Service,
} from "@copibus/core";
import { DAY_CODE_LABELS, useNetwork, ymdToDate } from "./data.ts";
import { SaveButtons, ScanImpactCards, useScanImpact } from "./ScanImpact.tsx";

const LETTERS = ["L", "M", "M", "J", "V", "S", "D"] as const;

/**
 * A date the version runs on, to compare it with the TEC trips: the first day
 * from `today` with one of its weekdays and the TEC day type it was printed
 * for (a school-day sheet is never checked against a holiday timetable).
 */
export function checkDateFor(services: readonly Service[], days: readonly IsoWeekday[], dayCode: DayCode, today: string): string {
  const start = ymdToDate(today);
  let fallback: string | null = null;
  for (let i = 0; i < 120; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const ymd = toServiceDate(d);
    const weekday = (((d.getDay() + 6) % 7) + 1) as IsoWeekday;
    if (days.length > 0 && !days.includes(weekday)) continue;
    fallback ??= ymd;
    const code = dayCodeOn(services, ymd, "L");
    if (code.status === "known" && code.code === dayCode) return ymd;
  }
  return fallback ?? today;
}

interface ItemEdit {
  readonly start?: string;
  readonly place?: string;
  readonly vehicle?: string;
  readonly course?: string;
  readonly film?: string;
}

/** A course typed by the driver, settled on the TEC timetable like the others. */
function settleTyped(item: OmItem, course: string, packages: readonly LinePackage[], ymd: string): OmItem {
  const match = findCourseTrip(packages, course.trim(), ymd);
  const line = course.split("-")[0] ?? "";
  if (match.status !== "found") {
    const why =
      match.status === "invalid-course"
        ? "Écris la course comme « 64-7 » (ligne, tiret, voyage)."
        : match.status === "unknown-line"
          ? `La ligne ${match.line} n'est pas dans Copibus.`
          : match.status === "ambiguous"
            ? "Plusieurs courses TEC portent ce numéro ce jour-là."
            : "Aucune course TEC de ce numéro ce jour-là : vérifie le chiffre ou la date.";
    return { ...item, status: "unresolved", note: why };
  }
  const first = match.trip.times[0];
  const last = match.trip.times.at(-1);
  return {
    ...item,
    kind: "COM",
    line,
    course: course.trim(),
    start: first ? formatClock(first.departure) : item.start,
    place: first ? tidyStopName(stopLabel(first.stop)) : item.place,
    ...(last ? { arrival: formatClock(last.arrival), end: tidyStopName(stopLabel(last.stop)) } : {}),
    status: "check",
    note: "Course tapée à la main, retrouvée au TEC",
  };
}

function applyEdit(item: OmItem, edit: ItemEdit | undefined, packages: readonly LinePackage[], ymd: string): OmItem {
  if (!edit) return item;
  let next = item;
  if (item.kind === "COM" && edit.course !== undefined && edit.course !== item.course) next = settleTyped(next, edit.course, packages, ymd);
  if (item.kind === "HLP" && edit.start !== undefined && /^\d{2}:\d{2}$/.test(edit.start)) next = { ...next, start: edit.start };
  if (item.kind === "HLP" && edit.place !== undefined) {
    const place = edit.place.trim();
    next = place.length >= 3 ? { ...next, place, status: "ok", note: "Trajet à vide" } : { ...next, place, status: "unresolved", note: "Lieu de départ manquant" };
  }
  if (edit.vehicle !== undefined) next = { ...next, vehicle: /^\d{6}$/.test(edit.vehicle) ? edit.vehicle : null };
  if (edit.film !== undefined) {
    const film = edit.film.trim();
    const rest: OmItem = { ...next };
    delete (rest as { film?: string }).film;
    delete (rest as { filmGuessed?: boolean }).filmGuessed;
    next = /^\d{1,3}$/.test(film) ? { ...rest, film } : rest;
  }
  return next;
}

const STATUS_CLASS: Record<OmItem["status"], string> = { ok: "", check: " is-check", unresolved: " is-gap" };

function Row({ item, edit, onEdit, onRemove }: { item: OmItem; edit: ItemEdit | undefined; onEdit: (e: ItemEdit) => void; onRemove: () => void }) {
  const isCourse = item.kind === "COM";
  return (
    <li className={`scan-row farde-row${STATUS_CLASS[item.status]}`}>
      <span className="clock">{item.start}</span>
      <span className="scan-row-body">
        <strong>{isCourse ? (item.course ? `Ligne ${item.line ?? ""} · course ${item.course}` : `Ligne ${item.line ?? "?"} · course illisible`) : "À vide"}</strong>
        <span className="small">
          {item.place}
          {item.end && (
            <>
              {" "}
              → {item.end} ({item.arrival})
            </>
          )}
        </span>
        {(item.vehicle ?? item.film ?? item.via) && (
          <span className="small muted">
            {[item.vehicle && `bus ${item.vehicle}`, item.film && `girouette ${item.film}${item.filmGuessed ? " (d'après la liste des films)" : ""}`, item.via && `via ${item.via}`]
              .filter(Boolean)
              .join(" · ")}
          </span>
        )}
        <span className={`small ${item.status === "ok" ? "muted" : "scan-gap"}`}>{item.note}</span>
        <details className="farde-fix" open={item.status === "unresolved"}>
          <summary>Corriger</summary>
          <div className="scan-fields">
            {isCourse ? (
              <label className="scan-field">
                <span className="small muted">Course (ex. 64-7)</span>
                <input value={edit?.course ?? item.course ?? ""} maxLength={9} onChange={(e) => onEdit({ course: e.target.value.replace(/[^0-9A-Za-z-]/g, "") })} />
              </label>
            ) : (
              <>
                <label className="scan-field">
                  <span className="small muted">Heure</span>
                  <input type="time" value={edit?.start ?? item.start} onChange={(e) => onEdit({ start: e.target.value })} />
                </label>
                <label className="scan-field">
                  <span className="small muted">Part de</span>
                  <input value={edit?.place ?? item.place} maxLength={60} onChange={(e) => onEdit({ place: e.target.value })} />
                </label>
              </>
            )}
            <label className="scan-field">
              <span className="small muted">Bus</span>
              <input inputMode="numeric" value={edit?.vehicle ?? item.vehicle ?? ""} maxLength={6} onChange={(e) => onEdit({ vehicle: e.target.value.replace(/\D/g, "") })} />
            </label>
            {isCourse && (
              <label className="scan-field">
                <span className="small muted">Girouette</span>
                <input inputMode="numeric" value={edit?.film ?? item.film ?? ""} maxLength={3} onChange={(e) => onEdit({ film: e.target.value.replace(/\D/g, "") })} />
              </label>
            )}
          </div>
          <button type="button" className="btn btn-ghost farde-remove" onClick={onRemove}>
            Retirer cette ligne (lue par erreur)
          </button>
        </details>
      </span>
    </li>
  );
}

/** Review of a binder sheet: every field can be corrected before saving. */
export function FardeReview({ sheet, onRestart, onSave }: { sheet: OmSheet; onRestart: () => void; onSave: (v: DutyVersion, update: boolean) => string | null }) {
  const network = useNetwork();
  const [service, setService] = useState(sheet.header.service ?? "");
  const [variant, setVariant] = useState(sheet.header.variant ?? "");
  const [days, setDays] = useState<IsoWeekday[]>(() => omDays(sheet.header.mask));
  const [dayCode, setDayCode] = useState<DayCode>(() => omDayCode(omDays(sheet.header.mask), sheet.header.period));
  const [pickedYmd, setPickedYmd] = useState<string | null>(null);
  const [bounds, setBounds] = useState<Record<string, string>>({});
  const [edits, setEdits] = useState<{ ymd: string; items: Record<number, ItemEdit>; removed: number[] }>({ ymd: "", items: {}, removed: [] });
  const [error, setError] = useState<string | null>(null);

  const ready = network.state === "ok" ? network : null;
  const ymd = pickedYmd ?? (ready ? checkDateFor(ready.services, days, dayCode, toServiceDate(new Date())) : toServiceDate(new Date()));
  const base = useMemo(() => (ready ? buildOmDraft(sheet, ready.packages, ymd) : null), [ready, sheet, ymd]);
  // Corrections belong to the date they were made for: another date gives other TEC trips.
  const current = edits.ymd === ymd ? edits : { ymd, items: {}, removed: [] };

  const draft: OmDraft | null = base && ready
    ? {
        starts: base.starts.map((s, i) => bounds[`s${i}`] ?? s),
        ends: base.ends.map((e, i) => bounds[`e${i}`] ?? e),
        items: base.items
          .map((item, i) => ({ i, item: applyEdit(item, current.items[i], ready.packages, ymd) }))
          .filter(({ i }) => !current.removed.includes(i))
          .sort((a, b) => omMinutes(a.item.start) - omMinutes(b.item.start))
          .map(({ item }) => item),
        checks: base.checks,
      }
    : null;
  const order = base && ready
    ? base.items
        .map((item, i) => ({ i, start: applyEdit(item, current.items[i], ready.packages, ymd).start }))
        .filter(({ i }) => !current.removed.includes(i))
        .sort((a, b) => omMinutes(a.start) - omMinutes(b.start))
        .map(({ i }) => i)
    : [];
  const blockers = draft ? omBlockers(draft, service, days) : [];
  const meta = { service, variant: variant.trim() || null, days, dayCode, squareKey: sheet.header.squareKey };
  let version: DutyVersion | null = null;
  if (draft && blockers.length === 0) {
    try {
      version = omToVersion(draft, meta);
    } catch {
      version = null;
    }
  }
  const impact = useScanImpact(version);

  function edit(i: number, e: ItemEdit) {
    setEdits({ ...current, items: { ...current.items, [i]: { ...current.items[i], ...e } } });
  }
  function remove(i: number) {
    setEdits({ ...current, removed: [...current.removed, i] });
  }
  function toggleDay(d: IsoWeekday) {
    setDays((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d].sort((a, b) => a - b)));
  }

  const parts = draft?.starts.length ?? Math.max(1, sheet.header.starts.filter(Boolean).length);
  return (
    <div className="scan-review">
      <div className="card me-card">
        <p className="small muted">Ce que Copibus a lu sur la feuille. Les heures et les arrêts des courses viennent des horaires TEC.</p>
        <div className="scan-fields">
          <label className="scan-field">
            <span className="small muted">Service</span>
            <input inputMode="numeric" value={service} onChange={(e) => setService(e.target.value.replace(/\D/g, "").slice(0, 4))} />
          </label>
          <label className="scan-field">
            <span className="small muted">Version (ex. NSA)</span>
            <input value={variant} maxLength={8} onChange={(e) => setVariant(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))} />
          </label>
        </div>
        <div>
          <span className="small muted">Jours (masque {sheetDayMask(days)})</span>
          <div className="scan-days" role="group" aria-label="Jours de la version">
            {LETTERS.map((l, i) => {
              const d = (i + 1) as IsoWeekday;
              return (
                <button key={i} type="button" className="mask-cell scan-day" aria-pressed={days.includes(d)} onClick={() => toggleDay(d)}>
                  {l}
                </button>
              );
            })}
          </div>
        </div>
        <div className="scan-fields">
          <label className="scan-field">
            <span className="small muted">Type de jour TEC</span>
            <select value={dayCode} onChange={(e) => setDayCode(e.target.value as DayCode)}>
              {DAY_CODES.map((c) => (
                <option key={c} value={c}>
                  {DAY_CODE_LABELS[c]}
                </option>
              ))}
            </select>
          </label>
          <label className="scan-field">
            <span className="small muted">Comparé au TEC du</span>
            <input
              type="date"
              value={`${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`}
              onChange={(e) => e.target.value && setPickedYmd(e.target.value.replaceAll("-", ""))}
            />
          </label>
        </div>
        {Array.from({ length: parts }, (_, i) => (
          <div className="scan-fields" key={i}>
            <label className="scan-field">
              <span className="small muted">{parts > 1 ? `Partie ${i + 1} : début` : "Prise de service"}</span>
              <input type="time" value={draft?.starts[i] ?? ""} onChange={(e) => setBounds((b) => ({ ...b, [`s${i}`]: e.target.value }))} />
            </label>
            <label className="scan-field">
              <span className="small muted">{parts > 1 ? `Partie ${i + 1} : fin` : "Fin de service"}</span>
              <input type="time" value={draft?.ends[i] ?? ""} onChange={(e) => setBounds((b) => ({ ...b, [`e${i}`]: e.target.value }))} />
            </label>
          </div>
        ))}
      </div>

      {draft && draft.checks.length > 0 && (
        <div className="card warn-card" role="alert">
          <p>
            <strong>À relire</strong>
          </p>
          <ul className="scan-checks">
            {draft.checks.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </div>
      )}

      {network.state === "loading" && <p className="muted">Chargement des horaires TEC…</p>}
      {network.state === "error" && (
        <div className="card alert" role="alert">
          <p>Horaires TEC indisponibles : Copibus ne peut pas vérifier les courses. Reconnecte-toi à Internet puis relance la lecture.</p>
        </div>
      )}
      {draft && (
        <>
          <h2 className="me-title">La journée lue · {draft.items.filter((i) => i.kind === "COM").length} course(s)</h2>
          <ol className="scan-list">
            {draft.items.map((item, k) => {
              const i = order[k] ?? k;
              return <Row key={i} item={item} edit={current.items[i]} onEdit={(e) => edit(i, e)} onRemove={() => remove(i)} />;
            })}
          </ol>
        </>
      )}
      {error && (
        <p role="alert">
          <strong className="danger">{error}</strong>
        </p>
      )}
      {draft && blockers.length > 0 && (
        <div className="card warn-card" role="alert">
          <p>
            <strong>Encore à compléter avant d'enregistrer</strong>
          </p>
          <ul className="scan-checks">
            {blockers.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
          <p className="small">Touche « Corriger » sous la ligne concernée, ou reprends une photo plus nette.</p>
        </div>
      )}
      <ScanImpactCards impact={impact} />
      <SaveButtons
        impact={impact}
        disabled={!version}
        retakeLabel="Reprendre la photo"
        onRetake={onRestart}
        onSave={(update) => version && setError(onSave(version, update))}
      />
      <p className="muted small">La version reste sur ce téléphone. Les horaires TEC font toujours foi.</p>
    </div>
  );
}
