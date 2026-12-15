import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useState } from "react";

/**
 * The account service (Supabase Auth, ADR 0014). Only the public URL and the
 * publishable key reach the phone; RLS decides what each account may read.
 * Accounts stay hidden until both are set on Vercel, and the library is loaded
 * only when the driver opens an account screen: the day screens never wait on it.
 */
const URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

export const accountsEnabled = Boolean(URL && KEY);
/** "Continuer avec Google" shows once the Google provider is set up in Supabase. */
export const googleEnabled = accountsEnabled && import.meta.env.VITE_AUTH_GOOGLE === "1";

export const AUTH_STORAGE_KEY = "copibus.auth";

let client: Promise<SupabaseClient> | null = null;

export function getClient(): Promise<SupabaseClient> {
  if (!URL || !KEY) return Promise.reject(new Error("accounts not configured"));
  client ??= import("@supabase/supabase-js").then(({ createClient }) =>
    createClient(URL, KEY, {
      auth: {
        flowType: "pkce",
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        storageKey: AUTH_STORAGE_KEY,
        experimental: { passkey: true },
      },
    }),
  );
  return client;
}

/** A session was kept on this phone: worth loading the library to sync the vault. */
export function hasStoredSession(): boolean {
  if (!accountsEnabled) return false;
  try {
    return localStorage.getItem(AUTH_STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

/** Back from Google, an e-mail link or a password reset: the URL carries a one-time code. */
export function isAuthReturn(search = window.location.search): boolean {
  const q = new URLSearchParams(search);
  return accountsEnabled && (q.has("code") || q.has("error_description"));
}

/** Where Google and the e-mail links bring the driver back: the account screen. */
export function returnUrl(): string {
  return `${window.location.origin}/`;
}

export type AuthState =
  | { status: "off" }
  | { status: "loading" }
  | { status: "out" }
  | { status: "in"; session: Session; needsSecondStep: boolean; recovering: boolean };

/** The current session, kept up to date; "needsSecondStep" when two-step sign-in is on but not passed yet. */
export function useAuth(): AuthState {
  const [state, setState] = useState<AuthState>(accountsEnabled ? { status: "loading" } : { status: "off" });

  useEffect(() => {
    if (!accountsEnabled) return;
    let alive = true;
    let recovering = false;
    let unsubscribe = () => {};
    const update = async (sb: SupabaseClient, session: Session | null) => {
      if (!alive) return;
      if (!session) return setState({ status: "out" });
      const { data } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
      if (!alive) return;
      const needsSecondStep = data?.nextLevel === "aal2" && data.currentLevel !== "aal2";
      setState({ status: "in", session, needsSecondStep, recovering });
    };
    void getClient().then(async (sb) => {
      const { data } = sb.auth.onAuthStateChange((event, session) => {
        if (event === "PASSWORD_RECOVERY") recovering = true;
        if (event === "SIGNED_OUT") recovering = false;
        // Never await Supabase calls inside this callback (it holds the auth lock).
        setTimeout(() => void update(sb, session), 0);
      });
      unsubscribe = () => data.subscription.unsubscribe();
      const { data: s } = await sb.auth.getSession();
      await update(sb, s.session);
      // The one-time code has been used: take it out of the address bar.
      if (isAuthReturn()) window.history.replaceState(null, "", `${window.location.pathname}#/account`);
    });
    return () => {
      alive = false;
      unsubscribe();
    };
  }, []);

  return state;
}

/** Supabase answers in English: the messages a driver may meet, in plain French. */
export function frenchAuthError(error: unknown): string {
  const e = error as { code?: string; message?: string; name?: string } | null;
  const code = e?.code ?? "";
  const msg = (e?.message ?? "").toLowerCase();
  const table: Record<string, string> = {
    invalid_credentials: "Adresse e-mail ou mot de passe incorrect.",
    email_not_confirmed: "Confirme d'abord ton adresse : ouvre le lien reçu par e-mail.",
    user_already_exists: "Un compte existe déjà avec cette adresse. Connecte-toi, ou demande un nouveau mot de passe.",
    email_exists: "Un compte existe déjà avec cette adresse. Connecte-toi, ou demande un nouveau mot de passe.",
    weak_password: "Mot de passe refusé : trop court ou trop connu.",
    same_password: "Choisis un mot de passe différent de l'ancien.",
    over_email_send_rate_limit: "Trop d'e-mails envoyés. Réessaie dans une heure.",
    over_request_rate_limit: "Trop d'essais. Attends quelques minutes.",
    signup_disabled: "Les inscriptions sont fermées pour l'instant.",
    mfa_verification_failed: "Code faux ou expiré. Prends le code affiché maintenant dans ton application.",
    reauthentication_needed: "Pour changer le mot de passe, reconnecte-toi d'abord.",
    passkey_disabled: "Les passkeys ne sont pas encore activées.",
    webauthn_credential_exists: "Cette passkey est déjà enregistrée.",
    webauthn_credential_not_found: "Cette passkey n'est liée à aucun compte Copibus.",
    webauthn_challenge_expired: "Trop lent : réessaie.",
    webauthn_verification_failed: "La passkey n'a pas pu être vérifiée. Réessaie.",
    too_many_passkeys: "Trop de passkeys sur ce compte : supprimes-en une.",
  };
  if (table[code]) return table[code];
  if (e?.name === "NotAllowedError" || msg.includes("not allowed") || msg.includes("aborted")) return "Opération annulée.";
  if (msg.includes("failed to fetch") || msg.includes("network")) return "Pas de réseau. Réessaie quand tu as du réseau.";
  return "Ça n'a pas marché. Réessaie dans un instant.";
}
