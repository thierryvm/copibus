/**
 * Account password rules (ADR 0014), after NIST SP 800-63B: length counts,
 * composition rules do not; known leaked passwords are refused. Supabase does
 * the leak check only on paid plans, so the app asks the Pwned Passwords range
 * API itself: only the first 5 characters of the SHA-1 hash leave the phone
 * (k-anonymity), never the password.
 */

export const MIN_PASSWORD = 12;
export const MAX_PASSWORD = 72; // bcrypt, used by Supabase Auth, ignores what follows.

export type Strength = 0 | 1 | 2 | 3 | 4;

export interface PasswordCheck {
  ok: boolean;
  strength: Strength;
  /** What to fix, in plain French, first problem first. */
  problems: string[];
}

const COMMON = [
  "password",
  "motdepasse",
  "azerty",
  "qwerty",
  "123456",
  "copibus",
  "banneux",
  "keolis",
  "chauffeur",
  "soleil",
  "bonjour",
  "admin",
];

function hasSequence(p: string): boolean {
  const s = p.toLowerCase();
  for (let i = 0; i + 3 < s.length; i++) {
    const a = s.charCodeAt(i);
    if (s.charCodeAt(i + 1) === a + 1 && s.charCodeAt(i + 2) === a + 2 && s.charCodeAt(i + 3) === a + 3) return true;
  }
  return /(.)\1{3,}/.test(s);
}

export function checkPassword(password: string, email = ""): PasswordCheck {
  const problems: string[] = [];
  const lower = password.toLowerCase();
  const local = email.split("@")[0]?.toLowerCase() ?? "";
  if (password.length < MIN_PASSWORD) problems.push(`Au moins ${MIN_PASSWORD} caractères (il y en a ${password.length}).`);
  if (password.length > MAX_PASSWORD) problems.push(`Pas plus de ${MAX_PASSWORD} caractères.`);
  if (local.length >= 4 && lower.includes(local)) problems.push("Pas ton adresse e-mail dans le mot de passe.");
  const common = COMMON.find((w) => lower.includes(w));
  if (common) problems.push(`Évite les mots trop connus (« ${common} »).`);
  if (hasSequence(password)) problems.push("Évite les suites (1234, abcd) et les répétitions (aaaa).");

  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(password)).length;
  const words = password.trim().split(/\s+/).filter((w) => w.length >= 3).length;
  let score = 0;
  if (password.length >= MIN_PASSWORD) score++;
  if (password.length >= 16) score++;
  if (password.length >= 20 || words >= 4) score++;
  if (classes >= 3) score++;
  if (problems.length > 0) score = Math.min(score, 1);
  return { ok: problems.length === 0, strength: Math.min(4, score) as Strength, problems };
}

export const STRENGTH_LABELS: Record<Strength, string> = {
  0: "Trop faible",
  1: "Faible",
  2: "Correct",
  3: "Solide",
  4: "Très solide",
};

async function sha1Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
}

/**
 * How many times the password shows up in known leaks; null when the check
 * could not run (offline): the server's own rules still apply then.
 */
export async function pwnedCount(password: string, fetcher: typeof fetch = fetch): Promise<number | null> {
  try {
    const hash = await sha1Hex(password);
    const prefix = hash.slice(0, 5);
    const suffix = hash.slice(5);
    // Add-Padding: every answer has the same size, so the traffic does not tell the prefix either.
    const res = await fetcher(`https://api.pwnedpasswords.com/range/${prefix}`, { headers: { "Add-Padding": "true" } });
    if (!res.ok) return null;
    for (const line of (await res.text()).split("\n")) {
      const [s, n] = line.trim().split(":");
      if (s === suffix) return Number(n) || 0;
    }
    return 0;
  } catch {
    return null;
  }
}
