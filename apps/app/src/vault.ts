import { parseVaultBlob, type VaultBlob } from "./vaultCrypto.ts";

/** The encrypted vault as kept on this phone. Nothing in clear, ever. */
export const VAULT_KEY = "copibus.vault.v1";
/** Sent to the page when the vault on this phone changed: the background copy may have brought a newer one. */
export const VAULT_EVENT = "copibus:vault";
/** Which writing of the vault is known to exist outside this phone: in the account, or in a file. */
const COPIED_KEY = "copibus.vault.copied";
/** Sent to the page when that changed. */
export const VAULT_COPIED_EVENT = "copibus:vault-copied";
/** The vault whose recovery code was shown but never confirmed as written down. */
const RECOVERY_KEY = "copibus.vault.recovery";
/** Failed unlocks in a row and when the last one happened: slows down a guesser holding the phone. */
const FAIL_KEY = "copibus.vault.fails";

/** The open vault closes after this long without a touch, and at once when the app leaves the screen. */
export const IDLE_LOCK_MS = 3 * 60_000;
/** A shown code hides itself again after this long. */
export const REVEAL_MS = 15_000;
/** A copied code is wiped from the clipboard after this long (when the browser lets us). */
export const CLIPBOARD_MS = 30_000;

export function readLocalVault(): VaultBlob | null {
  try {
    const raw = localStorage.getItem(VAULT_KEY);
    return raw ? parseVaultBlob(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function writeLocalVault(blob: VaultBlob | null): boolean {
  try {
    const text = blob && JSON.stringify(blob);
    if (text) localStorage.setItem(VAULT_KEY, text);
    else localStorage.removeItem(VAULT_KEY);
    // Read back: "saved" is only said of what is really there.
    if (localStorage.getItem(VAULT_KEY) !== text) return false;
    if (typeof window !== "undefined") window.dispatchEvent(new Event(VAULT_EVENT));
    return true;
  } catch {
    return false;
  }
}

const mark = (blob: VaultBlob) => `${blob.id}|${blob.updatedAt}`;

/** Called once this very content is outside the phone; null when the account's copy is gone. */
export function markCopied(blob: VaultBlob | null): void {
  try {
    if (blob) localStorage.setItem(COPIED_KEY, mark(blob));
    else localStorage.removeItem(COPIED_KEY);
  } catch {
    // Not remembered: the reminder stays, which is the safe side.
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(VAULT_COPIED_EVENT));
}

/** True when nothing outside this phone holds the vault as it is now. */
export function isUncopied(blob: VaultBlob): boolean {
  try {
    return localStorage.getItem(COPIED_KEY) !== mark(blob);
  } catch {
    return true;
  }
}

/** Remembers that this vault's recovery code is on screen, until the driver has proven it is on paper. */
export function setRecoveryPending(id: string | null): void {
  try {
    if (id) localStorage.setItem(RECOVERY_KEY, id);
    else localStorage.removeItem(RECOVERY_KEY);
  } catch {
    // Only a reminder.
  }
}

export function isRecoveryPending(id: string): boolean {
  try {
    return localStorage.getItem(RECOVERY_KEY) === id;
  } catch {
    return false;
  }
}

interface Fails {
  n: number;
  at: number;
}

function readFails(): Fails {
  try {
    const f = JSON.parse(localStorage.getItem(FAIL_KEY) ?? "null") as Fails | null;
    return f && typeof f.n === "number" && typeof f.at === "number" ? f : { n: 0, at: 0 };
  } catch {
    return { n: 0, at: 0 };
  }
}

/** Five free tries, then 30 s, 1 min, 2 min… up to 15 min between tries. */
export function lockoutDelayMs(n: number): number {
  if (n < 5) return 0;
  return Math.min(15 * 60_000, 30_000 * 2 ** (n - 5));
}

/** Milliseconds left before the next try is allowed (0: go ahead). */
export function waitBeforeTry(now = Date.now()): number {
  const f = readFails();
  return Math.max(0, f.at + lockoutDelayMs(f.n) - now);
}

export function recordFailure(now = Date.now()): void {
  const f = readFails();
  try {
    localStorage.setItem(FAIL_KEY, JSON.stringify({ n: f.n + 1, at: now }));
  } catch {
    // Not remembered: the passphrase derivation still makes each guess slow.
  }
}

export function clearFailures(): void {
  try {
    localStorage.removeItem(FAIL_KEY);
  } catch {
    // Nothing to do.
  }
}
