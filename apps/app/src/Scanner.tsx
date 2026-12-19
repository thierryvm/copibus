import { useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  DAY_CODES,
  dutyServices,
  findCourseTrip,
  formatClock,
  mergeScreens,
  parseDutyFile,
  parseOmSheet,
  parseScreen,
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
} from "@copibus/core";
import { FardeReview } from "./FardeScan.tsx";
import { versionsOverlap, DAY_CODE_LABELS, DUTIES_KEY, clock, parseStored, readStorage, useDuties, useNetwork, writeStorage } from "./data.ts";
import { OcrEngineError, prefetchOcr, readPictures, type OcrProgress } from "./ocr.ts";

type Page = { id: number; file: File; url: string };

/** A day fits in a few screenshots; these bounds keep a small phone's memory safe. */
export const MAX_PAGES = 12;
export const MAX_PAGE_BYTES = 15 * 1024 * 1024;

type Step =
  | { name: "pick" }
  | { name: "reading"; progress: OcrProgress | null }
  | { name: "review"; day: ScanDay }
  | { name: "farde"; sheet: OmSheet }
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

/**
 * Adds a version to the imported file, replacing the ones it would clash with
 * (same id, or same service on the same days and day type), so Copibus never
 * ends up with two candidates. Refuses to overwrite an unreadable file.
 */
export function addToImport(raw: string | null, version: DutyVersion): string {
  const current = parseStored(raw);
  if (raw !== null && current.state !== "ok") throw new Error("stored duties file is unreadable");
  const kept = current.state === "ok" ? current.versions.filter((v) => v.id !== version.id && !versionsOverlap(v, version)) : [];
  const file = { format: "copibus-duties/1", versions: [...kept, version] };
  parseDutyFile(file);
  return JSON.stringify(file);
}

/**
 * What the driver reads when the reading fails. Only a failure while reading a
 * picture can come from the photos: the other messages never mention them.
 */
export function failureMessage(
  failure: { engine?: OcrEngineError["reason"]; picture?: number; total?: number },
  mode: "planning" | "farde",
): string {
  const what = mode === "farde" ? "photo" : "capture";
  const several = (failure.total ?? 0) > 1;
  switch (failure.engine) {
    case "offline":
      return "Pas de réseau pour télécharger le moteur de lecture (environ 5 Mo, une seule fois). Connecte-toi, en wifi de préférence, puis relance.";
    case "slow":
      return "Le réseau est trop lent pour télécharger le moteur de lecture (environ 5 Mo, une seule fois). Réessaie en wifi ; ensuite, la lecture marche même sans réseau.";
    case "blocked":
      return "Ce téléphone a refusé de lancer le moteur de lecture : ça vient de Copibus, pas de tes photos. Ferme complètement Copibus et rouvre-le pour prendre la dernière version, puis relance.";
    case "start":
      return "Le moteur de lecture n'a pas démarré. Ferme complètement Copibus, rouvre-le et relance ; tes photos n'y sont pour rien.";
    case "read":
      return several
        ? `Le téléphone a calé pendant la lecture (${what} ${failure.picture ?? "?"} sur ${failure.total}), sans doute à court de mémoire. Ferme les autres apps et relance ; si ça recommence, lis les ${what}s par petits paquets.`
        : `Le téléphone a calé pendant la lecture, sans doute à court de mémoire. Ferme les autres apps et relance.`;
    default:
      return mode === "farde"
        ? "Copibus n'a trouvé aucune course sur cette photo. Reprends la page du tableau des courses, bien à plat, nette et en entier."
        : "Copibus n'a trouvé aucune tâche. Ce sont bien des captures de « Mon planning », nettes et dans l'ordre ?";
  }
}

const KIND_LABEL: Record<string, string> = { COM: "En ligne", HLP: "À vide", break: "Coupure", end: "Fin" };

function Review({ day, onRestart, onSaved }: { day: ScanDay; onRestart: () => void; onSaved: (v: DutyVersion) => void }) {
  const { raw, setRaw, duties, bundled } = useDuties();
  const shippedFile = parseStored(bundled ?? null);
  const network = useNetwork();
  const code = splitServiceCode(day.service ?? "");
  const [service, setService] = useState(/^\d{1,4}$/.test(code.number) ? code.number : "");
  const [variant, setVariant] = useState(code.variant ?? "");
  const [days, setDays] = useState<IsoWeekday[]>(() => scanDays(day) ?? []);
  const [dayCode, setDayCode] = useState<DayCode>(() => suggestDayCode(scanDays(day) ?? []));
  const [checkYmd, setCheckYmd] = useState(() => toServiceDate(new Date()));
  const [error, setError] = useState<string | null>(null);

  const draft = service && days.length > 0 ? scanToVersion(day, service, variant.trim() || null, days, dayCode) : null;
  const shipped = shippedFile.state === "ok" && draft ? shippedFile.versions.filter((v) => (v.service === draft.service && v.id === draft.id) || versionsOverlap(v, draft)) : [];
  const compared = network.state === "ok" ? day.tasks.map((t) => compareWithTec(t, network.packages, checkYmd)) : [];
  const gaps = compared.filter((c) => c !== null && !c.ok).length;
  const checked = compared.filter((c) => c !== null).length;
  const unchecked = day.tasks.filter((t) => t.kind !== "break" && t.kind !== "end").length - checked;
  const unresolved = unresolvedTasks(day);

  function toggleDay(d: IsoWeekday) {
    setDays((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d].sort((a, b) => a - b)));
  }

  function save() {
    if (!draft || unresolved.length > 0) return;
    // Merge with the file as stored now: another tab may have saved meanwhile.
    const stored = readStorage(DUTIES_KEY);
    if (stored !== null && parseStored(stored).state !== "ok") {
      setError("Ton fichier de services est illisible : remplace-le depuis Moi avant d'enregistrer un scan, pour ne rien perdre.");
      return;
    }
    try {
      const next = addToImport(stored ?? raw, draft);
      if (!writeStorage(DUTIES_KEY, next)) {
        setError("Le téléphone refuse d'enregistrer (navigation privée ?).");
        return;
      }
      setRaw(next);
      onSaved(draft);
    } catch {
      setError("Cette lecture ne donne pas une journée valide (heures dans le désordre, pas de fin de service ?). Reprends les captures.");
    }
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
        <label className="scan-field">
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
      {shipped.length > 0 && (
        <div className="card warn-card" role="status">
          <p>
            <strong>Copibus connaît déjà cette version</strong>
          </p>
          <p>
            Les services préchargés ({shipped.map((v) => `${v.service} ${versionDayMask(v)}`).join(", ")}) restent prioritaires : cette lecture
            servira seulement à comparer. Si elle montre un écart, signale-le.
          </p>
        </div>
      )}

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
      <div className="scan-actions">
        <button type="button" className="btn btn-ghost" onClick={onRestart}>
          Reprendre les captures
        </button>
        <button type="button" className="btn" disabled={!draft || unresolved.length > 0} onClick={save}>
          Enregistrer la version
        </button>
      </div>
      <p className="muted small">
        Services déjà connus : {duties.state === "ok" ? dutyServices(duties.versions).join(", ") : "aucun"}. La version enregistrée reste sur ce
        téléphone ; les horaires TEC font toujours foi.
      </p>
    </div>
  );
}

type Mode = "farde" | "planning";

export default function Scanner() {
  const [mode, setMode] = useState<Mode>("farde");
  const { raw, setRaw } = useDuties();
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
      // The text holds whatever the picture shows: only the parsed tasks are kept.
      const day = mergeScreens(texts.map(parseScreen));
      setStep(day.tasks.length > 0 ? { name: "review", day } : { name: "failed" });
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

  function saveVersion(version: DutyVersion): string | null {
    const stored = readStorage(DUTIES_KEY);
    if (stored !== null && parseStored(stored).state !== "ok") {
      return "Ton fichier de services est illisible : remplace-le depuis Moi avant d'enregistrer, pour ne rien perdre.";
    }
    try {
      const next = addToImport(stored ?? raw, version);
      if (!writeStorage(DUTIES_KEY, next)) return "Le téléphone refuse d'enregistrer (navigation privée ?).";
      setRaw(next);
    } catch {
      return "Cette lecture ne donne pas une journée valide (heures dans le désordre ?). Corrige les heures ou reprends la photo.";
    }
    pages.forEach((p) => URL.revokeObjectURL(p.url));
    setPages([]);
    setStep({ name: "saved", version });
    return null;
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
            <button type="button" role="tab" aria-selected={mode === "farde"} className="scan-mode" onClick={() => setMode("farde")}>
              <span aria-hidden="true">📄</span> Feuille de la farde
            </button>
            <button type="button" role="tab" aria-selected={mode === "planning"} className="scan-mode" onClick={() => setMode("planning")}>
              <span aria-hidden="true">📱</span> Capture de Mon planning
            </button>
          </div>
          {mode === "farde" ? (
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
                <strong>À quoi ça sert :</strong> ajouter un service que Copibus ne connaît pas encore, à partir de l'app « Mon planning ».
              </p>
              <ol className="small">
                <li>Ouvre « Mon planning » sur le jour du service.</li>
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
                        ↑
                      </button>
                      <button type="button" className="btn btn-ghost" aria-label={`Descendre la capture ${i + 1}`} disabled={i === pages.length - 1} onClick={() => move(i, 1)}>
                        ↓
                      </button>
                      <button type="button" className="btn btn-ghost" aria-label={`Retirer la capture ${i + 1}`} onClick={() => {
                          URL.revokeObjectURL(p.url);
                          setPages((cur) => cur.filter((x) => x.id !== p.id));
                        }}>
                        ✕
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
              {engine === "ready"
                ? "✓ Moteur de lecture prêt sur ce téléphone."
                : engine === "failed"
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
      {step.name === "saved" && (
        <div className="card me-card" role="status">
          <p>
            <strong>Version enregistrée</strong>
          </p>
          <p>
            Service {step.version.service}, {DAY_CODE_LABELS[step.version.dayCode]}, masque {versionDayMask(step.version)}. Copibus la
            choisira tout seul pour ce type de jour, sauf si une version préchargée existe déjà.
          </p>
          <a className="btn btn-big" href="#/week">
            Voir ma semaine
          </a>
          <button type="button" className="btn btn-ghost" onClick={restart}>
            Scanner un autre service
          </button>
        </div>
      )}
    </section>
  );
}
