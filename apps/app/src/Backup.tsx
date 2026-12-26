import type { Session } from "@supabase/supabase-js";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { PassField } from "./PassField.tsx";
import { useConfirm } from "./Confirm.tsx";
import { getClient } from "./authClient.ts";
import { backgroundSync, deleteBackupRow, fetchBackupRow, manualBackupMessage, matchVault, setVaultMatch, setWaiting, syncBackup, type BackupRow, type SyncOptions } from "./backup.ts";
import { announcePulled } from "./backupEvents.ts";
import { newBackupKey, openBackupKey } from "./backupCrypto.ts";
import { exclusive } from "./exclusive.ts";
import { forgetBackupKey, loadBackupKey, saveBackupKey } from "./backupKeyStore.ts";
import { BACKUP_META_KEY, ok, readMeta, writeMeta, type VaultMatch } from "./backupSnapshot.ts";
import { clearFailures, readLocalVault, recordFailure, waitBeforeTry, writeLocalVault } from "./vault.ts";
import { fetchAccountVault, syncVault } from "./vaultSync.ts";
import { WrongSecretError, unlockVault, unlockVaultWithRecovery, type VaultBlob } from "./vaultCrypto.ts";

/** A weak network can leave a request hanging: past this, say so instead of waiting forever. */
const ANSWER_MS = 25_000;
const noAnswer = () => new Promise<never>((_, reject) => setTimeout(() => reject(new Error("no answer")), ANSWER_MS));

type View =
  | { s: "loading" }
  | { s: "active"; at: number | null; error: string | null; match: VaultMatch }
  /** The account holds a backup this phone cannot open yet. */
  | { s: "restore"; row: BackupRow; vault: VaultBlob | null }
  | { s: "setup"; vault: VaultBlob | null }
  | { s: "done"; pulled: number };

function when(ms: number): string {
  return new Date(ms).toLocaleString("fr-BE", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

const ERRORS: Record<string, string> = {
  "wrong-key": "La sauvegarde a été recréée depuis un autre téléphone : retrouve-la avec ta phrase du coffre.",
  "backup too large": "Tes données sont trop volumineuses pour la sauvegarde.",
};

/** A backup is only worth something if the vault in the account opens it: said before a reinstall, not after. */
const MATCH: Record<Exclude<VaultMatch, "ok">, string> = {
  unknown: "Une vérification à faire une seule fois : ouvre ton coffre, Copibus contrôle qu'il rouvre bien cette sauvegarde.",
  old: "Cette sauvegarde est encore fermée avec ton ancien coffre : ouvre ton coffre actuel, Copibus la refermera avec lui. D'ici là, ne supprime pas l'app.",
  gone: "Ton compte n'a plus de coffre pour rouvrir cette sauvegarde : ouvre ou crée ton coffre. D'ici là, ne supprime pas l'app.",
};

/** Settings, services, planning and hours kept in the account, encrypted with the vault's passphrase (ADR 0018). */
export function BackupCard({ session }: { session: Session }) {
  const userId = session.user.id;
  const [view, setView] = useState<View>({ s: "loading" });
  const [ask, sheet] = useConfirm();
  const [code, setCode] = useState("");
  const [pass, setPass] = useState("");
  const [useCode, setUseCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The answer to the last tap on « Sauvegarder maintenant ». */
  const [answer, setAnswer] = useState<{ ok: boolean; text: string } | null>(null);
  /** The account holds a backup that no vault on hand can open: offer to start over. */
  const [unreadable, setUnreadable] = useState(false);

  /** Shows where the backup stands; true when it runs on this phone. */
  const load = useCallback(async (): Promise<boolean> => {
    try {
      const sb = await getClient();
      const [row, key] = await Promise.all([fetchBackupRow(sb, userId), loadBackupKey(userId)]);
      if (key && row) {
        const match = matchVault(row, await fetchAccountVault(sb, userId));
        setVaultMatch(match);
        const m = readMeta(window.localStorage);
        setView({ s: "active", match, at: m.lastOkAt ?? null, error: m.lastError ? (ERRORS[m.lastError] ?? "Dernière sauvegarde en échec.") : null });
        return true;
      }
      setWaiting(row !== null);
      const local = readLocalVault();
      const vault = local ?? (await fetchAccountVault(sb, userId));
      setView(row ? { s: "restore", row, vault } : { s: "setup", vault });
    } catch {
      setView({ s: "active", match: "ok", at: null, error: "Pas de réseau ? Réessaie plus tard." });
    }
    return false;
  }, [userId]);

  useEffect(() => {
    let alive = true;
    // Just signed in again: copy now rather than at the next two-minute round, and show the fresh time.
    const start = async () => {
      if (!(await load()) || !alive) return;
      await backgroundSync();
      if (alive) await load();
    };
    const t = setTimeout(() => void start(), 0);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [load]);

  async function unlock(e: FormEvent, v: Extract<View, { s: "restore" | "setup" }>) {
    e.preventDefault();
    if (!v.vault || waitBeforeTry() > 0) return;
    setBusy(true);
    setError(null);
    try {
      const open = useCode ? await unlockVaultWithRecovery(v.vault, code) : await unlockVault(v.vault, pass);
      clearFailures();
      const sb = await getClient();
      let key: CryptoKey;
      let options: SyncOptions;
      if (v.s === "restore") {
        try {
          key = await openBackupKey(open.key, v.row.blob.wrapped);
          options = { vaultId: v.vault.id, restoring: true };
        } catch {
          // The vault opened, but it is not the one that sealed this backup.
          setUnreadable(true);
          throw new Error("unreadable");
        }
      } else {
        // The backup key is wrapped by the vault's key: the vault itself must be safe in the account first,
        // or a reinstalled phone would find a backup it can never open.
        if ((await syncVault(sb, userId)).kind === "choose") throw new Error("two-vaults");
        const made = await newBackupKey(open.key);
        key = made.key;
        options = { rekey: { ...made, vaultId: v.vault.id }, restoring: true };
      }
      if (!(await saveBackupKey(userId, key))) throw new Error("storage");
      // The vault comes back with the backup, so the phone is whole again.
      if (!readLocalVault()) writeLocalVault(v.vault);
      const res = await exclusive(() => syncBackup(sb, userId, key, options));
      if (res.kind === "wrong-key") throw new Error("wrong-key");
      setVaultMatch("ok");
      setWaiting(false);
      announcePulled(res.pulled);
      setPass("");
      setCode("");
      setView({ s: "done", pulled: res.pulled });
    } catch (err) {
      if (err instanceof WrongSecretError) {
        recordFailure();
        setError(useCode ? "Code de secours incorrect." : "Phrase incorrecte.");
      } else if (err instanceof Error && err.message === "storage") setError("Ce téléphone refuse de garder la clé (navigation privée ?).");
      else if (err instanceof Error && err.message === "unreadable") setError("Cette sauvegarde a été faite avec un autre coffre : elle est illisible.");
      else if (err instanceof Error && err.message === "two-vaults") setError("Le coffre de ce téléphone et celui de ton compte sont différents : ouvre d'abord Mon coffre pour choisir lequel garder.");
      else setError("Ça n'a pas marché. Réessaie avec du réseau.");
    } finally {
      setBusy(false);
    }
  }

  async function now() {
    setBusy(true);
    setError(null);
    setAnswer(null);
    try {
      const key = await loadBackupKey(userId);
      if (!key) return void (await load());
      const sb = await getClient();
      const res = await Promise.race([exclusive(() => syncBackup(sb, userId, key)), noAnswer()]);
      if (res.kind === "wrong-key") {
        await forgetBackupKey();
        setError(ERRORS["wrong-key"] ?? null);
      } else {
        const m = readMeta(window.localStorage);
        writeMeta(window.localStorage, ok(m, m.rev, m.lastOkAt));
        setAnswer({ ok: true, text: manualBackupMessage(res, new Date()) });
      }
      await load();
    } catch {
      setAnswer({ ok: false, text: "Pas sauvegardé : ton compte n'a pas répondu. Vérifie le réseau et réessaie. Tes données restent sur ce téléphone." });
    } finally {
      setBusy(false);
    }
  }

  async function stop() {
    const yes = await ask({
      title: "Arrêter la sauvegarde ?",
      text: "La copie chiffrée est effacée de ton compte. Tes réglages restent sur ce téléphone, mais une réinstallation les perdrait.",
      ok: "Arrêter",
    });
    if (!yes) return;
    try {
      await deleteBackupRow(await getClient(), userId);
      await forgetBackupKey();
      window.localStorage.removeItem(BACKUP_META_KEY);
      await load();
    } catch {
      setError("Pas de réseau ? Réessaie plus tard.");
    }
  }

  async function startOver() {
    const yes = await ask({
      title: "Repartir de zéro ?",
      text: "La sauvegarde du compte est illisible : elle est effacée du compte, puis tu en crées une nouvelle. Ce qui est sur ce téléphone ne bouge pas.",
      ok: "Effacer et repartir",
    });
    if (!yes) return;
    try {
      await deleteBackupRow(await getClient(), userId);
      setUnreadable(false);
      setError(null);
      await load();
    } catch {
      setError("Pas de réseau ? Réessaie plus tard.");
    }
  }

  if (view.s === "loading") return <p className="muted small">Chargement…</p>;
  const wait = waitBeforeTry();

  if (view.s === "done")
    return (
      <div className="card me-card">
        <p>
          <strong>Sauvegarde active</strong>
        </p>
        <p className="small muted">{view.pulled > 0 ? "Tes données sont là. À partir de maintenant, ce que tu changes sur un appareil arrive tout seul sur les autres." : "Tes réglages sont gardés dans ton compte."}</p>
        <button type="button" className="btn" onClick={() => ((window.location.hash = "#/today"), window.location.reload())}>
          Voir mon service
        </button>
      </div>
    );

  if (view.s === "active")
    return (
      <div className="card me-card">
        {sheet}
        <p>
          <strong>{view.match === "ok" ? "Sauvegarde active" : view.match === "unknown" ? "Sauvegarde active, à vérifier" : "Sauvegarde à réparer"}</strong>
        </p>
        {view.match !== "ok" && (
          <>
            <p className="warn-text small" role="alert">
              {MATCH[view.match]}
            </p>
            <a href="#/vault" className="btn">
              Ouvrir mon coffre
            </a>
          </>
        )}
        <p className="small muted">
          Tes réglages, services, planning et heures sont gardés chiffrés dans ton compte
          {view.at ? ` (dernière copie : ${when(view.at)})` : ""}. Sur un autre téléphone ou un ordinateur, connecte-toi puis retrouve-les ici.
        </p>
        {answer && (
          <p className={answer.ok ? "small" : "warn-text small"} role={answer.ok ? "status" : "alert"}>
            <strong>{answer.text}</strong>
          </p>
        )}
        {!answer && (view.error ?? error) && (
          <p className="warn-text small" role="alert">
            {view.error ?? error}
          </p>
        )}
        <div className="duty-actions">
          <button type="button" className="btn" disabled={busy} onClick={() => void now()}>
            {busy ? "Sauvegarde…" : "Sauvegarder maintenant"}
          </button>
          <button type="button" className="btn btn-ghost danger" onClick={() => void stop()}>
            Arrêter
          </button>
        </div>
      </div>
    );

  const restoring = view.s === "restore";
  return (
    <form className="card me-card" onSubmit={(e) => void unlock(e, view)}>
      <p>
        <strong>{restoring ? "Retrouver mes données" : "Sauvegarder mes réglages"}</strong>
      </p>
      <p className="small muted">
        {restoring
          ? "Ton planning, tes services, tes heures et tes réglages sont dans ton compte, chiffrés. Donne la phrase de ton coffre : elle n'est demandée qu'une fois sur cet appareil."
          : "Réglages, voix, services, planning et heures : une copie chiffrée dans ton compte, que seule la phrase de ton coffre ouvre. Personne d'autre ne peut la lire, pas même l'éditeur."}
      </p>
      {sheet}
      {!view.vault ? (
        <>
          {restoring ? (
            <>
              <p className="small warn-text">
                Ton compte garde une sauvegarde, mais pas le coffre qui l'ouvre (il n'a jamais été copié dans le compte). Elle ne peut pas être lue.
              </p>
              <button type="button" className="btn btn-ghost danger" onClick={() => void startOver()}>
                Repartir de zéro
              </button>
            </>
          ) : (
            <p className="small">
              Il faut d'abord <a href="#/vault">créer ton coffre</a> : sa phrase protège aussi la sauvegarde.
            </p>
          )}
        </>
      ) : (
        <>
          {useCode ? (
            <label className="field">
              <span className="field-label">Code de secours (25 caractères)</span>
              <input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} />
            </label>
          ) : (
            <PassField label="Phrase du coffre" value={pass} onChange={setPass} autoComplete="current-password" />
          )}
          {error && (
            <p className="danger small" role="alert">
              {error}
            </p>
          )}
          {wait > 0 && <p className="small warn-text">Trop d'essais : attends {Math.ceil(wait / 1000)} s.</p>}
          <button type="submit" className="btn" disabled={busy || wait > 0 || (useCode ? code.trim() === "" : pass === "")}>
            {busy ? "Un instant…" : restoring ? "Retrouver" : "Activer la sauvegarde"}
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => (setUseCode(!useCode), setError(null))}>
            {useCode ? "Utiliser ma phrase" : "Phrase oubliée ? Code de secours"}
          </button>
          {restoring && unreadable && (
            <button type="button" className="btn btn-ghost danger" onClick={() => void startOver()}>
              Repartir de zéro
            </button>
          )}
        </>
      )}
    </form>
  );
}
