import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { accountsEnabled } from "./authClient.ts";
import { useConfirm } from "./Confirm.tsx";
import { PassField } from "./PassField.tsx";
import {
  CLIPBOARD_MS,
  IDLE_LOCK_MS,
  REVEAL_MS,
  VAULT_EVENT,
  clearFailures,
  isRecoveryPending,
  readLocalVault,
  recordFailure,
  setRecoveryPending,
  waitBeforeTry,
  writeLocalVault,
} from "./vault.ts";
import {
  MIN_PASSPHRASE,
  WrongSecretError,
  changePassphrase,
  createVault,
  readItems,
  renewRecoveryCode,
  saveItems,
  unlockVault,
  type OpenVault,
  type VaultBlob,
  type VaultItem,
  type VaultItemKind,
} from "./vaultCrypto.ts";
import { AsideSwap, AsideVaults } from "./VaultAside.tsx";
import { VaultCopyCard, VaultFromFile } from "./VaultFile.tsx";
import { forgetAside, forgetVersions, isEmptyVault, putBack, swapAside, takeCodes } from "./vaultHistory.ts";
import { LostCodes } from "./VaultLost.tsx";
import { RecoveryCodeCard } from "./VaultRecovery.tsx";
import { useVaultSync } from "./useVaultSync.ts";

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

/** A change of phrase or recovery code takes a moment: the codes saved meanwhile are kept. */
function withLatestCodes(changed: VaultBlob): VaultBlob {
  const now = readLocalVault();
  if (!now || now.id !== changed.id) return changed;
  const next: VaultBlob = { ...changed, data: now.data };
  if (now.prev) next.prev = now.prev;
  if (now.aside) next.aside = now.aside;
  if (now.gone) next.gone = now.gone;
  if (now.updatedAt > next.updatedAt) next.updatedAt = now.updatedAt;
  return next;
}

function secondsText(ms: number): string {
  const s = Math.ceil(ms / 1000);
  return s >= 60 ? `${Math.ceil(s / 60)} min` : `${s} s`;
}

function CreateVault({ signInFirst, onCreated }: { signInFirst: boolean; onCreated: (blob: VaultBlob, vault: OpenVault, code: string) => void }) {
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
      // The account's copy came back meanwhile: it is on screen now, never written over.
      if (readLocalVault()) return;
      if (!writeLocalVault(blob)) throw new Error("storage");
      setRecoveryPending(blob.id);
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
      {signInFirst && (
        <p className="small warn-text">
          Tu avais déjà un coffre dans ton compte ? N'en crée pas un nouveau : <a href="#/account">connecte-toi d'abord</a>, il reviendra ici.
        </p>
      )}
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
      const updated = withLatestCodes(await changePassphrase(blob, { recoveryCode: code }, next));
      const vault = await unlockVault(updated, next);
      if (!writeLocalVault(updated)) throw new Error("storage");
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

function ItemForm({ initial, onSave, onCancel }: { initial: VaultItem | null; onSave: (item: VaultItem) => Promise<boolean>; onCancel: () => void }) {
  const [kind, setKind] = useState<VaultItemKind>(initial?.kind ?? "pin_carte");
  const preset = PRESETS.find((p) => p.kind === kind) ?? OTHER;
  const [label, setLabel] = useState(initial?.label ?? "");
  const [value, setValue] = useState(initial?.value ?? "");
  const [note, setNote] = useState(initial?.note ?? "");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const finalLabel = (kind === "autre" ? label : label || preset.label).trim();

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || !finalLabel || !value.trim()) return;
    const item: VaultItem = { id: initial?.id ?? newId(), kind, label: finalLabel.slice(0, 40), value: value.trim().slice(0, 200) };
    if (note.trim()) item.note = note.trim().slice(0, 200);
    // The form stays, with what was typed, until the code is really saved.
    setBusy(true);
    setFailed(!(await onSave(item)));
    setBusy(false);
  }

  return (
    <form className="card me-card" onSubmit={(e) => void submit(e)}>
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
      {failed && (
        <p className="danger small" role="alert">
          Pas enregistré : ce téléphone a refusé. Garde ton code sous la main et réessaie.
        </p>
      )}
      <div className="duty-actions">
        <button type="submit" className="btn" disabled={busy || !finalLabel || !value.trim()}>
          Enregistrer
        </button>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Annuler
        </button>
      </div>
    </form>
  );
}

export function Vault() {
  const [ask, confirmSheet] = useConfirm();
  const [blob, setBlob] = useState<VaultBlob | null>(() => readLocalVault());
  const [vault, setVault] = useState<OpenVault | null>(null);
  const [recovery, setRecovery] = useState<string | null>(null);
  const [editing, setEditing] = useState<VaultItem | "new" | null>(null);
  const [settings, setSettings] = useState<"none" | "pass" | "code" | "delete">("none");
  const [error, setError] = useState<string | null>(null);
  const { notes, conflict, sync, align, erase, lookup, signedIn } = useVaultSync();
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

  // Any change of the phone's copy, by this screen or by the background round, shows here at once.
  useEffect(() => {
    const onChange = () => {
      const now = readLocalVault();
      setBlob(now);
      if (!openKey) return;
      if (!now) return lock();
      readItems(openKey, now).then(
        (items) => {
          if (readLocalVault()?.data.ct === now.data.ct) setVault((v) => (v && v.key === openKey ? { ...v, items } : v));
        },
        // Another vault took its place: this key does not open it.
        () => lock(),
      );
    };
    window.addEventListener(VAULT_EVENT, onChange);
    return () => window.removeEventListener(VAULT_EVENT, onChange);
  }, [openKey, lock]);

  /** Changes the codes as they are on the phone at this instant, never as this screen remembers them. */
  async function store(change: (items: VaultItem[]) => VaultItem[]): Promise<boolean> {
    if (!openKey) return false;
    try {
      for (;;) {
        const base = readLocalVault();
        if (!base) throw new Error("vault gone");
        const next = await saveItems(base, { key: openKey }, change(await readItems(openKey, base)));
        // A newer copy arrived while sealing: start again from it.
        if (readLocalVault()?.data.ct !== base.data.ct) continue;
        if (!writeLocalVault(next)) throw new Error("storage");
        break;
      }
      setError(null);
      void sync();
      return true;
    } catch {
      setError("Enregistrement impossible sur ce téléphone.");
      return false;
    }
  }

  /** The vault not chosen is not lost: it stays aside in the one kept (see vaultAside.ts). */
  async function choose(keep: "local" | "remote") {
    if (!conflict) return;
    if (keep === "remote") lock();
    await sync(keep);
  }

  /** Any change of the vault that needs no key: made on the phone's copy of this instant, then sent. */
  function change(next: (now: VaultBlob) => VaultBlob | null) {
    const now = readLocalVault();
    const changed = now && next(now);
    if (!changed) return;
    if (writeLocalVault(changed)) void sync();
    else setError("Enregistrement impossible sur ce téléphone.");
  }

  // Not told "only on this phone" while the account is still being asked.
  const covered = signedIn || lookup === "wait" || lookup === "second-step";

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
            Ce téléphone a un coffre ({isEmptyVault(conflict.local) ? "vide" : "avec des codes"}, modifié le{" "}
            {new Date(conflict.local.updatedAt).toLocaleString("fr-BE")}) et ton compte en a un autre ({isEmptyVault(conflict.remote) ? "vide" : "avec des codes"},
            modifié le {new Date(conflict.remote.updatedAt).toLocaleString("fr-BE")}). Lequel utiliser ? L'autre sera
            gardé à part, dans « Ancien coffre » : rien n'est perdu.
          </p>
          <div className="duty-actions">
            <button type="button" className="btn" onClick={() => void choose("remote")}>
              Celui du compte
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => void choose("local")}>
              Celui de ce téléphone
            </button>
          </div>
        </div>
      )}

      {recovery ? (
        <RecoveryCodeCard code={recovery} onDone={() => (setRecoveryPending(null), setRecovery(null))} />
      ) : !blob && (lookup === "wait" || lookup === "failed" || lookup === "second-step") ? (
        <div className="card me-card">
          <p>
            <strong>{lookup === "wait" ? "Je cherche ton coffre dans ton compte…" : "Ton coffre est peut-être dans ton compte"}</strong>
          </p>
          {lookup === "failed" && (
            <>
              <p className="small">Le compte ne répond pas (pas de réseau ?). Rien n'est perdu : n'en crée pas un nouveau, réessaie avec du réseau.</p>
              <button type="button" className="btn" onClick={() => void sync()}>
                Réessayer
              </button>
            </>
          )}
          {lookup === "second-step" && (
            <a href="#/account" className="btn">
              Terminer la connexion
            </a>
          )}
          {lookup !== "wait" && <VaultFromFile />}
        </div>
      ) : !blob ? (
        <>
          <CreateVault
            signInFirst={lookup === "sign-in"}
            onCreated={(b, v, code) => {
              setBlob(b);
              setVault(v);
              setRecovery(code);
            }}
          />
          <div className="card me-card">
            <p>
              <strong>Tu as une copie en fichier ?</strong>
            </p>
            <p className="small muted">Reprends-la ici au lieu de créer un nouveau coffre : tes codes reviennent, ouverts par la même phrase.</p>
            <VaultFromFile />
          </div>
        </>
      ) : !vault ? (
        <>
          {/* A vault that takes its place starts with an empty form. */}
          <UnlockVault key={blob.id} blob={blob} onOpen={setVault} onReplaced={() => void sync()} />
          <AsideSwap blob={blob} onSwap={(id) => change((now) => swapAside(now, id))} />
        </>
      ) : editing ? (
        <ItemForm
          initial={editing === "new" ? null : editing}
          onCancel={() => setEditing(null)}
          onSave={async (item) => {
            const saved = await store((items) => putBack(items, item));
            if (saved) setEditing(null);
            return saved;
          }}
        />
      ) : (
        <>
          {isRecoveryPending(blob.id) && settings !== "code" && (
            <div className="card me-card alert">
              <p>
                <strong>Ton code de secours n'est pas confirmé</strong>
              </p>
              <p className="small">Sans lui, une phrase oubliée ferme ton coffre pour toujours. Fais-en un nouveau et recopie-le sur papier.</p>
              <button type="button" className="btn" onClick={() => setSettings("code")}>
                Nouveau code de secours
              </button>
            </div>
          )}
          {vault.items.length === 0 ? (
            <div className="card me-card">
              <p>
                <strong>Ton coffre est vide : aucun code n'est gardé</strong>
              </p>
              <p className="small">Un nouveau coffre part toujours de zéro. Ajoute ton matricule, le PIN de ta carte verte, le code de la pompe…</p>
            </div>
          ) : (
            <ul className="vault-list" role="list">
              {vault.items.map((item) => (
                <ItemRow
                  key={item.id}
                  item={item}
                  onEdit={() => setEditing(item)}
                  onDelete={() => {
                    void ask({ title: `Supprimer « ${item.label} » ?`, text: "Il sort du coffre. En cas d'erreur, tu le retrouveras plus bas dans « Codes effacés ou modifiés ».", ok: "Supprimer" }).then((yes) => {
                      if (yes) void store((items) => items.filter((i) => i.id !== item.id));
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
          <LostCodes
            blob={blob}
            vault={vault}
            onPutBack={(item) => void store((items) => putBack(items, item))}
            onForget={() => change((now) => forgetVersions(now))}
          />
          <AsideVaults
            blob={blob}
            onTake={(taken) => store((items) => takeCodes(items, taken, newId))}
            onForget={(id) => change((now) => forgetAside(now, id))}
          />
          <VaultSettings
            blob={blob}
            mode={settings}
            setMode={setSettings}
            onBlob={(b, code) => {
              // A recovery code is only shown once the vault it opens is saved.
              if (!writeLocalVault(withLatestCodes(b))) throw new Error("storage");
              void sync();
              if (!code) return;
              setRecoveryPending(b.id);
              setRecovery(code);
            }}
            signedIn={signedIn}
            onDeleted={async () => {
              await erase();
              lock();
            }}
          />
        </>
      )}
      {blob && !recovery && !editing && <VaultCopyCard blob={blob} signedIn={covered} accounts={accountsEnabled} />}
      {notes.map((note) => (
        <p key={note.text} className={`small vault-sync is-${note.tone}`} role="status">
          {note.text}
        </p>
      ))}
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
      {mode === "delete" && <p className="small danger">{signedIn ? "Tous tes codes seront perdus, sur ce téléphone et dans ton compte." : "Tous les codes de ce téléphone seront perdus."}{(blob.aside ?? []).length > 0 && " L'ancien coffre gardé à part sera effacé aussi."}</p>}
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
