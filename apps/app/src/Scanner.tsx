import { PastePlanningLink } from "./Week.tsx";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { ArrowDown, ArrowUp, CalendarDays, Check, FileText, PenLine, Smartphone, X } from "lucide-react";
import {
  DAY_CODES,
  dutyServices,
  findCourseTrip,
  formatClock,
  mergeScreens,
  parseOmSheet,
  parseScreen,
  parseWeekScreens,
  parseServiceTime,
  scanDays,
  scanToVersion,
  sheetDayMask,
  versionDayMask,
  splitServiceCode,
  stopLabel,
  suggestDayCode,
  toServiceDate,
  unresolvedTasks,
  type DayCode,
  type DutyVersion,
  type IsoWeekday,
  type LinePackage,
  type ScanDay,
  type ScanEntry,
  type OmSheet,
  type WeekScreenDay,
} from "@copibus/core";
import { FardeReview } from "./FardeScan.tsx";
import { DAY_CODE_LABELS, clock, useDuties, useNetwork } from "./data.ts";
import { SaveButtons, ScanImpactCards, useScanImpact } from "./ScanImpact.tsx";
import { storeScannedVersion, undoLastScan } from "./scanSave.ts";
import { OcrEngineError, prefetchOcr, readPictures, type OcrProgress } from "./ocr.ts";
import { PlanEditor, planRows } from "./PlanEditor.tsx";
import { importPlanningDays, rememberImportedLast, type PlanningImport } from "./planning.ts";

type Page = { id: number; file: File; url: string };

/** A day fits in a few screenshots; these bounds keep a small phone's memory safe. */
export const MAX_PAGES = 12;
export const MAX_PAGE_BYTES = 15 * 1024 * 1024;

type Step =
  | { name: "pick" }
  | { name: "reading"; progress: OcrProgress | null }
  | { name: "review"; day: ScanDay }
  | { name: "farde"; sheet: OmSheet }
  | { name: "week"; days: WeekScreenDay[]; how: "read" | "detected" | "manual" }
  | { name: "weekSaved"; result: PlanningImport }
  | { name: "saved"; version: DutyVersion }
  | { name: "failed"; engine?: OcrEngineError["reason"]; picture?: number; total?: number };

const LETTERS = ["L", "M", "M", "J", "V", "S", "D"] as const;

function minutesToClock(min: number): string {
  return `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

/** One course of the reading compared with the TEC timetable of the chosen date. */
export function compareWithTec(task: ScanEntry, packages: readonly LinePackage[], ymd: string): { ok: boolean; text: string } | null {
  if (task.type !== "COM" || !task.course) return null;
  let start: number | undefined;
  try {
    start = parseServiceTime(task.start);
  } catch {
    start = undefined;
  }
  const match = findCourseTrip(packages, task.course, ymd, start);
  switch (match.status) {
    case "found": {
      const first = match.trip.times[0];
      const last = match.trip.times.at(-1);
      if (!first || !last) return { ok: false, text: "Course TEC sans arrêts." };
      if (!match.departsAtStart) return { ok: false, text: `Le TEC la fait partir à ${formatClock(first.departure)}, la capture dit ${clock(task.start)}.` };
      const arrival = formatClock(last.arrival);
      const expected = task.durationMin === null || start === undefined ? null : minutesToClock(Math.round(start / 60) + task.durationMin);
      if (expected !== null && expected !== arrival) {
        return { ok: false, text: `Départ identique ; arrivée TEC ${arrival}, la capture donne ${expected}.` };
      }
      return { ok: true, text: `Identique au TEC : ${stopLabel(first.stop)} → ${stopLabel(last.stop)}, arrivée ${arrival}.` };
    }
    case "invalid-course":
      return { ok: false, text: `« ${task.course} » n'est pas un numéro de course lisible.` };
    case "unknown-line":
      return { ok: false, text: `La ligne ${match.line} n'est pas dans Copibus.` };
    case "none":
      return { ok: false, text: "Aucune course de ce numéro ne roule ce jour-là au TEC : vérifie la date ou le chiffre." };
    case "ambiguous":
      return { ok: false, text: `${match.count} courses TEC portent ce numéro ce jour-là : Copibus ne choisit pas.` };
  }
}

export { addToImport } from "./scanSave.ts";

import { failureMessage } from "./ocrMessages.ts";
export { failureMessage };

function storeError(reason: "unreadable" | "refused" | "invalid", retry: string): string {
  switch (reason) {
    case "unreadable":
      return "Ton fichier de services est illisible : remplace-le depuis Moi avant d'enregistrer un scan, pour ne rien perdre.";
    case "refused":
      return "Le téléphone refuse d'enregistrer (navigation privée ?).";
    case "invalid":
      return `Cette lecture ne donne pas une journée valide (heures dans le désordre, pas de fin de service ?). ${retry}`;
  }
}

const KIND_LABEL: Record<string, string> = { COM: "En ligne", HLP: "À vide", break: "Coupure", end: "Fin" };

function Review({ day, onRestart, onSaved }: { day: ScanDay; onRestart: () => void; onSaved: (v: DutyVersion) => void }) {
  const { setRaw, duties, bundled } = useDuties();
  const network = useNetwork();
  const code = splitServiceCode(day.service ?? "");
  const [service, setService] = useState(/^\d{1,4}$/.test(code.number) ? code.number : "");
  const [variant, setVariant] = useState(code.variant ?? "");
  const [days, setDays] = useState<IsoWeekday[]>(() => scanDays(day) ?? []);
  const [dayCode, setDayCode] = useState<DayCode>(() => suggestDayCode(scanDays(day) ?? []));
  const [checkYmd, setCheckYmd] = useState(() => toServiceDate(new Date()));
  const [error, setError] = useState<string | null>(null);

  const draft = service && days.length > 0 ? scanToVersion(day, service, variant.trim() || null, days, dayCode) : null;
  const impact = useScanImpact(draft);
  const compared = network.state === "ok" ? day.tasks.map((t) => compareWithTec(t, network.packages, checkYmd)) : [];
  const gaps = compared.filter((c) => c !== null && !c.ok).length;
  const checked = compared.filter((c) => c !== null).length;
  const unchecked = day.tasks.filter((t) => t.kind !== "break" && t.kind !== "end").length - checked;
  const unresolved = unresolvedTasks(day);

  function toggleDay(d: IsoWeekday) {
    setDays((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d].sort((a, b) => a - b)));
  }

  function save(update: boolean) {
    if (!draft || unresolved.length > 0 || impact?.identical) return;
    const result = storeScannedVersion(draft, { update, bundled: bundled ?? null });
    if (!result.ok) {
      setError(storeError(result.reason, "Reprends les captures."));
      return;
    }
    setRaw(result.next);
    onSaved(draft);
  }

  return (
    <div className="scan-review">
      <div className="card me-card">
        <p className="small muted">Ce que Copibus a lu. Corrige si besoin avant d'enregistrer.</p>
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
        <label className="scan-field scan-field-wide">
          <span className="small muted">Date de la capture (pour comparer au TEC)</span>
          <input
            type="date"
            value={`${checkYmd.slice(0, 4)}-${checkYmd.slice(4, 6)}-${checkYmd.slice(6, 8)}`}
            onChange={(e) => e.target.value && setCheckYmd(e.target.value.replaceAll("-", ""))}
          />
        </label>
      </div>

      {day.checks.length > 0 && (
        <div className="card warn-card" role="alert">
          <p>
            <strong>À relire avant d'enregistrer</strong>
          </p>
          <ul className="scan-checks">
            {day.checks.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </div>
      )}
      <ScanImpactCards impact={impact} />

      <h2 className="me-title">
        Comparé aux horaires TEC{" "}
        {network.state === "ok" ? (gaps > 0 ? `· ${gaps} écart(s)` : checked > 0 ? `· ${checked} course(s) identique(s)` : "· rien à comparer") : ""}
      </h2>
      {network.state === "ok" && unchecked > 0 && (
        <p className="muted small">{unchecked} tâche(s) sans numéro de course (trajets à vide, relèves) : pas comparées au TEC.</p>
      )}
      {network.state === "loading" && <p className="muted">Chargement des horaires TEC…</p>}
      {network.state === "error" && <p className="muted">Horaires TEC indisponibles : comparaison impossible pour l'instant.</p>}
      <ol className="scan-list">
        {day.tasks.map((t, i) => {
          const kind = t.kind === "break" ? "break" : t.kind === "end" ? "end" : (t.type ?? "other");
          const c = compared[i] ?? null;
          return (
            <li key={t.start} className={`scan-row${c && !c.ok ? " is-gap" : ""}`}>
              <span className="clock">{clock(t.start)}</span>
              <span className="scan-row-body">
                <span>
                  <strong>{KIND_LABEL[kind] ?? "Tâche"}</strong>
                  {t.course && <> · course {t.course}</>}
                  {t.vehicle && <> · bus {t.vehicle}</>}
                </span>
                <span className="small">{t.place ?? "Lieu illisible"}</span>
                {c && <span className={`small ${c.ok ? "muted" : "scan-gap"}`}>{c.text}</span>}
              </span>
            </li>
          );
        })}
      </ol>
      {error && (
        <p role="alert">
          <strong className="danger">{error}</strong>
        </p>
      )}
      {unresolved.length > 0 && (
        <div className="card warn-card" role="alert">
          <p>
            <strong>Enregistrement bloqué : lecture incomplète</strong>
          </p>
          <ul className="scan-checks">
            {unresolved.map((u) => (
              <li key={u}>{u}</li>
            ))}
          </ul>
          <p className="small">Refais une capture nette de ces lignes et relance la lecture : Copibus n'enregistre jamais un trou.</p>
        </div>
      )}
      {!service && <p className="muted small">Indique le numéro du service pour enregistrer.</p>}
      {service && days.length === 0 && <p className="muted small">Choisis au moins un jour (le masque n'a pas pu être lu).</p>}
      <SaveButtons impact={impact} disabled={!draft || unresolved.length > 0} retakeLabel="Reprendre les captures" onRetake={onRestart} onSave={save} />
      <p className="muted small">
        Services déjà connus : {duties.state === "ok" ? dutyServices(duties.versions).join(", ") : "aucun"}. La version enregistrée reste sur ce
        téléphone ; les horaires TEC font toujours foi.
      </p>
    </div>
  );
}

type Mode = "week" | "farde" | "planning";

/**
 * What a reading of "Mon planning" captures shows: the week list (one line per
 * day) or the tasks of one day. Drivers pick either tab for either screen, so
 * the text decides: two days or more of the list is a week.
 */
export function routePlanningReading(
  texts: readonly string[],
  mode: "week" | "planning",
  today: string,
): { name: "week"; days: WeekScreenDay[]; how: "read" | "detected" } | { name: "review"; day: ScanDay } | { name: "failed" } {
  const days = parseWeekScreens(texts, today);
  const how = mode === "week" ? "read" : "detected";
  if (days.length >= 2) return { name: "week", days, how };
  const day = mergeScreens(texts.map(parseScreen));
  if (day.tasks.length > 0 && (mode === "planning" || days.length === 0)) return { name: "review", day };
  if (days.length > 0) return { name: "week", days, how };
  return { name: "failed" };
}

export default function Scanner() {
  const [mode, setMode] = useState<Mode>("week");
  const { setRaw, bundled } = useDuties();
  const [pages, setPages] = useState<Page[]>([]);
  const [step, setStep] = useState<Step>({ name: "pick" });
  const [nextId, setNextId] = useState(1);
  const [limitNote, setLimitNote] = useState<string | null>(null);
  // Leaving the screen stops the reading (and frees the engine).
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => () => abortRef.current?.abort(), []);

  // The engine downloads while the driver picks the photos: the reading then starts at once.
  const [engine, setEngine] = useState<"loading" | "ready" | "failed">("loading");
  useEffect(() => {
    let alive = true;
    prefetchOcr().then(
      () => alive && setEngine("ready"),
      () => alive && setEngine("failed"),
    );
    return () => {
      alive = false;
    };
  }, []);

  // Pictures are shown from object URLs, freed when they are removed or the screen closes.
  const pagesRef = useRef(pages);
  useEffect(() => {
    pagesRef.current = pages;
  }, [pages]);
  useEffect(() => () => pagesRef.current.forEach((p) => URL.revokeObjectURL(p.url)), []);

  function addFiles(event: ChangeEvent<HTMLInputElement>) {
    const picked = [...(event.target.files ?? [])].filter((f) => f.type.startsWith("image/"));
    event.target.value = "";
    const files = picked.filter((f) => f.size <= MAX_PAGE_BYTES).slice(0, Math.max(0, MAX_PAGES - pages.length));
    setLimitNote(files.length < picked.length ? `Au plus ${MAX_PAGES} captures de 15 Mo chacune : ${picked.length - files.length} ignorée(s).` : null);
    if (files.length === 0) return;
    // Screenshots chosen together are read in the order they were taken.
    files.sort((a, b) => a.lastModified - b.lastModified);
    setPages((cur) => [...cur, ...files.map((file, i) => ({ id: nextId + i, file, url: URL.createObjectURL(file) }))]);
    setNextId((n) => n + files.length);
  }

  function move(index: number, by: number) {
    setPages((cur) => {
      const next = [...cur];
      const [page] = next.splice(index, 1);
      if (page) next.splice(Math.max(0, Math.min(next.length, index + by)), 0, page);
      return next;
    });
  }

  async function read() {
    setStep({ name: "reading", progress: null });
    const abort = new AbortController();
    abortRef.current = abort;
    try {
      const texts = await readPictures(
        pages.map((p) => p.file),
        (progress) => setStep({ name: "reading", progress }),
        abort.signal,
        mode === "farde" ? ["auto", "block"] : ["sparse"],
      );
      if (abort.signal.aborted) return;
      if (mode === "farde") {
        // Each layout of each photo is parsed on its own; only the parsed sheet is kept.
        const sheet = parseOmSheet(texts.flatMap((t) => t.split(/^=== PSM \d+$/m)).filter((t) => t.trim()));
        setStep(sheet.rows.length > 0 ? { name: "farde", sheet } : { name: "failed" });
        return;
      }
      // The text holds whatever the picture shows: only the parsed days or tasks are kept.
      setStep(routePlanningReading(texts, mode, toServiceDate(new Date())));
    } catch (error) {
      if (abort.signal.aborted) return;
      console.error(error);
      setStep(
        error instanceof OcrEngineError
          ? { name: "failed", engine: error.reason, total: pages.length, ...(error.picture === undefined ? {} : { picture: error.picture }) }
          : { name: "failed" },
      );
    }
  }

  function saveVersion(version: DutyVersion, update: boolean): string | null {
    const result = storeScannedVersion(version, { update, bundled: bundled ?? null });
    if (!result.ok) return storeError(result.reason, "Corrige les heures ou reprends la photo.");
    setRaw(result.next);
    pages.forEach((p) => URL.revokeObjectURL(p.url));
    setPages([]);
    setStep({ name: "saved", version });
    return null;
  }

  function saveWeek(days: WeekScreenDay[]) {
    const result = importPlanningDays(days, toServiceDate(new Date()));
    rememberImportedLast(result.last);
    pages.forEach((p) => URL.revokeObjectURL(p.url));
    setPages([]);
    setStep({ name: "weekSaved", result });
  }

  function undo() {
    const previous = undoLastScan();
    if (previous === undefined) return;
    setRaw(previous);
    setStep({ name: "pick" });
  }

  function restart() {
    pages.forEach((p) => URL.revokeObjectURL(p.url));
    setPages([]);
    setStep({ name: "pick" });
  }

  const progress = step.name === "reading" ? step.progress : null;
  return (
    <section aria-labelledby="scan-title" className="scanner">
      <h1 id="scan-title">Scanner</h1>
      {step.name === "pick" && (
        <>
          <div className="scan-modes" role="tablist" aria-label="Que veux-tu scanner ?">
            <button type="button" role="tab" aria-selected={mode === "week"} className="scan-mode" onClick={() => setMode("week")}>
              <CalendarDays className="scan-mode-ico" aria-hidden="true" /> Ma semaine
            </button>
            <button type="button" role="tab" aria-selected={mode === "farde"} className="scan-mode" onClick={() => setMode("farde")}>
              <FileText className="scan-mode-ico" aria-hidden="true" /> Feuille de farde
            </button>
            <button type="button" role="tab" aria-selected={mode === "planning"} className="scan-mode" onClick={() => setMode("planning")}>
              <Smartphone className="scan-mode-ico" aria-hidden="true" /> Détail d'un jour
            </button>
          </div>
          {mode === "week" ? (
            <div className="card scan-howto">
              <p>
                <strong>À quoi ça sert :</strong> charger tes jours de travail (service, heures, repos) pour que Copibus prépare chaque journée et
                choisisse tout seul la bonne feuille.
              </p>
              <ol className="small">
                <li>Dans l'appli Keolis, ouvre « Mon planning » : la liste des jours, un jour par ligne.</li>
                <li>Fais une capture d'écran. Si la semaine ne tient pas, fais-en une deuxième après avoir fait défiler.</li>
                <li>Appuie sur « Choisir mes captures » et prends-les dans tes photos.</li>
                <li>Copibus les lit sur ce téléphone (rien n'est envoyé) et te montre chaque jour : tu corriges si besoin, puis tu enregistres.</li>
              </ol>
              <button type="button" className="btn btn-ghost" onClick={() => setStep({ name: "week", days: [], how: "manual" })}>
                <PenLine className="ico" aria-hidden="true" /> Ou saisir ma semaine à la main
              </button>
              <PastePlanningLink today={toServiceDate(new Date())} />
            </div>
          ) : mode === "farde" ? (
            <div className="card scan-howto">
              <p>
                <strong>À quoi ça sert :</strong> ajouter un service que Copibus ne connaît pas encore, à partir de la feuille papier de la farde
                du dépôt.
              </p>
              <ol className="small">
                <li>Ouvre la farde à la page du service : le tableau avec toutes les courses (Déb Serv, Fin Serv, lignes, voyages).</li>
                <li>Photographie la page bien à plat, en entier, sans reflet ni ombre. Tu peux ajouter les pages de chaque voyage : elles aident à lire les numéros.</li>
                <li>Appuie sur « Choisir mes photos » et prends-les dans tes photos (ou l'appareil photo).</li>
                <li>Copibus lit la feuille sur ce téléphone, retrouve chaque course dans les horaires TEC, puis te montre la journée. Tu corriges ce qu'il faut et tu enregistres.</li>
              </ol>
            </div>
          ) : (
            <div className="card scan-howto">
              <p>
                <strong>À quoi ça sert :</strong> ajouter un service que Copibus ne connaît pas encore, à partir du détail d'un jour dans
                l'app « Mon planning ». Pour charger ta semaine, c'est l'onglet « Ma semaine ».
              </p>
              <ol className="small">
                <li>Ouvre « Mon planning » et touche le jour du service : la liste de ses tâches (courses, bus, heures).</li>
                <li>Fais des captures d'écran du haut vers le bas, en les faisant se chevaucher un peu.</li>
                <li>Reviens ici, appuie sur « Choisir mes captures » et prends-les dans tes photos.</li>
                <li>Copibus les lit sur ce téléphone (rien n'est envoyé), compare chaque course au TEC quand les horaires TEC sont chargés, et te montre le résultat avant d'enregistrer.</li>
              </ol>
            </div>
          )}
          <div className="card me-card">
            <label className="btn btn-big btn-file">
              {mode === "farde" ? (pages.length === 0 ? "Choisir mes photos" : "Ajouter des photos") : pages.length === 0 ? "Choisir mes captures" : "Ajouter des captures"}
              <input type="file" accept="image/*" multiple onChange={addFiles} />
            </label>
            {limitNote && <p className="small scan-gap">{limitNote}</p>}
            {pages.length > 0 && (
              <ol className="scan-pages">
                {pages.map((p, i) => (
                  <li key={p.id} className="scan-page">
                    <img src={p.url} alt={`Capture ${i + 1}`} />
                    <span className="scan-page-n">{i + 1}</span>
                    <span className="scan-page-actions">
                      <button type="button" className="btn btn-ghost" aria-label={`Monter la capture ${i + 1}`} disabled={i === 0} onClick={() => move(i, -1)}>
                        <ArrowUp className="ico" aria-hidden="true" />
                      </button>
                      <button type="button" className="btn btn-ghost" aria-label={`Descendre la capture ${i + 1}`} disabled={i === pages.length - 1} onClick={() => move(i, 1)}>
                        <ArrowDown className="ico" aria-hidden="true" />
                      </button>
                      <button type="button" className="btn btn-ghost" aria-label={`Retirer la capture ${i + 1}`} onClick={() => {
                          URL.revokeObjectURL(p.url);
                          setPages((cur) => cur.filter((x) => x.id !== p.id));
                        }}>
                        <X className="ico" aria-hidden="true" />
                      </button>
                    </span>
                  </li>
                ))}
              </ol>
            )}
            {pages.length > 0 && (
              <button type="button" className="btn btn-big" onClick={() => void read()}>
                Lire {mode === "farde" ? (pages.length === 1 ? "la photo" : `les ${pages.length} photos`) : pages.length === 1 ? "la capture" : `les ${pages.length} captures`}
              </button>
            )}
            <p className="muted small" role="status">
              {engine === "ready" ? (
                <>
                  <Check className="ico ico-ok" aria-hidden="true" /> Moteur de lecture prêt sur ce téléphone.
                </>
              ) : engine === "failed"
                  ? "Moteur de lecture pas encore téléchargé : il le sera à la lecture (réseau nécessaire, mieux en wifi)."
                  : "Téléchargement du moteur de lecture en arrière-plan (environ 5 Mo, une seule fois)…"}
            </p>
          </div>
          <p className="muted small">
            Rien ne quitte ton téléphone : la lecture se fait ici, sans intelligence artificielle, et seuls les heures, lieux, courses, bus et
            jours sont gardés. Les photos ne sont pas conservées, ni les noms ou numéros qu'elles montrent. La première lecture télécharge le
            moteur de lecture (environ 5 Mo).
          </p>
        </>
      )}
      {step.name === "reading" && (
        <div className="card me-card" role="status" aria-live="polite">
          <p>
            <strong>
              {progress === null || progress.phase === "loading"
                ? "Préparation du moteur de lecture…"
                : `Lecture ${mode === "farde" ? "de la photo" : "de la capture"} ${Math.min(progress.done + 1, progress.total)} sur ${progress.total}…`}
            </strong>
          </p>
          <div className="scan-bar" aria-hidden="true">
            <span style={{ width: `${progress === null ? 5 : progress.phase === "loading" ? progress.percent / 4 : 25 + ((progress.done + progress.percent / 100) / progress.total) * 75}%` }} />
          </div>
          <p className="muted small">
            {progress === null || progress.phase === "loading"
              ? "Téléchargement du moteur de lecture (environ 5 Mo, une seule fois). Mieux en wifi."
              : `Reste sur cet écran${mode === "farde" ? " : chaque photo est lue deux fois pour éviter les erreurs, compte une minute." : "."}`}
          </p>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              abortRef.current?.abort();
              setStep({ name: "pick" });
            }}
          >
            Annuler
          </button>
        </div>
      )}
      {step.name === "failed" && (
        <div className="card alert" role="alert">
          <p>
            <strong>Lecture impossible</strong>
          </p>
          <p>
            {failureMessage(step, mode)}
          </p>
          <button type="button" className="btn" onClick={() => setStep({ name: "pick" })}>
            Revoir les captures
          </button>
        </div>
      )}
      {step.name === "farde" && <FardeReview sheet={step.sheet} onRestart={restart} onSave={saveVersion} />}
      {step.name === "review" && <Review day={step.day} onRestart={restart} onSaved={(version) => {
        pages.forEach((p) => URL.revokeObjectURL(p.url));
        setPages([]);
        setStep({ name: "saved", version });
      }} />}
      {step.name === "week" && (
        <div className="card me-card">
          {step.how === "detected" && (
            <p className="small">
              <strong>C'est la liste de ta semaine :</strong> Copibus la charge comme ton planning (pas comme un nouveau service).
            </p>
          )}
          <PlanEditor
            initial={planRows(step.days, toServiceDate(new Date()))}
            intro={
              step.how === "manual"
                ? "Pour chaque jour, choisis Service (numéro et heures de Mon planning) ou Repos / congé. Copibus choisit tout seul la bonne feuille."
                : "Vérifie chaque jour et corrige si besoin avant d'enregistrer :"
            }
            onSave={saveWeek}
            onCancel={restart}
          />
        </div>
      )}
      {step.name === "weekSaved" && (
        <div className={`card ${step.result.saved > 0 ? "me-card" : "alert"}`} role="status">
          <p>
            <strong>{step.result.saved > 0 ? `Planning enregistré : ${step.result.saved} jour${step.result.saved > 1 ? "s" : ""}` : "Rien n'a été enregistré"}</strong>
          </p>
          <p>
            {step.result.saved > 0
              ? "Copibus prépare chaque journée et choisit tout seul la bonne feuille. Un jour changé ? Reprends une capture : elle remplace ces jours-là."
              : step.result.found > 0
                ? "Le téléphone refuse d'enregistrer (navigation privée ou mémoire pleine ?)."
                : "Aucun jour à garder, ou ils sont trop loin dans le passé."}
          </p>
          <a className="btn btn-big" href="#/week">
            Voir ma semaine
          </a>
          <button type="button" className="btn btn-ghost" onClick={restart}>
            Scanner autre chose
          </button>
        </div>
      )}
      {step.name === "saved" && (
        <div className="card me-card" role="status">
          <p>
            <strong>Version enregistrée</strong>
          </p>
          <p>
            Service {step.version.service}, {DAY_CODE_LABELS[step.version.dayCode]}, masque {versionDayMask(step.version)}. Copibus la
            choisira tout seul pour ce type de jour. Une version qu'elle remplace reste dans l'historique du téléphone ; tu peux aussi
            annuler maintenant.
          </p>
          <a className="btn btn-big" href="#/week">
            Voir ma semaine
          </a>
          <button type="button" className="btn btn-ghost" onClick={undo}>
            Annuler : remettre comme avant
          </button>
          <button type="button" className="btn btn-ghost" onClick={restart}>
            Scanner un autre service
          </button>
        </div>
      )}
    </section>
  );
}
