import { useEffect, useState } from "react";
import { useConfirm } from "./Confirm.tsx";
import { REVEAL_MS } from "./vault.ts";
import { readItems, type OpenVault, type VaultBlob, type VaultItem } from "./vaultCrypto.ts";
import { lostItems, type LostItem } from "./vaultHistory.ts";

function when(iso: string): string {
  return new Date(iso).toLocaleString("fr-BE", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function LostRow({ lost, onPutBack }: { lost: LostItem; onPutBack: () => void }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!shown) return;
    const t = setTimeout(() => setShown(false), REVEAL_MS);
    return () => clearTimeout(t);
  }, [shown]);
  return (
    <li className="vault-item">
      <div className="vault-item-head">
        <span className="vault-label">{lost.item.label}</span>
        {shown && (
          <span className="vault-value" translate="no">
            {lost.item.value}
          </span>
        )}
      </div>
      <p className="small muted">Enregistré le {when(lost.at)}</p>
      <div className="duty-actions">
        <button type="button" className="btn btn-ghost" onClick={() => setShown(!shown)}>
          {shown ? "Cacher" : "Voir"}
        </button>
        <button type="button" className="btn" onClick={onPutBack}>
          Remettre
        </button>
      </div>
    </li>
  );
}

/** Codes erased or overwritten, kept sealed in the vault itself: one tap puts one back. */
export function LostCodes({ blob, vault, onPutBack, onForget }: { blob: VaultBlob; vault: OpenVault; onPutBack: (item: VaultItem) => void; onForget: () => void }) {
  const [ask, sheet] = useConfirm();
  const [versions, setVersions] = useState<{ at: string; items: VaultItem[] }[]>([]);
  const { key, items } = vault;
  const prev = blob.prev;

  useEffect(() => {
    let alive = true;
    // One unreadable version must not hide the others.
    void Promise.all((prev ?? []).map(async (v) => ({ at: v.at, items: await readItems(key, v).catch(() => []) }))).then((list) => alive && setVersions(list));
    return () => {
      alive = false;
    };
  }, [prev, key]);

  const lost = lostItems(items, versions);
  if (lost.length === 0) return null;
  return (
    <details className="card me-card vault-settings">
      {sheet}
      <summary>Codes effacés ou modifiés ({lost.length})</summary>
      <p className="small muted">Le coffre garde tes derniers changements, chiffrés comme le reste.</p>
      <ul className="vault-list" role="list">
        {lost.map((l) => (
          <LostRow key={`${l.item.id}-${l.at}`} lost={l} onPutBack={() => onPutBack(l.item)} />
        ))}
      </ul>
      <button
        type="button"
        className="btn btn-ghost danger"
        onClick={() =>
          void ask({ title: "Oublier ces anciens codes ?", text: "Ils seront effacés pour de bon. Les codes actuels de ton coffre ne bougent pas.", ok: "Oublier" }).then((yes) => {
            if (yes) onForget();
          })
        }
      >
        Oublier ces anciens codes
      </button>
    </details>
  );
}
