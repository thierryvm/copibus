import { useEffect, useState, type ChangeEvent } from "react";
import { dutyServices, parseDutyFile, timetableDateFor, type DutyVersion } from "@copibus/core";
import { serviceDay } from "./serviceDay.ts";
import { VoiceCard } from "./VoiceCard.tsx";
import { ScreenOnCard } from "./ScreenOn.tsx";
import { GuideCard } from "./Guide.tsx";
import { planningHistoryCsv, restorePlanningHistoryCsv } from "./planning.ts";
import { planningIcs } from "./calendarExport.ts";
import { HoursCard } from "./Hours.tsx";
import { dayHours } from "./hours.ts";
import { cachedCourseMatches, dayStatus, type DayStatus } from "./dayStatus.ts";
import { AUTO_PREPARE_KEY, EVERY_STOP_KEY, SPRIMONT_DEPOT_KEY, useFlag } from "./settings.ts";
import { useMapTheme } from "./mapTheme.ts";
import { MapThemeChoice } from "./MapThemeChoice.tsx";
import {
  DUTIES_KEY,
  MAX_FILE_BYTES,
  PREPARED_PREFIX,
  REGION,
  formatYmd,
  parsePrepared,
  readStorage,
  useDuties,
  useNetwork,
  useStorageChanges,
  writeStorage,
  type Duties,
  type Network,
} from "./data.ts";
import { allCorrections, correctionsCsv, useCorrections } from "./corrections.ts";
import { accountsEnabled } from "./authClient.ts";
import { useBackupCare } from "./useBackupCare.ts";
import { readLocalVault } from "./vault.ts";
import { isEmptyVault } from "./vaultHistory.ts";
import { useUpdateReady } from "./updateNotice.ts";
import { useConfirm } from "./Confirm.tsx";
import { UpdateCard } from "./UpdateCard.tsx";

export function ImportCard({
  duties,
  imported,
  added,
  standalone,
  onChange,
}: {
  duties: Duties;
  imported: boolean;
  added: number;
  /** The import is used alone: the shipped duties are unavailable. */
  standalone: boolean;
  onChange: (raw: string | null) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [ask, sheet] = useConfirm();

  async function reset() {
    const yes = await ask({
      title: "Effacer tes services scannés ?",
      text: "Toutes les feuilles que tu as scannées ou importées partent de ce téléphone et de ta sauvegarde. Seuls les services préchargés restent.",
      ok: "Effacer mes services",
    });
    if (yes) onChange(null);
  }

  async function onFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      setError("Ce fichier est trop gros pour être un fichier de services.");
      return;
    }
    try {
      const text = await file.text();
      parseDutyFile(JSON.parse(text));
      setError(null);
      if (imported && !(await ask({ title: "Remplacer tes services ?", text: "Les feuilles que tu as scannées ou importées sont remplacées par ce fichier, ici et dans ta sauvegarde.", ok: "Remplacer" }))) return;
      onChange(text);
    } catch {
      setError("Ce fichier n'est pas un fichier de services Copibus valide. Rien n'a été importé.");
    }
  }

  return (
    <div className="card duty-import">
      {sheet}
      {duties.state === "ok" && imported && (
        <p>
          {standalone
            ? "Services préchargés indisponibles : j'utilise ton fichier seul. Il reste sur ce téléphone."
            : added > 0
            ? `Ton fichier ajoute ${added} version(s) aux services préchargés. Il reste sur ce téléphone.`
            : "Ton fichier n'ajoute rien : tous ses services sont déjà préchargés. Tu peux le retirer."}
        </p>
      )}
      {duties.state === "ok" && !imported && (
        <p className="muted">
          Services préchargés : {dutyServices(duties.versions).join(", ")}. Rien à importer. Tu peux quand même charger ton
          propre fichier.
        </p>
      )}
      {duties.state === "none" && <p className="muted">Importe ton fichier de services pour voir ton service du jour.</p>}
      {error && (
        <p role="alert">
          <strong className="danger">{error}</strong>
        </p>
      )}
      <div className="duty-actions">
        <label className="btn btn-file">
          {imported ? "Remplacer mon fichier" : "Importer mes services"}
          <input type="file" accept="application/json,.json" onChange={onFile} />
        </label>
        {imported && (
          <button type="button" className="btn btn-ghost" onClick={() => void reset()}>
            Revenir aux services préchargés
          </button>
        )}
      </div>
    </div>
  );
}

/** A switch row: label, a line of help, and the on/off control. */
function Toggle({ label, help, on, onChange }: { label: string; help: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} className="toggle-row" onClick={() => onChange(!on)}>
      <span className="toggle-text">
        <span className="toggle-label">{label}</span>
        <span className="toggle-help">{help}</span>
      </span>
      <span className={`toggle-track${on ? " is-on" : ""}`} aria-hidden="true">
        <span className="toggle-knob" />
      </span>
    </button>
  );
}

/**
 * The operator's depots. Only those with services and a known position can be
 * chosen; the others are listed so the choice is ready when their sheets come.
 */
export const DEPOT_LIST: readonly { id: string; name: string; address: string; ready: boolean }[] = [
  { id: "Banneux", name: "Banneux", address: "Place du Village 9, 4141 Louveigné", ready: true },
  { id: "Sprimont", name: "Sprimont (Florzé)", address: "Autobus Liégeois, Grand'Route 77, 4140 Sprimont", ready: true },
  { id: "Comblain", name: "Comblain-au-Pont", address: "Autobus Liégeois (ex-TCM), Rue du Vicinal 20, 4170 Comblain-au-Pont (à vérifier)", ready: false },
  { id: "Flemalle", name: "Flémalle", address: "Eurobussing Wallonie, Chemin des Moissons 11, 4400 Flémalle (à vérifier)", ready: false },
];

function DepotChoice({ current, onChoose }: { current: string; onChoose: (id: string) => void }) {
  return (
    <fieldset className="card me-card depot-list">
      <legend className="toggle-label">Je pars du dépôt de…</legend>
      {DEPOT_LIST.map((d) => (
        <label key={d.id} className={`depot-row${d.ready ? "" : " is-later"}`}>
          <input type="radio" name="depot" value={d.id} checked={current === d.id} disabled={!d.ready} onChange={() => onChoose(d.id)} />
          <span className="toggle-text">
            <span className="toggle-label">{d.name}</span>
            <span className="toggle-help">{d.ready ? d.address : `${d.address} · pas encore de services`}</span>
          </span>
        </label>
      ))}
      <p className="toggle-help">
        Prise et fin de service au dépôt choisi quand la feuille le prévoit. Tes heures de Mon planning restent celles de Banneux.
      </p>
    </fieldset>
  );
}

/** How a known version compares with the TEC timetable, on the nearest date it runs. */
export function versionStatus(version: DutyVersion, network: Network, todayYmd: string): DayStatus {
  if (network.state !== "ok") return dayStatus(version.service, network.state, null, null);
  const ymd = timetableDateFor(version, network.services, todayYmd, REGION);
  if (ymd === null) return "check";
  const matches = cachedCourseMatches(version, network.packages, ymd);
  return dayStatus(version.service, "ok", { status: "ready", version, timetableYmd: ymd }, matches);
}

/** The days kept for offline driving: "13/12 · service 201". */
export function preparedDays(keys: readonly string[]): { ymd: string; service: string; versionId: string; complete: boolean }[] {
  return keys
    .filter((k) => k.startsWith(PREPARED_PREFIX))
    .flatMap((k) => {
      const [ymd = "", service = "", versionId = ""] = k.slice(PREPARED_PREFIX.length).split(":");
      const record = parsePrepared(readStorage(k));
      return /^\d{8}$/.test(ymd) && service && record ? [{ ymd, service, versionId, complete: record.complete }] : [];
    })
    .sort((a, b) => a.ymd.localeCompare(b.ymd) || a.service.localeCompare(b.service));
}

/** "201-NT7" → "NT7": the part after the service number. */
function versionName(id: string): string {
  return id.replace(/^\d+-/, "");
}

function storageKeys(): string[] {
  try {
    return Array.from({ length: window.localStorage.length }, (_, i) => window.localStorage.key(i) ?? "");
  } catch {
    return [];
  }
}

function useStorageUse(): string | null {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void navigator.storage?.estimate?.().then((e) => {
      if (alive && e.usage !== undefined) setText(`${Math.round(e.usage / 1_000_000)} Mo gardés sur ce téléphone`);
    });
    return () => {
      alive = false;
    };
  }, []);
  return text;
}

/** The driver's planning history, kept on the phone only, downloadable as proof of hours worked. */
function readableKeys(): string[] | null {
  try {
    return Object.keys(window.localStorage);
  } catch {
    return null;
  }
}

function PlanningHistoryCard({ versions }: { versions: readonly DutyVersion[] }) {
  const [note, setNote] = useState<string | null>(null);
  const [rows, setRows] = useState<string[][] | null>(null);

  const history = () => {
    const keys = readableKeys();
    if (keys === null) {
      setNote("L'appareil refuse de lire ses données (navigation privée ?).");
      return null;
    }
    const hhmm = (m: number | null) => (m === null ? "" : `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`);
    const got = planningHistoryCsv(keys, (ymd) => {
      const h = dayHours(versions, ymd);
      return h && h.work !== null ? { work: hhmm(h.work), duty: hhmm(h.duty), source: h.source === "planning" ? "Mon planning" : "fiche du service" } : null;
    });
    if (got.days === 0) {
      setNote("Aucun planning sur cet appareil pour l'instant. Les plannings restent sur l'appareil qui les a reçus : pour les voir ici, reprends le fichier du téléphone (en bas).");
      return null;
    }
    return got;
  };

  const exportFile = async () => {
    const got = history();
    if (!got) return;
    const name = `copibus-plannings-${new Date().toISOString().slice(0, 10)}.csv`;
    const file = new File([got.csv], name, { type: "text/csv" });
    // iPhone and Android: the share sheet offers Numbers, Sheets, Fichiers, Drive, Mail… where a download is hard to open.
    // Phones only (iPhone, Android): on a computer a plain download is what people expect.
    const phone = window.matchMedia("(pointer: coarse)").matches;
    if (phone && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: "Historique de mes plannings" });
        setNote(`${got.days} jour${got.days > 1 ? "s" : ""} dans le fichier.`);
        return;
      } catch (e) {
        if (e instanceof DOMException && e.name === "AbortError") return;
      }
    }
    const url = URL.createObjectURL(file);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    // Safari (iOS) starts the download after click() returns.
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    setNote(`${got.days} jour${got.days > 1 ? "s" : ""} dans le fichier « ${name} » (dossier Téléchargements). Il s'ouvre avec Excel, Numbers ou LibreOffice.`);
  };

  const show = () => {
    if (rows) {
      setRows(null);
      return;
    }
    const got = history();
    if (!got) return;
    setNote(null);
    const lines = got.csv.replace(/^\uFEFF/, "").trim().split(/\r?\n/).slice(1);
    setRows(lines.map((l) => l.split(";").map((c) => c.replace(/^"|"$/g, ""))).reverse());
  };

  const restore = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setNote("Ce fichier est trop gros pour un historique Copibus.");
      return;
    }
    const added = restorePlanningHistoryCsv(await file.text());
    setRows(null);
    setNote(added > 0 ? `${added} ligne${added > 1 ? "s" : ""} reprise${added > 1 ? "s" : ""} sur cet appareil.` : "Rien de nouveau dans ce fichier (ou ce n'est pas un historique Copibus).");
  };

  return (
    <div className="card me-card">
      <p>
        <strong>Historique de mes plannings</strong>
      </p>
      <p className="muted small">
        Chaque planning reçu reste sur cet appareil, jour par jour ; quand un nouveau change un jour, l'ancien est gardé à côté. Utile en cas de
        désaccord sur les heures prestées. Rien ne part sur internet.
      </p>
      <div className="plan-actions">
        <button type="button" className="btn" onClick={show}>
          {rows ? "Cacher l'historique" : "Voir l'historique"}
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => void exportFile()}>
          Exporter (tableur)
        </button>
      </div>
      {rows && (
        <div className="history-table-wrap">
          <table className="history-table small">
            <thead>
              <tr>
                <th>Date</th>
                <th>Service</th>
                <th>Heures</th>
                <th>État</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className={r[6] === "actuel" ? "" : "muted"}>
                  <td>{r[0]}</td>
                  <td>{r[1]}</td>
                  <td>{r[2] && r[3] ? `${r[2]}–${r[3]}` : ""}</td>
                  <td>{r[6]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {note && (
        <p role="status" className="small">
          {note}
        </p>
      )}
      <p className="muted small">
        Exporte de temps en temps : si l'app est supprimée, le téléphone efface aussi cet historique. Pour le retrouver sur l'ordinateur : exporte
        sur le téléphone, envoie-toi le fichier (mail, iCloud Drive, Google Drive), puis ici, sur l'ordinateur, reprends-le.
      </p>
      <label className="btn btn-ghost btn-file">
        Reprendre un fichier d'historique
        <input type="file" accept=".csv,text/csv" onChange={(e) => void restore(e)} />
      </label>
    </div>
  );
}

/** The planned services, as events of the phone's own calendar (and so of its Home Screen widget). */
function CalendarExportCard({ todayYmd }: { todayYmd: string }) {
  const [note, setNote] = useState<string | null>(null);

  const exportCalendar = () => {
    // Days are read one by one: a phone that will not list its storage still gives its planning.
    const got = planningIcs(readableKeys() ?? [], todayYmd);
    if (got.events === 0) {
      setNote("Aucun service à venir sur cet appareil. Si ta semaine est chargée ailleurs (Safari ou l'app de l'écran d'accueil), touche ce bouton là où tu la vois.");
      return;
    }
    const file = new File([got.ics], "copibus-planning.ics", { type: "text/calendar" });
    const url = URL.createObjectURL(file);
    const a = document.createElement("a");
    a.href = url;
    // iPhone: without "download", Safari shows the events with « Tout ajouter » instead of saving a file.
    const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    if (!ios) a.download = file.name;
    document.body.append(a);
    a.click();
    a.remove();
    // Safari (iOS) starts the download after click() returns.
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    setNote(
      `${got.events} service${got.events > 1 ? "s" : ""} dans le fichier. Sur iPhone, touche « Tout ajouter » ; s'il part dans Fichiers, ouvre-le de là. ` +
        "Sur Android, ouvre le fichier avec Google Agenda. Refais-le après chaque nouveau planning : les jours déjà ajoutés sont remplacés.",
    );
  };

  return (
    <div className="card me-card">
      <p>
        <strong>Mon planning dans l'agenda</strong>
      </p>
      <p className="muted small">
        Ajoute tes services à venir au calendrier du téléphone : son widget d'écran d'accueil montre alors ton prochain service. Le fichier est
        fait sur l'appareil, rien ne part sur internet.
      </p>
      <button type="button" className="btn" onClick={exportCalendar}>
        Mettre dans mon agenda
      </button>
      {note && (
        <p role="status" className="small">
          {note}
        </p>
      )}
    </div>
  );
}

/** The driver's corrections of courses: how many, and a file to keep them. */
function CorrectionsCard() {
  useCorrections();
  const list = allCorrections();
  const [note, setNote] = useState<string | null>(null);
  const exportFile = async () => {
    const name = `copibus-corrections-${new Date().toISOString().slice(0, 10)}.csv`;
    const file = new File([correctionsCsv(list)], name, { type: "text/csv" });
    const phone = window.matchMedia("(pointer: coarse)").matches;
    if (phone && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: "Mes corrections Copibus" });
        setNote(`${list.length} correction${list.length > 1 ? "s" : ""} dans le fichier.`);
        return;
      } catch (e) {
        if (e instanceof DOMException && e.name === "AbortError") return;
      }
    }
    const url = URL.createObjectURL(file);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    setNote(`${list.length} correction${list.length > 1 ? "s" : ""} dans le fichier.`);
  };
  return (
    <div className="card me-card">
      <p>
        <strong>Mes corrections</strong>
      </p>
      <p className="muted small">
        {list.length === 0
          ? "Aucune pour l'instant. Une girouette, un quai ou une consigne faux sur la feuille ? Dans Aujourd'hui, ouvre l'étape et touche « Corriger »."
          : `${list.length} correction${list.length > 1 ? "s" : ""} gardée${list.length > 1 ? "s" : ""} sur ce téléphone. Les heures et les arrêts restent ceux du TEC.`}
      </p>
      {list.length > 0 && (
        <button type="button" className="btn btn-ghost" onClick={() => void exportFile()}>
          Exporter mes corrections (tableur)
        </button>
      )}
      {note && <p className="small" role="status">{note}</p>}
    </div>
  );
}

export function Me() {
  const { setRaw, duties, added, standalone, imported, importInvalid } = useDuties();
  // Days prepared in another tab show up here.
  useStorageChanges(PREPARED_PREFIX);
  const network = useNetwork();
  const [everyStop, setEveryStop] = useFlag(EVERY_STOP_KEY);
  const [mapTheme, setMapTheme] = useMapTheme();
  const [autoPrepare, setAutoPrepare] = useFlag(AUTO_PREPARE_KEY);
  const [fromSprimont, setFromSprimont] = useFlag(SPRIMONT_DEPOT_KEY);
  const [storageError, setStorageError] = useState(false);
  const used = useStorageUse();
  // The same day as on the day screen.
  const todayYmd = serviceDay(new Date());
  const prepared = preparedDays(storageKeys()).filter((p) => p.ymd >= todayYmd);
  const synth = typeof window !== "undefined" && "speechSynthesis" in window;

  function changeDuties(next: string | null) {
    setStorageError(!writeStorage(DUTIES_KEY, next));
    setRaw(next);
  }

  const updateReady = useUpdateReady();
  const backupCare = useBackupCare();
  const localVault = readLocalVault();
  const vaultEmpty = localVault !== null && isEmptyVault(localVault);
  const section = useMeSection();
  const legal = (
    <div className="card me-card">
      <p className="small">
        Horaires TEC officiels (GTFS) : ils font toujours foi.
        {network.state === "ok" && <> Version {network.source.feed_version}, du {formatYmd(network.source.feed_start)} au {formatYmd(network.source.feed_end)}.</>}
      </p>
      <p className="muted small">
        © 2026 Thierry Vm. Tous droits réservés : copie et réutilisation interdites sans accord écrit (<a href="#/privacy">détails</a>).
      </p>
      <p className="muted small">Copibus est une application indépendante, non affiliée au TEC ni à Keolis.</p>
      <p className="muted small">Horaires et arrêts : données ouvertes du TEC (GTFS). Fonds de carte : © les contributeurs OpenStreetMap.</p>
      {duties.state === "ok" && <p className="muted small">Services préchargés ou importés : {dutyServices(duties.versions).join(", ")}</p>}
    </div>
  );

  const page = ME_SECTIONS.find((m) => m.id === section);
  if (page) {
    return (
      <section aria-labelledby="me-title" className="me">
        <a href="#/me" className="back-link">
          ‹ Moi
        </a>
        <h1 id="me-title">{page.title}</h1>
        {page.id === "depot" && (
          <>
            <p className="muted me-depot">{fromSprimont ? "Dépôt de Sprimont" : "Dépôt de Banneux"} · lignes 64, 65, 265, 362, 389, 465</p>
            <DepotChoice current={fromSprimont ? "Sprimont" : "Banneux"} onChoose={(id) => setFromSprimont(id === "Sprimont")} />
          </>
        )}
        {page.id === "heures" && <HoursCard versions={duties.state === "ok" ? duties.versions : []} todayYmd={todayYmd} />}
        {page.id === "voix" && (
          <>
            <div className="card me-card">
              <Toggle
                label="Annoncer chaque arrêt"
                help="Sinon, Ève annonce seulement les étapes et le terminus."
                on={everyStop}
                onChange={setEveryStop}
              />
              <div className="toggle-row toggle-static">
                <span className="toggle-text">
                  <span className="toggle-label">Carte en conduite</span>
                  <span className="toggle-help">Auto : sombre du coucher au lever du soleil, pour ne pas être ébloui.</span>
                </span>
              </div>
              <MapThemeChoice value={mapTheme} onChange={setMapTheme} />
              {synth ? (
                <VoiceCard />
              ) : (
                <p className="muted small">Ce navigateur ne sait pas parler : pas de voix en conduite.</p>
              )}
            </div>
            <h2 className="me-title">Écran</h2>
            <ScreenOnCard />
            <p className="muted small">En mode conduite (« C'est parti »), Copibus garde l'écran allumé tout seul.</p>
          </>
        )}
        {page.id === "horsligne" && (
          <div className="card me-card">
            <Toggle
              label="Préparer tout seul"
              help="Dès que tu ouvres un jour avec du réseau, Copibus garde sa carte, ses tracés et la voix. Mieux en wifi : ça peut prendre quelques dizaines de Mo."
              on={autoPrepare}
              onChange={setAutoPrepare}
            />
            <p className="small">
              {prepared.length === 0
                ? "Aucune journée à venir n'est prête hors ligne."
                : `Prêt hors ligne : ${prepared.map((p) => `${formatYmd(p.ymd).slice(0, 5)} (${p.service}${p.versionId ? ` ${versionName(p.versionId)}` : ""}${p.complete ? "" : ", en partie"})`).join(", ")}.`}
            </p>
            {used && <p className="muted small">{used}.</p>}
          </div>
        )}
        {page.id === "donnees" && (
          <>
            {storageError && (
              <div className="card alert" role="alert">
                <p>
                  <strong>Enregistrement impossible</strong>
                </p>
                <p>Le téléphone refuse de garder ton fichier (navigation privée ?).</p>
              </div>
            )}
            <CalendarExportCard todayYmd={todayYmd} />
            <PlanningHistoryCard versions={duties.state === "ok" ? duties.versions : []} />
            <CorrectionsCard />
            <ImportCard duties={duties} imported={imported} added={added} standalone={standalone} onChange={changeDuties} />
          </>
        )}
        {page.id === "apropos" && (
          <>
            <UpdateCard />
            {legal}
          </>
        )}
      </section>
    );
  }

  return (
    <section aria-labelledby="me-title" className="me">
      <h1 id="me-title">Moi</h1>
      {/* What the badge on the Moi tab counts: seen and settled here, without looking for it. */}
      {(updateReady || backupCare) && (
        <section className="me-notices" aria-labelledby="me-notices-title">
          <h2 className="me-title" id="me-notices-title">
            À faire
          </h2>
          {updateReady && <UpdateCard />}
          {backupCare && (
            <a className="card me-link" href="#/account">
              <span className="toggle-label">{backupCare === "sign-in" ? "Reconnecte-toi à ton compte" : "Ta sauvegarde a besoin de toi"}</span>
              <span className="toggle-help">
                {backupCare === "sign-in" ? "Ce téléphone a été déconnecté : ta sauvegarde est en pause. Rien n'est perdu ici" : "Touche ici pour la remettre en ordre"}
              </span>
            </a>
          )}
        </section>
      )}
      {importInvalid && (
        <div className="card alert" role="alert">
          <p>
            <strong>Ton fichier de services est illisible</strong>
          </p>
          <p>
            Copibus utilise les services préchargés. Remplace ton fichier ou reviens aux services préchargés dans <a href="#/me?s=donnees">Mes données</a>.
          </p>
        </div>
      )}
      <GuideCard />
      <nav className="me-links" aria-label="Compte et données personnelles">
        {/* Hidden until accounts are switched on: a "coming soon" screen hurts trust (test of 2026-12-20). */}
        {accountsEnabled && (
          <a className="card me-link" href="#/account">
            <span className="toggle-label">Mon compte</span>
            {backupCare ? (
              <span className="toggle-help warn-text">{backupCare === "sign-in" ? "Déconnecté, sauvegarde en pause : touche ici" : "Ta sauvegarde a besoin de toi : touche ici"}</span>
            ) : (
              <span className="toggle-help">Connexion, passkey, double authentification, profil</span>
            )}
          </a>
        )}
        <a className="card me-link" href="#/vault">
          <span className="toggle-label">Mon coffre</span>
          {vaultEmpty ? (
            <span className="toggle-help warn-text">Vide : aucun code n'est gardé. Touche ici pour les ranger</span>
          ) : (
            <span className="toggle-help">Matricule, PIN de la carte verte, code de la pompe : chiffrés, pour toi seul</span>
          )}
        </a>
      </nav>
      <h2 className="me-title">Réglages</h2>
      <nav className="me-links" aria-label="Réglages">
        {ME_SECTIONS.filter((m) => m.id !== "apropos").map((m) => (
          <a key={m.id} className="card me-link" href={`#/me?s=${m.id}`}>
            <span className="toggle-label">{m.title}</span>
            <span className="toggle-help">{m.id === "depot" ? (fromSprimont ? "Sprimont" : "Banneux") : m.help}</span>
          </a>
        ))}
        <a className="card me-link" href="#/discover">
          <span className="toggle-label">Mes services connus</span>
          <span className="toggle-help">
            {duties.state === "ok" ? `${dutyServices(duties.versions).join(", ")} : les découvrir en simulation` : "Aucun service chargé"}
          </span>
        </a>
      </nav>
      <h2 className="me-title">Copibus</h2>
      <nav className="me-links" aria-label="À propos">
        <a className="card me-link" href="#/privacy">
          <span className="toggle-label">Vie privée</span>
          <span className="toggle-help">Ce que Copibus garde, où, et tes droits</span>
        </a>
        <a className="card me-link" href="#/me?s=apropos">
          <span className="toggle-label">À propos</span>
          <span className="toggle-help">Mise à jour, version {__BUILD_LABEL__}, mentions</span>
        </a>
      </nav>
    </section>
  );
}

type MeSection = "depot" | "heures" | "voix" | "horsligne" | "donnees" | "apropos";

/** Moi is a short menu; each entry opens its own page (#/me?s=…), so the tab never scrolls for seven screens. */
const ME_SECTIONS: readonly { id: MeSection; title: string; help: string }[] = [
  { id: "depot", title: "Mon dépôt", help: "" },
  { id: "heures", title: "Mes heures", help: "Heures prestées du mois, d'après tes plannings" },
  { id: "voix", title: "Ève, la voix et l'écran", help: "Annonces, voix, carte de nuit, écran allumé" },
  { id: "horsligne", title: "Hors ligne", help: "Préparer tout seul, journées prêtes" },
  { id: "donnees", title: "Mes données", help: "Agenda, historique des plannings, corrections, fichier de services" },
  { id: "apropos", title: "À propos", help: "" },
];

function sectionFromHash(): MeSection | null {
  const query = window.location.hash.split("?")[1] ?? "";
  const id = new URLSearchParams(query).get("s");
  return ME_SECTIONS.some((m) => m.id === id) ? (id as MeSection) : null;
}

function useMeSection(): MeSection | null {
  const [section, setSection] = useState(sectionFromHash);
  useEffect(() => {
    const onHash = () => {
      setSection(sectionFromHash());
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  return section;
}
