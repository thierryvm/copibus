import { useCallback, useEffect, useState } from "react";
import { getClient, hasStoredSession, useAuth } from "./authClient.ts";
import { alignBackup } from "./backup.ts";
import { exclusive } from "./exclusive.ts";
import { writeLocalVault } from "./vault.ts";
import type { VaultBlob } from "./vaultCrypto.ts";
import { deleteAccountVault, syncVault } from "./vaultSync.ts";

export type SyncNote = { tone: "ok" | "muted" | "warn"; text: string };

/** Where the account's copy stands: never "ok" before the account has answered. */
type Check = { s: "pending" } | { s: "ok"; at: Date } | { s: "none" } | { s: "failed" };

const RETRY_MS = 30_000;

const clock = (d: Date) => d.toLocaleTimeString("fr-BE", { hour: "2-digit", minute: "2-digit" });

/** Keeps the phone's copy and the account's copy together; asks when they are two different vaults. */
export function useVaultSync() {
  const auth = useAuth();
  const [check, setCheck] = useState<Check>({ s: "pending" });
  const [backupNote, setBackupNote] = useState<SyncNote | null>(null);
  const [conflict, setConflict] = useState<{ local: VaultBlob; remote: VaultBlob } | null>(null);
  const userId = auth.status === "in" && !auth.needsSecondStep ? auth.session.user.id : null;

  /** True once both copies are the same. */
  const sync = useCallback(
    async (keep?: "local" | "remote"): Promise<boolean> => {
      if (!userId) return false;
      setCheck({ s: "pending" });
      try {
        const res = await syncVault(await getClient(), userId, keep);
        setConflict(res.kind === "choose" ? { local: res.local, remote: res.remote } : null);
        setCheck(res.kind === "ok" ? { s: "ok", at: new Date() } : { s: "none" });
        return res.kind === "ok";
      } catch {
        setCheck({ s: "failed" });
        return false;
      }
    },
    [userId],
  );

  // Once signed in (second step passed), bring the phone's copy and the account's copy together.
  useEffect(() => {
    if (!userId) return;
    const t = setTimeout(() => void sync(), 0);
    return () => clearTimeout(t);
  }, [userId, sync]);

  // No answer: try again on its own, and as soon as the network is back.
  const failed = check.s === "failed";
  useEffect(() => {
    if (!failed) return;
    const again = () => void sync();
    const t = setTimeout(again, RETRY_MS);
    window.addEventListener("online", again);
    return () => {
      clearTimeout(t);
      window.removeEventListener("online", again);
    };
  }, [failed, sync]);

  /** With the vault open: the account backup must be one this vault opens (see alignBackup). */
  const align = useCallback(
    async (open: VaultBlob, key: CryptoKey) => {
      if (!userId || !(await sync())) return;
      try {
        const res = await alignBackup(await getClient(), userId, open, key);
        if (res === "rekeyed") setBackupNote({ tone: "ok", text: "Ta sauvegarde est maintenant fermée avec ce coffre : il la rouvrira sur un autre téléphone." });
        else if (res === "unreadable") setBackupNote({ tone: "warn", text: "La sauvegarde de ton compte vient d'un autre coffre : va dans Mon compte, « Sauvegarde »." });
        else setBackupNote(null);
      } catch {
        setBackupNote({ tone: "warn", text: "Sauvegarde pas encore contrôlée (pas de réseau ?). Rouvre ton coffre plus tard." });
      }
    },
    [userId, sync],
  );

  /** Erases the vault here and in the account, in one go: a round in between would bring it back. */
  const erase = useCallback(async () => {
    const sb = userId ? await getClient() : null;
    await exclusive(async () => {
      if (sb && userId) await deleteAccountVault(sb, userId);
      writeLocalVault(null);
    });
    setCheck({ s: "none" });
  }, [userId]);

  const notes: SyncNote[] = [];
  if (auth.status === "off") notes.push({ tone: "muted", text: "Sur ce téléphone seulement." });
  else if (auth.status === "out") notes.push({ tone: "warn", text: "Sur ce téléphone seulement : tu n'es pas connecté. Avec un compte, une copie chiffrée te suit sur un autre téléphone." });
  else if (auth.status === "in" && auth.needsSecondStep) notes.push({ tone: "warn", text: "Termine la double authentification (Mon compte) pour retrouver la copie de ton compte." });
  else if (auth.status === "in" && check.s === "ok") notes.push({ tone: "ok", text: `Copie chiffrée à jour dans ton compte, vérifiée à ${clock(check.at)}.` });
  else if (auth.status === "in" && check.s === "pending") notes.push({ tone: "muted", text: "Vérification de la copie dans ton compte…" });
  else if (check.s === "failed") notes.push({ tone: "warn", text: "Copie dans ton compte pas à jour (pas de réseau ?). Ton coffre reste sur ce téléphone, Copibus réessaie tout seul." });
  if (backupNote) notes.push(backupNote);

  /** Before offering a new vault: does the account already hold one? */
  const lookup: "wait" | "failed" | "second-step" | "sign-in" | "clear" =
    auth.status === "off" ? "clear"
    : auth.status === "out" ? "sign-in"
    : auth.status === "loading" ? (hasStoredSession() ? "wait" : "sign-in")
    : auth.needsSecondStep ? "second-step"
    : check.s === "pending" ? "wait"
    : check.s === "failed" ? "failed"
    : "clear";

  return { notes, conflict, sync, align, erase, lookup, signedIn: Boolean(userId) };
}
