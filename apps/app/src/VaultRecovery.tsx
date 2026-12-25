import { useState, type FormEvent } from "react";
import { normalizeRecoveryCode } from "./vaultCrypto.ts";

const LAST = 5;

/** Shown once, right after creating the vault or renewing the code. The last group typed back proves it is on paper. */
export function RecoveryCodeCard({ code, onDone }: { code: string; onDone: () => void }) {
  const [typed, setTyped] = useState("");
  const [wrong, setWrong] = useState(false);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (normalizeRecoveryCode(typed) === normalizeRecoveryCode(code).slice(-LAST)) onDone();
    else setWrong(true);
  }

  return (
    <form className="card me-card vault-recovery" onSubmit={submit}>
      <p role="alert">
        <strong>Ton code de secours</strong>
      </p>
      <p className="vault-code" translate="no">
        {code}
      </p>
      <p className="small">
        Si tu oublies ta phrase du coffre, ce code est <strong>le seul moyen</strong> de l'ouvrir : personne, pas même l'éditeur de
        Copibus, ne peut lire ton coffre. Recopie-le sur papier et garde-le chez toi, pas dans ce téléphone. Il ne sera plus affiché.
      </p>
      <label className="field">
        <span className="field-label">Relis ton papier : les {LAST} derniers caractères</span>
        <input
          value={typed}
          onChange={(e) => (setTyped(e.target.value), setWrong(false))}
          autoComplete="off"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          maxLength={8}
          className="vault-input"
        />
      </label>
      {wrong && (
        <p className="danger small" role="alert">
          Ce n'est pas la fin du code affiché. Vérifie ce que tu as écrit sur ton papier.
        </p>
      )}
      <button type="submit" className="btn" disabled={typed.trim().length < LAST}>
        C'est sur papier, continuer
      </button>
    </form>
  );
}
