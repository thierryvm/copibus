import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useConfirm } from "./Confirm.tsx";
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { frenchAuthError, getClient, googleEnabled, returnUrl, useAuth } from "./authClient.ts";
import { noteSignedOut } from "./backup.ts";
import { MAX_PASSWORD, STRENGTH_LABELS, checkPassword, pwnedCount } from "./password.ts";
import { PRIVACY_VERSION } from "./Privacy.tsx";
import { BackupCard } from "./Backup.tsx";
import { leaveDevice } from "./deviceData.ts";
import { markCopied, readLocalVault, writeLocalVault } from "./vault.ts";

const DEPOTS = [
  { id: "Banneux", name: "Banneux" },
  { id: "Sprimont", name: "Sprimont (Florzé)" },
  { id: "Comblain", name: "Comblain-au-Pont" },
  { id: "Flemalle", name: "Flémalle" },
] as const;

const passkeysSupported = typeof window !== "undefined" && "PublicKeyCredential" in window;

function Msg({ tone, children }: { tone: "error" | "ok" | "info"; children: ReactNode }) {
  return (
    <p className={`small ${tone === "error" ? "danger" : tone === "ok" ? "ok-text" : "muted"}`} role={tone === "error" ? "alert" : "status"}>
      {children}
    </p>
  );
}

function Field({ label, children, help }: { label: string; children: ReactNode; help?: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {help && <span className="field-help">{help}</span>}
    </label>
  );
}

function PasswordInput({ value, onChange, autoComplete, label = "Mot de passe" }: { value: string; onChange: (v: string) => void; autoComplete: string; label?: string }) {
  // `name` and `id` are what password managers (Dashlane, iCloud Keychain…) key on to offer saving the login.
  const kind = autoComplete === "new-password" ? "new-password" : "current-password";
  const [shown, setShown] = useState(false);
  return (
    <Field label={label}>
      <span className="field-row">
        <input
          type={shown ? "text" : "password"}
          name={kind === "new-password" ? "new-password" : "password"}
          id={kind}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          maxLength={MAX_PASSWORD + 8}
        />
        <button type="button" className="btn btn-ghost field-eye" aria-pressed={shown} onClick={() => setShown(!shown)}>
          {shown ? "Cacher" : "Voir"}
        </button>
      </span>
    </Field>
  );
}

/** Length meter and the first thing to fix, while typing a new password. */
function StrengthMeter({ password, email }: { password: string; email: string }) {
  if (!password) return <p className="small muted">12 caractères minimum. Le plus simple : quatre mots au hasard, avec des espaces.</p>;
  const check = checkPassword(password, email);
  return (
    <div className="strength" aria-live="polite">
      <div className={`strength-bar s${check.strength}`} aria-hidden="true">
        <span />
        <span />
        <span />
        <span />
      </div>
      <p className="small">
        <strong>{STRENGTH_LABELS[check.strength]}</strong>
        {check.problems[0] ? ` · ${check.problems[0]}` : ""}
      </p>
    </div>
  );
}

/** The password rules, the leak check included; returns the message to show, or null when fine. */
async function refusePassword(password: string, email: string): Promise<string | null> {
  const check = checkPassword(password, email);
  if (!check.ok) return check.problems[0] ?? "Mot de passe trop faible.";
  const leaks = await pwnedCount(password);
  if (leaks && leaks > 0) return `Ce mot de passe circule déjà sur Internet (vu ${leaks.toLocaleString("fr-BE")} fois dans des fuites). Choisis-en un autre.`;
  return null;
}

function SignedOut() {
  const [mode, setMode] = useState<"in" | "up" | "forgot">("in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "error" | "ok" | "info"; text: string } | null>(null);
  /** Sign-up done, e-mail to confirm: the form goes away, which password managers read as "submitted". */
  const [confirmMail, setConfirmMail] = useState(false);

  async function run(task: (sb: SupabaseClient) => Promise<void>) {
    setBusy(true);
    setMsg(null);
    try {
      await task(await getClient());
    } catch (err) {
      setMsg({ tone: "error", text: frenchAuthError(err) });
    } finally {
      setBusy(false);
    }
  }

  const passkey = () =>
    run(async (sb) => {
      const { error } = await sb.auth.signInWithPasskey();
      if (error) throw error;
    });

  const google = () =>
    run(async (sb) => {
      const { error } = await sb.auth.signInWithOAuth({ provider: "google", options: { redirectTo: returnUrl() } });
      if (error) throw error;
    });

  function submit(e: FormEvent) {
    e.preventDefault();
    const address = email.trim();
    if (mode === "in")
      void run(async (sb) => {
        const { error } = await sb.auth.signInWithPassword({ email: address, password });
        if (error) throw error;
      });
    if (mode === "forgot")
      void run(async (sb) => {
        const { error } = await sb.auth.resetPasswordForEmail(address, { redirectTo: returnUrl() });
        if (error) throw error;
        // Same answer whether the address has an account or not: nobody can probe who uses Copibus.
        setMsg({ tone: "ok", text: "Si un compte existe avec cette adresse, un e-mail est parti. Ouvre le lien sur ce téléphone." });
      });
    if (mode === "up") {
      if (!accepted) return setMsg({ tone: "error", text: "Lis et accepte la page Vie privée pour créer ton compte." });
      void run(async (sb) => {
        const refused = await refusePassword(password, address);
        if (refused) return setMsg({ tone: "error", text: refused });
        const { data, error } = await sb.auth.signUp({
          email: address,
          password,
          options: { emailRedirectTo: returnUrl(), data: { privacy_version: PRIVACY_VERSION } },
        });
        if (error) throw error;
        // The password is NOT cleared here: unmounting the form lets the manager still read it and offer to save it.
        if (!data.session) setConfirmMail(true);
      });
    }
  }

  if (confirmMail)
    return (
      <div className="card me-card">
        <Msg tone="ok">Presque fini : ouvre l'e-mail de Copibus et touche le lien pour confirmer ton adresse ({email.trim()}).</Msg>
        <p className="small muted">Pas reçu ? Regarde les indésirables, puis reviens ici et réessaie.</p>
        <button type="button" className="btn btn-ghost" onClick={() => (setConfirmMail(false), setPassword(""), setMode("in"))}>
          Retour à la connexion
        </button>
      </div>
    );

  return (
    <>
      <div className="seg" role="tablist" aria-label="Compte">
        <button type="button" role="tab" aria-selected={mode !== "up"} className={mode !== "up" ? "is-on" : ""} onClick={() => (setMode("in"), setMsg(null))}>
          Se connecter
        </button>
        <button type="button" role="tab" aria-selected={mode === "up"} className={mode === "up" ? "is-on" : ""} onClick={() => (setMode("up"), setMsg(null))}>
          Créer un compte
        </button>
      </div>

      {mode === "in" && (
        <div className="card me-card">
          {passkeysSupported && (
            <button type="button" className="btn btn-big" disabled={busy} onClick={() => void passkey()}>
              Se connecter avec une passkey
            </button>
          )}
          {googleEnabled && (
            <button type="button" className="btn btn-ghost btn-big" disabled={busy} onClick={() => void google()}>
              Continuer avec Google
            </button>
          )}
          {(passkeysSupported || googleEnabled) && <p className="or">ou avec ton e-mail</p>}
        </div>
      )}
      {mode === "up" && googleEnabled && (
        <div className="card me-card">
          <button type="button" className="btn btn-ghost btn-big" disabled={busy || !accepted} onClick={() => void google()}>
            Créer mon compte avec Google
          </button>
          <p className="or">ou avec ton e-mail</p>
        </div>
      )}

      <form className="card me-card" onSubmit={submit} method="post" action="#/account" id={mode === "up" ? "signup-form" : "signin-form"}>
        <Field label="Adresse e-mail">
          {/* "username" (not "email") in both modes: managers pair it with the password field below to save the login. */}
          <input
            type="email"
            name="username"
            id="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete={mode === "up" ? "username" : "username webauthn"}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            required
            inputMode="email"
          />
        </Field>
        {mode !== "forgot" && <PasswordInput value={password} onChange={setPassword} autoComplete={mode === "up" ? "new-password" : "current-password"} />}
        {mode === "up" && <StrengthMeter password={password} email={email} />}
        {mode === "up" && (
          <label className="check-row">
            <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />
            <span>
              J'ai lu la page <a href="#/privacy">Vie privée</a> : ce que Copibus garde et pourquoi.
            </span>
          </label>
        )}
        {msg && <Msg tone={msg.tone}>{msg.text}</Msg>}
        <button type="submit" className="btn" disabled={busy}>
          {busy ? "Un instant…" : mode === "in" ? "Se connecter" : mode === "up" ? "Créer mon compte" : "Recevoir le lien"}
        </button>
        {mode === "in" && (
          <button type="button" className="btn btn-ghost" onClick={() => (setMode("forgot"), setMsg(null))}>
            Mot de passe oublié ?
          </button>
        )}
        {mode === "forgot" && (
          <button type="button" className="btn btn-ghost" onClick={() => (setMode("in"), setMsg(null))}>
            Retour
          </button>
        )}
      </form>
    </>
  );
}

/** Second step: the 6-digit code of the authenticator app. */
function SecondStep() {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const sb = await getClient();
      const { data, error: listError } = await sb.auth.mfa.listFactors();
      if (listError) throw listError;
      const factor = data.totp[0];
      if (!factor) throw new Error("no factor");
      const { error: verifyError } = await sb.auth.mfa.challengeAndVerify({ factorId: factor.id, code: code.trim() });
      if (verifyError) throw verifyError;
    } catch (err) {
      setError(frenchAuthError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card me-card" onSubmit={(e) => void submit(e)}>
      <p>
        <strong>Double authentification</strong>
      </p>
      <p className="small muted">Ouvre ton application d'authentification et tape le code à 6 chiffres de Copibus.</p>
      <Field label="Code">
        <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" required />
      </Field>
      {error && <Msg tone="error">{error}</Msg>}
      <button type="submit" className="btn" disabled={busy || code.length !== 6}>
        {busy ? "Vérification…" : "Valider"}
      </button>
      <SignOutButtons />
    </form>
  );
}

function NewPassword({ email }: { email: string }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "error" | "ok"; text: string } | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const refused = await refusePassword(password, email);
      if (refused) return setMsg({ tone: "error", text: refused });
      const sb = await getClient();
      const { error } = await sb.auth.updateUser({ password });
      if (error) throw error;
      setPassword("");
      setMsg({ tone: "ok", text: "Mot de passe changé. Tes autres appareils sont déconnectés : reconnecte-toi sur chacun." });
    } catch (err) {
      setMsg({ tone: "error", text: frenchAuthError(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card me-card" onSubmit={(e) => void submit(e)}>
      <p>
        <strong>Nouveau mot de passe</strong>
      </p>
      {/* Lets the password manager update the saved login of this account instead of making a new one. */}
      <input type="email" name="username" autoComplete="username" value={email} readOnly tabIndex={-1} aria-hidden="true" className="sr-only" />
      <PasswordInput value={password} onChange={setPassword} autoComplete="new-password" label="Nouveau mot de passe" />
      <StrengthMeter password={password} email={email} />
      <p className="small muted">Par sécurité, tes autres appareils seront déconnectés : il faudra te reconnecter sur chacun.</p>
      {msg && <Msg tone={msg.tone}>{msg.text}</Msg>}
      <button type="submit" className="btn" disabled={busy}>
        {busy ? "Un instant…" : "Changer le mot de passe"}
      </button>
    </form>
  );
}

function SignOutButtons({ userId }: { userId?: string }) {
  const [busy, setBusy] = useState(false);
  const [ask, sheet] = useConfirm();
  const [error, setError] = useState<string | null>(null);
  async function leave(id: string) {
    const yes = await ask({
      title: "Tout effacer sur cet appareil ?",
      text: "Copibus vérifie d'abord que ton compte a bien tout, puis te déconnecte et efface tes données d'ici. Tes autres appareils ne changent pas. Seuls les trajets GPS enregistrés ici sont perdus : ils ne sont pas dans la sauvegarde.",
      ok: "Vérifier et effacer",
    });
    if (!yes) return;
    setBusy(true);
    setError(null);
    try {
      if (await leaveDevice(await getClient(), id)) {
        window.location.hash = "#/today";
        window.location.reload();
        return;
      }
      setError("Rien n'a été effacé : des données d'ici ne sont pas dans ton compte. Regarde d'abord la carte « Sauvegarde » et ton coffre.");
    } catch {
      setError("Rien n'a été effacé : ton compte n'a pas répondu. Vérifie le réseau et réessaie.");
    }
    setBusy(false);
  }
  async function out(scope: "local" | "global") {
    setBusy(true);
    try {
      await (await getClient()).auth.signOut({ scope });
      noteSignedOut();
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {sheet}
      <div className="duty-actions">
      <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void out("local")}>
        Se déconnecter
      </button>
      <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void out("global")}>
        Déconnecter tous mes appareils
      </button>
      {userId && (
        <button type="button" className="btn btn-ghost danger" disabled={busy} onClick={() => void leave(userId)}>
          Se déconnecter et tout effacer ici
        </button>
      )}
      </div>
      {userId && <p className="small muted">Sur l'ordinateur de quelqu'un d'autre, choisis « Se déconnecter et tout effacer ici ».</p>}
      {error && <Msg tone="error">{error}</Msg>}
    </>
  );
}

interface ProfileRow {
  display_name: string | null;
  depot: string | null;
}

function ProfileCard({ session }: { session: Session }) {
  const [profile, setProfile] = useState<ProfileRow | null>(null);
  const [name, setName] = useState("");
  const [depot, setDepot] = useState("Banneux");
  const [msg, setMsg] = useState<{ tone: "error" | "ok"; text: string } | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const sb = await getClient();
      const { data } = await sb.from("profiles").select("display_name, depot").eq("id", session.user.id).maybeSingle<ProfileRow>();
      if (!alive) return;
      const row = data ?? { display_name: null, depot: null };
      setProfile(row);
      setName(row.display_name ?? "");
      setDepot(row.depot ?? "Banneux");
      if (!data) {
        // First visit: the profile starts with the privacy page version the driver accepted.
        await sb.from("profiles").insert({ id: session.user.id, depot: "Banneux", privacy_accepted_at: new Date().toISOString(), privacy_version: PRIVACY_VERSION });
      }
    })();
    return () => {
      alive = false;
    };
  }, [session.user.id]);

  async function save(e: FormEvent) {
    e.preventDefault();
    const sb = await getClient();
    const { error } = await sb.from("profiles").update({ display_name: name.trim() || null, depot }).eq("id", session.user.id);
    setMsg(error ? { tone: "error", text: frenchAuthError(error) } : { tone: "ok", text: "Profil enregistré." });
  }

  const providers = (session.user.app_metadata.providers as string[] | undefined) ?? [];
  return (
    <form className="card me-card" onSubmit={(e) => void save(e)}>
      <p className="small muted">
        Connecté : <strong>{session.user.email}</strong>
        {providers.includes("google") ? " (Google)" : ""}
      </p>
      {profile === null ? (
        <p className="small muted">Chargement du profil…</p>
      ) : (
        <>
          <Field label="Prénom (comme tu veux qu'Ève t'appelle)">
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="given-name" />
          </Field>
          <Field label="Dépôt">
            <select value={depot} onChange={(e) => setDepot(e.target.value)}>
              {DEPOTS.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </Field>
          {msg && <Msg tone={msg.tone}>{msg.text}</Msg>}
          <button type="submit" className="btn">
            Enregistrer le profil
          </button>
        </>
      )}
      <p className="small muted">
        Matricule, PIN de la carte verte, code de la pompe : range-les dans <a href="#/vault">Mon coffre</a>, chiffré. Ils ne vont jamais dans le profil.
      </p>
    </form>
  );
}

interface PasskeyRow {
  id: string;
  friendly_name?: string;
  created_at: string;
  last_used_at?: string;
}

function PasskeysCard() {
  const [ask, confirmSheet] = useConfirm();
  const [list, setList] = useState<PasskeyRow[] | null>(null);
  const [msg, setMsg] = useState<{ tone: "error" | "ok"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const load = () => setVersion((v) => v + 1);

  useEffect(() => {
    let alive = true;
    void getClient()
      .then((sb) => sb.auth.passkey.list())
      .then(({ data, error }) => alive && setList(error ? [] : ((data as PasskeyRow[] | null) ?? [])));
    return () => {
      alive = false;
    };
  }, [version]);

  async function add() {
    setBusy(true);
    setMsg(null);
    try {
      const sb = await getClient();
      const { error } = await sb.auth.registerPasskey();
      if (error) throw error;
      setMsg({ tone: "ok", text: "Passkey ajoutée : la prochaine fois, connecte-toi avec Face ID ou ton empreinte." });
      load();
    } catch (err) {
      setMsg({ tone: "error", text: frenchAuthError(err) });
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    if (!(await ask({ title: "Retirer cette passkey ?", text: "Elle ne pourra plus servir à te connecter.", ok: "Retirer la passkey" }))) return;
    const sb = await getClient();
    const { error } = await sb.auth.passkey.delete({ passkeyId: id });
    setMsg(error ? { tone: "error", text: frenchAuthError(error) } : null);
    load();
  }

  return (
    <div className="card me-card">
      {confirmSheet}
      <p>
        <strong>Passkeys</strong>
      </p>
      <p className="small muted">Connexion sans mot de passe, avec Face ID, ton empreinte ou le code du téléphone. Rien à retenir, et impossible à hameçonner.</p>
      {list && list.length > 0 && (
        <ul className="me-list" role="list">
          {list.map((p) => (
            <li key={p.id} className="me-row">
              <span className="me-row-text">
                <span>{p.friendly_name ?? "Passkey"}</span>
                <span className="small muted">
                  Ajoutée le {new Date(p.created_at).toLocaleDateString("fr-BE")}
                  {p.last_used_at ? ` · utilisée le ${new Date(p.last_used_at).toLocaleDateString("fr-BE")}` : ""}
                </span>
              </span>
              <button type="button" className="btn btn-ghost danger" onClick={() => void remove(p.id)}>
                Retirer
              </button>
            </li>
          ))}
        </ul>
      )}
      {msg && <Msg tone={msg.tone}>{msg.text}</Msg>}
      {passkeysSupported ? (
        <button type="button" className="btn" disabled={busy} onClick={() => void add()}>
          Ajouter une passkey sur cet appareil
        </button>
      ) : (
        <p className="small muted">Ce navigateur ne gère pas les passkeys.</p>
      )}
    </div>
  );
}

function TwoStepCard() {
  const [ask, confirmSheet] = useConfirm();
  const [state, setState] = useState<"loading" | "off" | "on" | "enrolling">("loading");
  const [factorId, setFactorId] = useState("");
  const [qr, setQr] = useState("");
  const [secret, setSecret] = useState("");
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState<{ tone: "error" | "ok"; text: string } | null>(null);

  const [version, setVersion] = useState(0);
  const load = () => setVersion((v) => v + 1);

  useEffect(() => {
    let alive = true;
    void getClient()
      .then((sb) => sb.auth.mfa.listFactors())
      .then(({ data }) => {
        if (!alive) return;
        const verified = data?.totp.find((f) => f.status === "verified");
        setState(verified ? "on" : "off");
        setFactorId(verified?.id ?? "");
      });
    return () => {
      alive = false;
    };
  }, [version]);

  async function start() {
    setMsg(null);
    try {
      const sb = await getClient();
      // A setup left half-way blocks a new one: clear it first.
      const { data: all } = await sb.auth.mfa.listFactors();
      for (const f of all?.all ?? []) if (f.status !== "verified") await sb.auth.mfa.unenroll({ factorId: f.id });
      const { data, error } = await sb.auth.mfa.enroll({ factorType: "totp", friendlyName: "Copibus", issuer: "Copibus" });
      if (error) throw error;
      setFactorId(data.id);
      setQr(data.totp.qr_code);
      setSecret(data.totp.secret);
      setCode("");
      setState("enrolling");
    } catch (err) {
      setMsg({ tone: "error", text: frenchAuthError(err) });
    }
  }

  async function verify(e: FormEvent) {
    e.preventDefault();
    try {
      const sb = await getClient();
      const { error } = await sb.auth.mfa.challengeAndVerify({ factorId, code: code.trim() });
      if (error) throw error;
      setMsg({ tone: "ok", text: "Double authentification activée. Ton coffre en ligne demande maintenant les deux étapes." });
      setQr("");
      setSecret("");
      load();
    } catch (err) {
      setMsg({ tone: "error", text: frenchAuthError(err) });
    }
  }

  async function disable() {
    if (!(await ask({ title: "Couper la double authentification ?", text: "Ton compte ne sera plus protégé que par ton mot de passe ou ta passkey.", ok: "Couper" }))) return;
    try {
      const sb = await getClient();
      const { error } = await sb.auth.mfa.unenroll({ factorId });
      if (error) throw error;
      setMsg(null);
      load();
    } catch (err) {
      setMsg({ tone: "error", text: frenchAuthError(err) });
    }
  }

  return (
    <div className="card me-card">
      {confirmSheet}
      <p>
        <strong>Double authentification</strong> {state === "on" && <span className="pill pill-ok">Activée</span>}
      </p>
      <p className="small muted">
        En plus du mot de passe, un code à 6 chiffres qui change toutes les 30 secondes, dans une application comme Google Authenticator, Microsoft Authenticator
        ou les mots de passe de l'iPhone.
      </p>
      {state === "off" && (
        <button type="button" className="btn" onClick={() => void start()}>
          Activer la double authentification
        </button>
      )}
      {state === "enrolling" && (
        <form className="me-card" onSubmit={(e) => void verify(e)}>
          <p className="small">1. Scanne ce code avec ton application (ou, sur ce téléphone, copie la clé ci-dessous).</p>
          {qr && <img src={qr} alt="QR code à scanner avec l'application d'authentification" className="totp-qr" width={200} height={200} />}
          <p className="small">
            Clé : <code translate="no" className="vault-code">{secret}</code>
          </p>
          <Field label="2. Tape le code affiché par l'application">
            <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" required />
          </Field>
          <div className="duty-actions">
            <button type="submit" className="btn" disabled={code.length !== 6}>
              Valider
            </button>
            <button type="button" className="btn btn-ghost" onClick={load}>
              Annuler
            </button>
          </div>
        </form>
      )}
      {state === "on" && (
        <button type="button" className="btn btn-ghost" onClick={() => void disable()}>
          Couper la double authentification
        </button>
      )}
      {msg && <Msg tone={msg.tone}>{msg.text}</Msg>}
    </div>
  );
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function DataCard({ session }: { session: Session }) {
  const [confirm, setConfirm] = useState("");
  // Off by default: with the account gone, this phone holds the only copy of the codes.
  const [wipeLocal, setWipeLocal] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function exportAll() {
    const sb = await getClient();
    const [{ data: profile }, { data: vault }, { data: backup }, { data: factors }, passkeys] = await Promise.all([
      sb.from("profiles").select("*").eq("id", session.user.id).maybeSingle(),
      sb.from("vaults").select("blob, updated_at").eq("user_id", session.user.id).maybeSingle(),
      sb.from("backups").select("blob, updated_at").eq("user_id", session.user.id).maybeSingle(),
      sb.auth.mfa.listFactors(),
      sb.auth.passkey.list(),
    ]);
    const u = session.user;
    const out = {
      exported_at: new Date().toISOString(),
      note: "Export Copibus (RGPD art. 15 et 20). Le coffre et la sauvegarde restent chiffrés : seule ta phrase du coffre les ouvre.",
      account: { id: u.id, email: u.email, created_at: u.created_at, last_sign_in_at: u.last_sign_in_at, providers: u.app_metadata.providers ?? [] },
      profile,
      second_step: (factors?.all ?? []).map((f) => ({ type: f.factor_type, status: f.status, created_at: f.created_at })),
      passkeys: ((passkeys.data as PasskeyRow[] | null) ?? []).map((p) => ({ name: p.friendly_name, created_at: p.created_at, last_used_at: p.last_used_at })),
      vault_encrypted: vault ?? null,
      backup_encrypted: backup ?? null,
    };
    download(`copibus-mes-donnees-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(out, null, 2));
  }

  async function deleteAccount(e: FormEvent) {
    e.preventDefault();
    if (confirm.trim().toUpperCase() !== "SUPPRIMER") return setMsg("Tape SUPPRIMER pour confirmer.");
    setDeleting(true);
    try {
      const sb = await getClient();
      const { error } = await sb.rpc("delete_my_account");
      if (error) throw error;
      markCopied(null);
      if (wipeLocal) writeLocalVault(null);
      await sb.auth.signOut({ scope: "local" });
      noteSignedOut();
    } catch (err) {
      setMsg(frenchAuthError(err));
      setDeleting(false);
    }
  }

  const localVault = readLocalVault() !== null;
  return (
    <>
      <div className="card me-card">
        <p>
          <strong>Mes données</strong>
        </p>
        <p className="small muted">Tout ce que ton compte contient, dans un fichier. Ton coffre y reste chiffré.</p>
        <button type="button" className="btn btn-ghost" onClick={() => void exportAll()}>
          Télécharger mes données
        </button>
      </div>
      <details className="card me-card">
        <summary className="danger">Supprimer mon compte</summary>
        <form className="me-card" onSubmit={(e) => void deleteAccount(e)}>
          <p className="small">
            Ton compte, ton profil, tes passkeys, ta double authentification et la copie de ton coffre sont effacés tout de suite et pour de bon. Tes services
            et tes heures sur ce téléphone restent.
          </p>
          {localVault && (
            <label className="check-row">
              <input type="checkbox" checked={wipeLocal} onChange={(e) => setWipeLocal(e.target.checked)} />
              <span>Effacer aussi le coffre de ce téléphone</span>
            </label>
          )}
          <Field label="Tape SUPPRIMER">
            <input value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
          </Field>
          {msg && <Msg tone="error">{msg}</Msg>}
          <button type="submit" className="btn btn-danger" disabled={deleting}>
            {deleting ? "Suppression…" : "Supprimer définitivement"}
          </button>
        </form>
      </details>
    </>
  );
}

function ChangePasswordCard({ session }: { session: Session }) {
  const [open, setOpen] = useState(false);
  const hasPassword = ((session.user.app_metadata.providers as string[] | undefined) ?? []).includes("email");
  if (!open)
    return (
      <button type="button" className="btn btn-ghost" onClick={() => setOpen(true)}>
        {hasPassword ? "Changer mon mot de passe" : "Ajouter un mot de passe"}
      </button>
    );
  return <NewPassword email={session.user.email ?? ""} />;
}

export function Account() {
  const auth = useAuth();

  return (
    <section aria-labelledby="account-title" className="me">
      <a href="#/me" className="back-link">
        ‹ Moi
      </a>
      <h1 id="account-title">Mon compte</h1>

      {auth.status === "off" && (
        <div className="card me-card">
          <p>
            <strong>Les comptes arrivent bientôt</strong>
          </p>
          <p className="small muted">
            Ton planning, tes heures et <a href="#/vault">ton coffre</a> marchent déjà, gardés sur ce téléphone. Le compte servira à les retrouver sur un autre
            téléphone, puis à partager avec les collègues.
          </p>
        </div>
      )}
      {auth.status === "loading" && <p className="muted">Chargement…</p>}
      {auth.status === "out" && <SignedOut />}
      {auth.status === "in" && auth.needsSecondStep && <SecondStep />}
      {auth.status === "in" && !auth.needsSecondStep && (
        <>
          {auth.recovering && <NewPassword email={auth.session.user.email ?? ""} />}
          {/* First: on a new device, this is what the driver signed in for. */}
          <h2 className="me-title">Sauvegarde</h2>
          <BackupCard session={auth.session} />
          <h2 className="me-title">Profil</h2>
          <ProfileCard session={auth.session} />
          <h2 className="me-title">Sécurité</h2>
          <PasskeysCard />
          <TwoStepCard />
          <div className="card me-card">
            {!auth.recovering && <ChangePasswordCard session={auth.session} />}
            <SignOutButtons userId={auth.session.user.id} />
          </div>
          <h2 className="me-title">Données</h2>
          <DataCard session={auth.session} />
        </>
      )}
      <p className="muted small">
        <a href="#/privacy">Vie privée</a> · Les codes du coffre ne quittent ce téléphone que chiffrés, et la clé reste chez toi.
      </p>
    </section>
  );
}

export default Account;
