import { useRef, useState } from "react";
import { saveFile } from "./saveFile.ts";
import { isUncopied, markCopied, readLocalVault } from "./vault.ts";
import type { VaultBlob } from "./vaultCrypto.ts";
import { isEmptyVault } from "./vaultHistory.ts";
import { MAX_FILE_BYTES, bringBack, readVaultFile, vaultFileName, vaultFileText, type BroughtBack } from "./vaultFile.ts";

const BACK: Record<BroughtBack, string> = {
  restored: "Coffre retrouvé. Ouvre-le avec ta phrase.",
  joined: "Le fichier a été réuni avec ton coffre : rien n'a été écrasé.",
  aside: "Ce fichier vient d'un autre coffre : il est gardé à part, dans « Ancien coffre ».",
};

type Note = { tone: "ok" | "warn"; text: string } | null;

/** Brings a vault back from a file kept by the driver. */
export function VaultFromFile() {
  const input = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState<Note>(null);

  async function take(file: File | undefined) {
    if (!file) return;
    try {
      const blob = file.size <= MAX_FILE_BYTES ? readVaultFile(await file.text()) : null;
      if (!blob) return setNote({ tone: "warn", text: "Ce fichier n'est pas une copie de coffre Copibus. Rien n'a changé." });
      setNote({ tone: "ok", text: BACK[bringBack(blob)] });
    } catch {
      setNote({ tone: "warn", text: "Ça n'a pas marché sur ce téléphone. Rien n'a changé, garde bien ton fichier." });
    }
  }

  return (
    <>
      <input
        ref={input}
        type="file"
        accept=".txt,.json,text/plain,application/json"
        hidden
        aria-label="Fichier de ton coffre"
        onChange={(e) => {
          void take(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <button type="button" className="btn btn-ghost" onClick={() => input.current?.click()}>
        Reprendre un fichier
      </button>
      {note && (
        <p className={`small vault-sync is-${note.tone}`} role="status">
          {note.text}
        </p>
      )}
    </>
  );
}

/** The copy the driver keeps: in the account when there is one, in a file for the others. */
export function VaultCopyCard({ blob, signedIn, accounts }: { blob: VaultBlob; signedIn: boolean; accounts: boolean }) {
  const [note, setNote] = useState<Note>(null);
  const empty = isEmptyVault(blob);
  const alone = !signedIn && !empty && isUncopied(blob);

  async function keep() {
    const now = readLocalVault() ?? blob;
    const file = new File([vaultFileText(now)], vaultFileName(), { type: "text/plain" });
    try {
      const done = await saveFile(file, "Mon coffre Copibus (chiffré)");
      if (done === "cancelled") return;
      // Signed in, only the account's answer counts: a file does not hide a copy that fails.
      if (!signedIn) markCopied(now);
      setNote({ tone: "ok", text: `Copie « ${file.name} » faite. Range-la hors de ce téléphone (iCloud, Drive, ordinateur).` });
    } catch {
      setNote({ tone: "warn", text: "Copie impossible sur ce téléphone." });
    }
  }

  const actions = (
    <div className="vault-settings-actions">
      {alone && accounts && (
        <a href="#/account" className="btn">
          Me connecter ou créer un compte
        </a>
      )}
      {!empty && (
        <button type="button" className="btn btn-ghost" onClick={() => void keep()}>
          Garder une copie en fichier
        </button>
      )}
      <VaultFromFile />
    </div>
  );

  return (
    <>
      {alone ? (
        <div className="card me-card alert">
          <p>
            <strong>Tes codes ne sont que sur ce téléphone</strong>
          </p>
          <p className="small">
            Si tu enlèves l'icône ou si tu perds le téléphone, ils disparaissent.{" "}
            {accounts ? "Avec un compte, la copie se fait toute seule. Sinon, garde un fichier." : "Garde un fichier."} Il est chiffré et s'ouvre avec ta
            phrase du coffre. Refais-en un quand tu changes un code.
          </p>
          {actions}
        </div>
      ) : (
        <details className="card me-card vault-settings">
          <summary>Copie en fichier</summary>
          <p className="small muted">
            {empty
              ? "Tu as gardé un coffre dans un fichier ? Reprends-le ici."
              : signedIn
                ? "Ton compte garde une copie. Un fichier en plus te dépanne si tu perds l'accès à ce compte. Il est chiffré et s'ouvre avec ta phrase du coffre."
                : "Ta dernière copie est à jour. Le fichier est chiffré et s'ouvre avec ta phrase du coffre."}
          </p>
          {actions}
        </details>
      )}
      {note && (
        <p className={`small vault-sync is-${note.tone}`} role="status">
          {note.text}
        </p>
      )}
    </>
  );
}
