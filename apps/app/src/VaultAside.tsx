import { useState, type FormEvent } from "react";
import { useConfirm } from "./Confirm.tsx";
import { PassField } from "./PassField.tsx";
import { clearFailures, recordFailure, waitBeforeTry } from "./vault.ts";
import { WrongSecretError, unlockVault, unlockVaultWithRecovery, type VaultBlob, type VaultItem } from "./vaultCrypto.ts";

const day = (iso: string) => new Date(iso).toLocaleString("fr-BE", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

/** Opens an earlier vault with its own passphrase and hands its codes over to the one in use. */
function AsideRow({ old, onTake, onForget }: { old: VaultBlob; onTake: (items: VaultItem[]) => Promise<boolean>; onForget: () => void }) {
  const [secret, setSecret] = useState("");
  const [useCode, setUseCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);

  async function take(e: FormEvent) {
    e.preventDefault();
    if (busy || !secret) return;
    if (waitBeforeTry() > 0) return setNote({ tone: "warn", text: "Trop d'essais : attends un peu avant de réessayer." });
    setBusy(true);
    try {
      const { items } = useCode ? await unlockVaultWithRecovery(old, secret) : await unlockVault(old, secret);
      clearFailures();
      setSecret("");
      const n = items.length;
      if (n === 0) setNote({ tone: "ok", text: "Cet ancien coffre s'ouvre, mais il ne contient aucun code." });
      else if (await onTake(items)) setNote({ tone: "ok", text: `${n} code${n > 1 ? "s" : ""} repris dans ton coffre. Vérifie-les avant d'oublier l'ancien.` });
      else setNote({ tone: "warn", text: "Pas enregistré : ce téléphone a refusé. L'ancien coffre est toujours là." });
    } catch (err) {
      if (err instanceof WrongSecretError) recordFailure();
      setNote({ tone: "warn", text: err instanceof WrongSecretError ? "Ce n'est pas la phrase ou le code de cet ancien coffre." : "Cet ancien coffre est illisible." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="vault-item">
      <form onSubmit={(e) => void take(e)}>
        <p className="small muted">Dernier changement le {day(old.updatedAt)}</p>
        <PassField
          label={useCode ? "Code de secours de cet ancien coffre" : "Phrase de cet ancien coffre"}
          value={secret}
          onChange={setSecret}
          autoComplete="off"
        />
        {note && (
          <p className={`small vault-sync is-${note.tone}`} role="status">
            {note.text}
          </p>
        )}
        <div className="vault-settings-actions">
          <button type="submit" className="btn" disabled={busy || !secret}>
            {busy ? "Ouverture…" : "Reprendre ses codes"}
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => (setUseCode(!useCode), setSecret(""), setNote(null))}>
            {useCode ? "Utiliser sa phrase" : "Utiliser son code de secours"}
          </button>
          <button type="button" className="btn btn-ghost danger" onClick={onForget}>
            Oublier ce coffre
          </button>
        </div>
      </form>
    </li>
  );
}

/** With the vault open: the other vaults it keeps, until their codes have been taken back. */
export function AsideVaults({ blob, onTake, onForget }: { blob: VaultBlob; onTake: (items: VaultItem[]) => Promise<boolean>; onForget: (id: string) => void }) {
  const [ask, sheet] = useConfirm();
  const aside = blob.aside ?? [];
  if (aside.length === 0) return null;
  return (
    <details className="card me-card vault-settings">
      {sheet}
      <summary>Ancien coffre gardé à part ({aside.length})</summary>
      <p className="small muted">Un coffre remplacé n'est jamais jeté : il reste ici, fermé avec sa propre phrase.</p>
      <ul className="vault-list" role="list">
        {aside.map((old) => (
          <AsideRow
            key={old.id}
            old={old}
            onTake={onTake}
            onForget={() =>
              void ask({ title: "Oublier cet ancien coffre ?", text: "Il sera effacé pour de bon, avec les codes que tu n'as pas repris. Ton coffre actuel ne bouge pas.", ok: "Oublier" }).then((yes) => {
                if (yes) onForget(old.id);
              })
            }
          />
        ))}
      </ul>
    </details>
  );
}

/** With the vault closed: a way back when the passphrase known is the one of the vault set aside. */
export function AsideSwap({ blob, onSwap }: { blob: VaultBlob; onSwap: (id: string) => void }) {
  const aside = blob.aside ?? [];
  if (aside.length === 0) return null;
  return (
    <details className="card me-card vault-settings">
      <summary>Tu connais plutôt la phrase d'un ancien coffre ?</summary>
      <p className="small muted">Tu peux y revenir. Celui-ci prendra sa place à part : rien n'est perdu.</p>
      <div className="vault-settings-actions">
        {aside.map((old) => (
          <button key={old.id} type="button" className="btn btn-ghost" onClick={() => onSwap(old.id)}>
            Revenir au coffre du {day(old.updatedAt)}
          </button>
        ))}
      </div>
    </details>
  );
}
