import { useEffect, useState, type ChangeEvent } from "react";
import { dutyServices, parseDutyFile, previousServiceDate, timetableDateFor, versionDayMask, toServiceDate, type DutyVersion } from "@copibus/core";
import { NIGHT_END_HOUR } from "./useToday.ts";
import { pickFrenchVoice, sayNow } from "./Mascot.tsx";
import { ScreenOnCard } from "./ScreenOn.tsx";
import { planningHistoryCsv } from "./planning.ts";
import { versionLabel } from "./ServiceCard.tsx";
import { DAY_STATUS_LABELS, cachedCourseMatches, dayStatus, type DayStatus } from "./dayStatus.ts";
import { AUTO_PREPARE_KEY, EVERY_STOP_KEY, NIGHT_KEY, SPRIMONT_DEPOT_KEY, useFlag } from "./settings.ts";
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
      onChange(text);
    } catch {
      setError("Ce fichier n'est pas un fichier de services Copibus valide. Rien n'a été importé.");
    }
  }

  return (
    <div className="card duty-import">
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
          <button type="button" className="btn btn-ghost" onClick={() => onChange(null)}>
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
function versionStatus(version: DutyVersion, network: Network, todayYmd: string): DayStatus {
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

function useVoiceName(): string | null {
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    const synth = window.speechSynthesis as SpeechSynthesis | undefined;
    if (!synth) return;
    const read = () => setName(pickFrenchVoice(synth)?.name ?? null);
    read();
    synth.addEventListener("voiceschanged", read);
    return () => synth.removeEventListener("voiceschanged", read);
  }, []);
  return name;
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
function PlanningHistoryCard() {
  const [note, setNote] = useState<string | null>(null);
  const download = () => {
    let keys: string[];
    try {
      keys = Object.keys(window.localStorage);
    } catch {
      setNote("Le téléphone refuse de lire ses données (navigation privée ?).");
      return;
    }
    const { csv, days } = planningHistoryCsv(keys);
    if (days === 0) {
      setNote("Aucun planning reçu sur ce téléphone pour l'instant.");
      return;
    }
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `copibus-plannings-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.append(a);
    a.click();
    a.remove();
    // Safari (iOS) starts the download after click() returns.
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    setNote(`${days} jour${days > 1 ? "s" : ""} dans le fichier. Range-le dans Fichiers ou iCloud Drive.`);
  };
  return (
    <div className="card me-card">
      <p>
        <strong>Historique de mes plannings</strong>
      </p>
      <p className="muted small">
        Chaque planning reçu reste sur ce téléphone, jour par jour ; quand un nouveau change un jour, l'ancien est gardé à côté. Utile en cas de
        désaccord sur les heures prestées. Rien ne part sur internet.
      </p>
      <button type="button" className="btn" onClick={download}>
        Télécharger le fichier (tableur)
      </button>
      <p className="muted small">Fais-le de temps en temps : si l'app est supprimée, le téléphone efface aussi cet historique.</p>
      {note && (
        <p role="status" className="small">
          {note}
        </p>
      )}
    </div>
  );
}

export function Me() {
  const { setRaw, duties, added, standalone, imported, importInvalid } = useDuties();
  // Days prepared in another tab show up here.
  useStorageChanges(PREPARED_PREFIX);
  const network = useNetwork();
  const [everyStop, setEveryStop] = useFlag(EVERY_STOP_KEY);
  const [night, setNight] = useFlag(NIGHT_KEY);
  const [autoPrepare, setAutoPrepare] = useFlag(AUTO_PREPARE_KEY);
  const [fromSprimont, setFromSprimont] = useFlag(SPRIMONT_DEPOT_KEY);
  const [storageError, setStorageError] = useState(false);
  const voice = useVoiceName();
  const used = useStorageUse();
  // The service day under way: before 03:00 it is still yesterday's, as on the day screen.
  const now = new Date();
  const todayYmd = now.getHours() < NIGHT_END_HOUR ? previousServiceDate(toServiceDate(now)) : toServiceDate(now);
  const prepared = preparedDays(storageKeys()).filter((p) => p.ymd >= todayYmd);
  const synth = typeof window !== "undefined" && "speechSynthesis" in window;

  function changeDuties(next: string | null) {
    setStorageError(!writeStorage(DUTIES_KEY, next));
    setRaw(next);
  }

  return (
    <section aria-labelledby="me-title" className="me">
      <h1 id="me-title">Moi</h1>
      <p className="muted me-depot">{fromSprimont ? "Dépôt de Sprimont" : "Dépôt de Banneux"} · lignes 64, 65, 265, 362, 389, 465</p>
      <DepotChoice current={fromSprimont ? "Sprimont" : "Banneux"} onChoose={(id) => setFromSprimont(id === "Sprimont")} />

      <h2 className="me-title">Mes services connus</h2>
      {duties.state === "ok" ? (
        <ul className="me-list" role="list">
          {[...duties.versions].sort((a, b) => a.service.localeCompare(b.service)).map((v) => {
            const status = versionStatus(v, network, todayYmd);
            return (
              <li key={v.id} className="me-row">
                <span className="wk-svc">{v.service}</span>
                <span className="me-row-text">
                  <span>{v.date ? `Le ${formatYmd(v.date)}` : versionLabel(v)}</span>
                  <span className="mask-text">{versionDayMask(v)}</span>
                </span>
                <span className={`pill pill-${status}`}>{DAY_STATUS_LABELS[status]}</span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="muted">Aucun service chargé.</p>
      )}
      <p className="muted small">
        Une version manque ? Photographie la feuille au dépôt : chaque type de jour (semaine, mercredi, dimanche, vacances) a sa propre
        version, Copibus n'en devine jamais.
      </p>

      <h2 className="me-title">Ève et la voix</h2>
      <div className="card me-card">
        <Toggle
          label="Annoncer chaque arrêt"
          help="Sinon, Ève annonce seulement les étapes et le terminus."
          on={everyStop}
          onChange={setEveryStop}
        />
        <Toggle label="Carte de nuit" help="Carte plus sombre en mode conduite." on={night} onChange={setNight} />
        {synth ? (
          <div className="me-voice">
            <p className="small">
              Voix utilisée : <strong>{voice ?? "voix française du téléphone"}</strong>
            </p>
            <button type="button" className="btn btn-ghost" onClick={() => sayNow("Bonjour, ici Ève. Prochain arrêt : Louveigné Tilleul.")}>
              Essayer la voix
            </button>
          </div>
        ) : (
          <p className="muted small">Ce navigateur ne sait pas parler : pas de voix en conduite.</p>
        )}
      </div>

      <h2 className="me-title">Écran</h2>
      <ScreenOnCard />
      <p className="muted small">En mode conduite (« C'est parti »), Copibus garde l'écran allumé tout seul.</p>

      <h2 className="me-title">Hors ligne</h2>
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

      <h2 className="me-title">Données</h2>
      {importInvalid && (
        <div className="card alert" role="alert">
          <p>
            <strong>Ton fichier de services est illisible</strong>
          </p>
          <p>Copibus utilise les services préchargés. Remplace ton fichier ou reviens aux services préchargés ci-dessous.</p>
        </div>
      )}
      {storageError && (
        <div className="card alert" role="alert">
          <p>
            <strong>Enregistrement impossible</strong>
          </p>
          <p>Le téléphone refuse de garder ton fichier (navigation privée ?).</p>
        </div>
      )}
      <PlanningHistoryCard />
      <ImportCard duties={duties} imported={imported} added={added} standalone={standalone} onChange={changeDuties} />
      <div className="card me-card">
        <p className="small">
          Horaires TEC officiels (GTFS) : ils font toujours foi.
          {network.state === "ok" && <> Version {network.source.feed_version}, du {formatYmd(network.source.feed_start)} au {formatYmd(network.source.feed_end)}.</>}
        </p>
        <p className="muted small">Copibus est une application indépendante, non affiliée au TEC ni à Keolis.</p>
        <p className="muted small">Horaires et arrêts : données ouvertes du TEC (GTFS). Fonds de carte : © les contributeurs OpenStreetMap.</p>
        <p className="muted small">
          Version {__APP_VERSION__}
          {duties.state === "ok" && <> · services {dutyServices(duties.versions).join(", ")}</>}
        </p>
      </div>
    </section>
  );
}
