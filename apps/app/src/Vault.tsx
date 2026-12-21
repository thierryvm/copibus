import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useConfirm } from "./Confirm.tsx";
import { getClient, useAuth } from "./authClient.ts";
import { alignBackup } from "./backup.ts";
import {
  CLIPBOARD_MS,
  IDLE_LOCK_MS,
  REVEAL_MS,
  clearFailures,
  deleteAccountVault,
  fetchAccountVault,
  planSync,
  pushAccountVault,
  readLocalVault,
  recordFailure,
  waitBeforeTry,
  writeLocalVault,
} from "./vault.ts";
import {
  MIN_PASSPHRASE,
  WrongSecretError,
  changePassphrase,
  createVault,
  renewRecoveryCode,
  saveItems,
  unlockVault,
  type OpenVault,
  type VaultBlob,
  type VaultItem,
  type VaultItemKind,
} from "./vaultCrypto.ts";

const OTHER = { kind: "autre" as const, label: "", numeric: false, help: "Un autre code : digicode, casier, badge…" };

/** The usual codes of a driver, offered first. */
const PRESETS: readonly { kind: VaultItemKind; label: string; numeric: boolean; help: string }[] = [
  { kind: "matricule", label: "Matricule", numeric: true, help: "Ton numéro de membre du personnel." },
  { kind: "pin_carte", label: "PIN carte verte", numeric: true, help: "Le code de ta carte chauffeur." },
  { kind: "code_pompe", label: "Code pompe gasoil", numeric: true, help: "Le code à taper à la pompe du dépôt." },
  OTHER,
];

function newId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");
}

function secondsText(ms: number): string {
  const s = Math.ceil(ms / 1000);
  return s >= 60 ? `${Math.ceil(s / 60)} min` : `${s} s`;
}

export function PassField({ label, value, onChange, autoComplete, help }: { label: string; value: string; onChange: (v: string) => void; autoComplete: string; help?: string }) {
  const [shown, setShown] = useState(false);
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      <span className="field-row">
        <input
          type={shown ? "text" : "password"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
        />
        <button type="button" className="btn btn-ghost field-eye" aria-pressed={shown} onClick={() => setShown(!shown)}>
          {shown ? "Cacher" : "Voir"}
        </button>
      </span>
      {help && <span className="field-help">{help}</span>}
    </label>
  );
}

/** Shown once, right after creating the vault or renewing the code. */
function RecoveryCodeCard({ code, onDone }: { code: string; onDone: () => void }) {
  const [noted, setNoted] = useState(false);
  return (
    <div className="card me-card vault-recovery" role="alert">
      <p>
        <strong>Ton code de secours</strong>
      </p>
      <p className="vault-code" translate="no">
        {code}
      </p>
      <p className="small">
        Si tu oublies ta phrase du coffre, ce code est <strong>le seul moyen</strong> de l'ouvrir : personne, pas même l'éditeur de
        Copibus, ne peut lire ton coffre. Recopie-le sur papier et garde-le chez toi, pas dans ce téléphone. Il ne sera plus affiché.
      </p>
      <label className="check-row">
        <input type="checkbox" checked={noted} onChange={(e) => setNoted(e.target.checked)} />
        <span>Je l'ai recopié et rangé.</span>
      </label>
      <button type="button" className="btn" disabled={!noted} onClick={onDone}>
        Continuer
      </button>
    </div>
  );
}

function CreateVault({ onCreated }: { onCreated: (blob: VaultBlob, vault: OpenVault, code: string) => void }) {
  const [pass, setPass] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tooShort = pass.length > 0 && pass.length < MIN_PASSPHRASE;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (pass.length < MIN_PASSPHRASE) return setError(`Au moins ${MIN_PASSPHRASE} caractères : une petite phrase marche bien.`);
    if (pass !== again) return setError("Les deux phrases ne sont pas pareilles.");
    setBusy(true);
    setError(null);
    try {
      const { blob, vault, recoveryCode } = await createVault(pass);
      if (!writeLocalVault(blob)) throw new Error("storage");
      onCreated(blob, vault, recoveryCode);
    } catch {
      setError("Impossible de créer le coffre sur ce téléphone (navigation privée ?).");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card me-card" onSubmit={(e) => void submit(e)}>
      <p>
        <strong>Crée ton coffre</strong>
      </p>
      <p className="small muted">
        Matricule, PIN de la carte verte, code de la pompe… Tout est chiffré sur ce téléphone avec une phrase que toi seul connais.
      </p>
      <PassField
        label="Phrase du coffre"
        value={pass}
        onChange={setPass}
        autoComplete="new-password"
        help={tooShort ? `Encore ${MIN_PASSPHRASE - pass.length} caractère(s).` : "Exemple : « le 64 part de Banneux ». Pas ton mot de passe de compte."}
      />
      <PassField label="La même, encore une fois" value={again} onChange={setAgain} autoComplete="new-password" />
      {error && (
        <p className="danger small" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="btn" disabled={busy}>
        {busy ? "Chiffrement…" : "Créer mon coffre"}
      </button>
    </form>
  );
}

function UnlockVault({ blob, onOpen, onReplaced }: { blob: VaultBlob; onOpen: (vault: OpenVault) => void; onReplaced: (blob: VaultBlob) => void }) {
  const [pass, setPass] = useState("");
  const [mode, setMode] = useState<"pass" | "recover">("pass");
  const [code, setCode] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wait, setWait] = useState(() => waitBeforeTry());

  useEffect(() => {
    if (wait <= 0) return;
    const t = setInterval(() => setWait(waitBeforeTry()), 1000);
    return () => clearInterval(t);
  }, [wait]);

  async function open(e: FormEvent) {
    e.preventDefault();
    if (waitBeforeTry() > 0) return;
    setBusy(true);
    setError(null);
    try {
      const vault = await unlockVault(blob, pass);
      clearFailures();
      setPass("");
      onOpen(vault);
    } catch (err) {
      if (err instanceof WrongSecretError) {
        recordFailure();
        setWait(waitBeforeTry());
        setError("Phrase incorrecte.");
      } else setError("Ce coffre est illisible sur ce téléphone.");
    } finally {
      setBusy(false);
    }
  }

  async function recover(e: FormEvent) {
    e.preventDefault();
    if (waitBeforeTry() > 0) return;
    if (next.length < MIN_PASSPHRASE) return setError(`La nouvelle phrase doit avoir au moins ${MIN_PASSPHRASE} caractères.`);
    setBusy(true);
    setError(null);
    try {
      const updated = await changePassphrase(blob, { recoveryCode: code }, next);
      const vault = await unlockVault(updated, next);
      writeLocalVault(updated);
      clearFailures();
      onReplaced(updated);
      onOpen(vault);
    } catch (err) {
      if (err instanceof WrongSecretError) {
        recordFailure();
        setWait(waitBeforeTry());
        setError("Code de secours incorrect.");
      } else setError("Ça n'a pas marché. Réessaie.");
    } finally {
      setBusy(false);
    }
  }

  const blocked = wait > 0;
  return mode === "pass" ? (
    <form className="card me-card" onSubmit={(e) => void open(e)}>
      <p>
        <strong>Coffre verrouillé</strong>
      </p>
      <PassField label="Phrase du coffre" value={pass} onChange={setPass} autoComplete="current-password" />
      {error && (
        <p className="danger small" role="alert">
          {error}
        </p>
      )}
      {blocked && <p className="small warn-text">Trop d'essais : attends {secondsText(wait)}.</p>}
      <button type="submit" className="btn" disabled={busy || blocked || pass.length === 0}>
        {busy ? "Ouverture…" : "Ouvrir"}
      </button>
      <button type="button" className="btn btn-ghost" onClick={() => (setMode("recover"), setError(null))}>
        Phrase oubliée ? Code de secours
      </button>
    </form>
  ) : (
    <form className="card me-card" onSubmit={(e) => void recover(e)}>
      <p>
        <strong>Ouvrir avec le code de secours</strong>
      </p>
      <label className="field">
        <span className="field-label">Code de secours (25 caractères)</span>
        <input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} />
      </label>
      <PassField label="Nouvelle phrase du coffre" value={next} onChange={setNext} autoComplete="new-password" />
      {error && (
        <p className="danger small" role="alert">
          {error}
        </p>
      )}
      {blocked && <p className="small warn-text">Trop d'essais : attends {secondsText(wait)}.</p>}
      <button type="submit" className="btn" disabled={busy || blocked}>
        {busy ? "Vérification…" : "Changer la phrase et ouvrir"}
      </button>
      <button type="button" className="btn btn-ghost" onClick={() => (setMode("pass"), setError(null))}>
        Retour
      </button>
    </form>
  );
}

function ItemRow({ item, onEdit, onDelete }: { item: VaultItem; onEdit: () => void; onDelete: () => void }) {
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!shown) return;
    const t = setTimeout(() => setShown(false), REVEAL_MS);
    return () => clearTimeout(t);
  }, [shown]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(item.value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
      setTimeout(() => {
        // Wipe it only if it is still our value; reading may be refused, then leave it.
        void navigator.clipboard
          .readText()
          .then((t) => (t === item.value ? navigator.clipboard.writeText("") : undefined))
          .catch(() => undefined);
      }, CLIPBOARD_MS);
    } catch {
      setShown(true);
    }
  }

  return (
    <li className="vault-item">
      <div className="vault-item-head">
        <span className="vault-label">{item.label}</span>
        <span className="vault-value" translate="no" aria-live="polite">
          {shown ? item.value : "•".repeat(Math.min(8, Math.max(4, item.value.length)))}
        </span>
      </div>
      {item.note && <p className="small muted">{item.note}</p>}
      <div className="vault-actions">
        <button type="button" className="btn btn-ghost" onClick={() => setShown(!shown)}>
          {shown ? "Cacher" : "Voir"}
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => void copy()}>
          {copied ? "Copié" : "Copier"}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onEdit}>
          Modifier
        </button>
        <button type="button" className="btn btn-ghost danger" onClick={onDelete}>
          Supprimer
        </button>
      </div>
    </li>
  );
}

function ItemForm({ initial, onSave, onCancel }: { initial: VaultItem | null; onSave: (item: VaultItem) => void; onCancel: () => void }) {
  const [kind, setKind] = useState<VaultItemKind>(initial?.kind ?? "pin_carte");
  const preset = PRESETS.find((p) => p.kind === kind) ?? OTHER;
  const [label, setLabel] = useState(initial?.label ?? "");
  const [value, setValue] = useState(initial?.value ?? "");
  const [note, setNote] = useState(initial?.note ?? "");
  const finalLabel = (kind === "autre" ? label : label || preset.label).trim();

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!finalLabel || !value.trim()) return;
    const item: VaultItem = { id: initial?.id ?? newId(), kind, label: finalLabel.slice(0, 40), value: value.trim().slice(0, 200) };
    if (note.trim()) item.note = note.trim().slice(0, 200);
    onSave(item);
  }

  return (
    <form className="card me-card" onSubmit={submit}>
      <p>
        <strong>{initial ? "Modifier" : "Ajouter un code"}</strong>
      </p>
      {!initial && (
        <div className="vault-kinds" role="radiogroup" aria-label="Type de code">
          {PRESETS.map((p) => (
            <button
              key={p.kind}
              type="button"
              role="radio"
              aria-checked={kind === p.kind}
              className={`chip${kind === p.kind ? " is-on" : ""}`}
              onClick={() => (setKind(p.kind), setLabel(""))}
            >
              {p.label || "Autre"}
            </button>
          ))}
        </div>
      )}
      <p className="small muted">{preset.help}</p>
      {(kind === "autre" || initial) && (
        <label className="field">
          <span className="field-label">Nom</span>
          <input value={label || (initial ? "" : preset.label)} onChange={(e) => setLabel(e.target.value)} maxLength={40} autoComplete="off" />
        </label>
      )}
      <label className="field">
        <span className="field-label">Code</span>
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          inputMode={preset.numeric ? "numeric" : "text"}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          maxLength={200}
          className="vault-input"
        />
      </label>
      <label className="field">
        <span className="field-label">Note (facultatif)</span>
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} autoComplete="off" />
      </label>
      <div className="duty-actions">
        <button type="submit" className="btn" disabled={!finalLabel || !value.trim()}>
          Enregistrer
        </button>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Annuler
        </button>
      </div>
    </form>
  );
}

type SyncNote = { tone: "ok" | "muted" | "warn"; text: string };

/** Keeps the phone's copy and the account's copy together; asks when they are two different vaults. */
function useVaultSync(blob: VaultBlob | null, setBlob: (b: VaultBlob | null) => void) {
  const auth = useAuth();
  const [note, setNote] = useState<SyncNote | null>(null);
  const [conflict, setConflict] = useState<{ local: VaultBlob; remote: VaultBlob } | null>(null);
  const userId = auth.status === "in" && !auth.needsSecondStep ? auth.session.user.id : null;

  const sync = useCallback(
    async (local: VaultBlob | null) => {
      if (!userId) return;
      try {
        const sb = await getClient();
        const remote = await fetchAccountVault(sb, userId);
        const plan = planSync(local, remote);
        if (plan.kind === "push" && local) await pushAccountVault(sb, userId, local);
        if (plan.kind === "pull" && remote) {
          writeLocalVault(remote);
          setBlob(remote);
        }
        if (plan.kind === "choose") return setConflict({ local: plan.local, remote: plan.remote });
        setNote(local || remote ? { tone: "ok", text: "Copie chiffrée gardée dans ton compte." } : null);
      } catch {
        setNote({ tone: "warn", text: "Copie dans ton compte pas à jour (pas de réseau ?). Ton coffre reste sur ce téléphone." });
      }
    },
    [userId, setBlob],
  );

  // Once signed in (second step passed), bring the phone's copy and the account's copy together.
  useEffect(() => {
    if (!userId) return;
    const t = setTimeout(() => void sync(readLocalVault()), 0);
    return () => clearTimeout(t);
  }, [userId, sync]);

  const shown: SyncNote | null =
    auth.status === "off"
      ? { tone: "muted", text: "Sur ce téléphone seulement." }
      : auth.status === "out"
      ? { tone: "muted", text: "Sur ce téléphone seulement. Avec un compte, une copie chiffrée te suit sur un autre téléphone." }
      : auth.status === "in" && auth.needsSecondStep
        ? { tone: "warn", text: "Termine la double authentification (Mon compte) pour retrouver la copie de ton compte." }
        : note;

  async function choose(keep: "local" | "remote") {
    if (!conflict || !userId) return;
    const sb = await getClient();
    if (keep === "local") await pushAccountVault(sb, userId, conflict.local);
    else {
      writeLocalVault(conflict.remote);
      setBlob(conflict.remote);
    }
    setConflict(null);
    setNote({ tone: "ok", text: "Copie chiffrée gardée dans ton compte." });
  }

  /** With the vault open: the account backup must be one this vault opens (see alignBackup). */
  const align = useCallback(
    async (open: VaultBlob, key: CryptoKey) => {
      if (!userId) return;
      await sync(open);
      try {
        const res = await alignBackup(await getClient(), userId, open, key);
        if (res === "rekeyed") setNote({ tone: "ok", text: "Ta sauvegarde est maintenant fermée avec ce coffre : il la rouvrira sur un autre téléphone." });
        if (res === "unreadable") setNote({ tone: "warn", text: "La sauvegarde de ton compte vient d'un autre coffre : va dans Mon compte, « Sauvegarde »." });
      } catch {
        setNote({ tone: "warn", text: "Sauvegarde pas encore contrôlée (pas de réseau ?). Rouvre ton coffre plus tard." });
      }
    },
    [userId, sync],
  );

  /** Erasing the vault erases the account's copy too, or the next sync would bring it back. */
  async function erase() {
    if (!userId) return;
    await deleteAccountVault(await getClient(), userId);
  }

  return { note: shown, conflict, choose, push: sync, align, erase, signedIn: Boolean(userId) };
}

export function Vault() {
  const [ask, confirmSheet] = useConfirm();
  const [blob, setBlob] = useState<VaultBlob | null>(() => readLocalVault());
  const [vault, setVault] = useState<OpenVault | null>(null);
  const [recovery, setRecovery] = useState<string | null>(null);
  const [editing, setEditing] = useState<VaultItem | "new" | null>(null);
  const [settings, setSettings] = useState<"none" | "pass" | "code" | "delete">("none");
  const [error, setError] = useState<string | null>(null);
  const { note, conflict, choose, push, align, erase, signedIn } = useVaultSync(blob, setBlob);
  const lastTouch = useRef(0);

  const lock = useCallback(() => {
    setVault(null);
    setEditing(null);
    setSettings("none");
  }, []);

  // Closed when the app leaves the screen, and after a few idle minutes.
  useEffect(() => {
    if (!vault) return;
    const onHide = () => document.visibilityState === "hidden" && lock();
    const touch = () => (lastTouch.current = Date.now());
    const idle = setInterval(() => Date.now() - lastTouch.current > IDLE_LOCK_MS && lock(), 5000);
    touch();
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pointerdown", touch);
    window.addEventListener("keydown", touch);
    return () => {
      clearInterval(idle);
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pointerdown", touch);
      window.removeEventListener("keydown", touch);
    };
  }, [vault, lock]);

  // Once per opening (and once two vaults have been told apart): a later save keeps the same key.
  const openKey = vault?.key;
  const latest = useRef(blob);
  useEffect(() => {
    latest.current = blob;
  }, [blob]);
  useEffect(() => {
    if (!openKey || conflict || !signedIn) return;
    const t = setTimeout(() => {
      if (latest.current) void align(latest.current, openKey);
    }, 0);
    return () => clearTimeout(t);
  }, [openKey, conflict, signedIn, align]);

  async function store(items: VaultItem[]) {
    if (!blob || !vault) return;
    try {
      const next = await saveItems(blob, vault, items);
      if (!writeLocalVault(next)) throw new Error("storage");
      setBlob(next);
      setVault({ ...vault, items });
      setError(null);
      void push(next);
    } catch {
      setError("Enregistrement impossible sur ce téléphone.");
    }
  }

  return (
    <section aria-labelledby="vault-title" className="me">
      {confirmSheet}
      <a href="#/me" className="back-link">
        ‹ Moi
      </a>
      <h1 id="vault-title">Mon coffre</h1>
      <p className="muted small">
        Chiffré sur ce téléphone (AES-256). Personne d'autre ne peut le lire : ni Copibus, ni l'hébergeur, ni un collègue. Ève ne le lit jamais à voix haute.
      </p>

      {conflict && (
        <div className="card me-card alert" role="alert">
          <p>
            <strong>Deux coffres différents</strong>
          </p>
          <p className="small">
            Ce téléphone a un coffre (modifié le {new Date(conflict.local.updatedAt).toLocaleString("fr-BE")}) et ton compte en a un autre (modifié le{" "}
            {new Date(conflict.remote.updatedAt).toLocaleString("fr-BE")}). Lequel garder ? L'autre sera remplacé.
          </p>
          <div className="duty-actions">
            <button type="button" className="btn" onClick={() => (lock(), void choose("remote"))}>
              Celui du compte
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => void choose("local")}>
              Celui de ce téléphone
            </button>
          </div>
        </div>
      )}

      {recovery ? (
        <RecoveryCodeCard code={recovery} onDone={() => setRecovery(null)} />
      ) : !blob ? (
        <CreateVault
          onCreated={(b, v, code) => {
            setBlob(b);
            setVault(v);
            setRecovery(code);
          }}
        />
      ) : !vault ? (
        <UnlockVault blob={blob} onOpen={setVault} onReplaced={(b) => (setBlob(b), void push(b))} />
      ) : editing ? (
        <ItemForm
          initial={editing === "new" ? null : editing}
          onCancel={() => setEditing(null)}
          onSave={(item) => {
            const exists = vault.items.some((i) => i.id === item.id);
            void store(exists ? vault.items.map((i) => (i.id === item.id ? item : i)) : [...vault.items, item]);
            setEditing(null);
          }}
        />
      ) : (
        <>
          {vault.items.length === 0 ? (
            <div className="card me-card">
              <p className="small">Ton coffre est vide. Ajoute ton matricule, le PIN de ta carte verte, le code de la pompe…</p>
            </div>
          ) : (
            <ul className="vault-list" role="list">
              {vault.items.map((item) => (
                <ItemRow
                  key={item.id}
                  item={item}
                  onEdit={() => setEditing(item)}
                  onDelete={() => {
                    void ask({ title: `Supprimer « ${item.label} » ?`, text: "Il sera retiré du coffre sur ce téléphone.", ok: "Supprimer" }).then((yes) => {
                      if (yes) void store(vault.items.filter((i) => i.id !== item.id));
                    });
                  }}
                />
              ))}
            </ul>
          )}
          {error && (
            <p className="danger small" role="alert">
              {error}
            </p>
          )}
          <div className="duty-actions">
            <button type="button" className="btn" onClick={() => setEditing("new")}>
              Ajouter un code
            </button>
            <button type="button" className="btn btn-ghost" onClick={lock}>
              Verrouiller
            </button>
          </div>
          <VaultSettings
            blob={blob}
            mode={settings}
            setMode={setSettings}
            onBlob={(b, code) => {
              writeLocalVault(b);
              setBlob(b);
              void push(b);
              if (code) setRecovery(code);
            }}
            signedIn={signedIn}
            onDeleted={async () => {
              await erase();
              writeLocalVault(null);
              setBlob(null);
              lock();
            }}
          />
        </>
      )}
      {note && <p className={`small vault-sync is-${note.tone}`}>{note.text}</p>}
    </section>
  );
}

function VaultSettings({
  blob,
  mode,
  setMode,
  onBlob,
  onDeleted,
  signedIn,
}: {
  blob: VaultBlob;
  mode: "none" | "pass" | "code" | "delete";
  setMode: (m: "none" | "pass" | "code" | "delete") => void;
  onBlob: (b: VaultBlob, recoveryCode?: string) => void;
  onDeleted: () => Promise<void>;
  signedIn: boolean;
}) {
  const [old, setOld] = useState("");
  const [next, setNext] = useState("");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reset = (m: typeof mode) => (setMode(m), setOld(""), setNext(""), setTyped(""), setError(null));

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await task();
      reset("none");
    } catch (err) {
      setError(err instanceof WrongSecretError ? "Phrase actuelle incorrecte." : "Ça n'a pas marché.");
    } finally {
      setBusy(false);
    }
  }

  if (mode === "none")
    return (
      <details className="card me-card vault-settings">
        <summary>Réglages du coffre</summary>
        <div className="vault-settings-actions">
          <button type="button" className="btn btn-ghost" onClick={() => reset("pass")}>
            Changer la phrase du coffre
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => reset("code")}>
            Nouveau code de secours
          </button>
          <button type="button" className="btn btn-ghost danger" onClick={() => reset("delete")}>
            Effacer le coffre
          </button>
        </div>
      </details>
    );

  return (
    <form
      className="card me-card"
      onSubmit={(e) => {
        e.preventDefault();
        if (mode === "pass") {
          if (next.length < MIN_PASSPHRASE) return setError(`Au moins ${MIN_PASSPHRASE} caractères.`);
          void run(async () => onBlob(await changePassphrase(blob, { passphrase: old }, next)));
        } else if (mode === "code") {
          void run(async () => {
            const r = await renewRecoveryCode(blob, old);
            onBlob(r.blob, r.recoveryCode);
          });
        } else if (typed.trim().toUpperCase() === "EFFACER") {
          void run(async () => {
            await unlockVault(blob, old);
            await onDeleted();
          });
        } else setError("Tape EFFACER pour confirmer.");
      }}
    >
      <p>
        <strong>{mode === "pass" ? "Changer la phrase du coffre" : mode === "code" ? "Nouveau code de secours" : "Effacer le coffre"}</strong>
      </p>
      {mode === "delete" && signedIn && (
        <p className="small danger">
          Ta sauvegarde (planning, heures, services, réglages) ne pourra plus être rouverte sur un autre téléphone tant que tu n'auras pas créé un
          nouveau coffre ici. Ne supprime pas l'app entre-temps.
        </p>
      )}
      {mode === "delete" && <p className="small danger">{signedIn ? "Tous tes codes seront perdus, sur ce téléphone et dans ton compte." : "Tous les codes de ce téléphone seront perdus."}</p>}
      <PassField label="Phrase actuelle" value={old} onChange={setOld} autoComplete="current-password" />
      {mode === "pass" && <PassField label="Nouvelle phrase" value={next} onChange={setNext} autoComplete="new-password" />}
      {mode === "delete" && (
        <label className="field">
          <span className="field-label">Tape EFFACER</span>
          <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
        </label>
      )}
      {error && (
        <p className="danger small" role="alert">
          {error}
        </p>
      )}
      <div className="duty-actions">
        <button type="submit" className="btn" disabled={busy || old.length === 0}>
          {busy ? "Un instant…" : "Valider"}
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => reset("none")}>
          Annuler
        </button>
      </div>
    </form>
  );
}

export default Vault;
