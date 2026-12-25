/**
 * The driver's vault (ADR 0014): staff number, green-card PIN, diesel pump code…
 * Encrypted on the phone, end to end: the server, the repository and the logs
 * only ever see the blob below.
 *
 * - One random AES-GCM 256 data key per vault.
 * - That key is wrapped twice: by a key derived from the vault passphrase
 *   (PBKDF2-SHA256, 600 000 rounds, OWASP 2023) and by a key derived from a
 *   random recovery code shown once (125 bits, so fewer rounds are enough).
 * - Every ciphertext is bound to its role by AES-GCM additional data, so a
 *   wrapped key cannot be swapped for the data, or the other way round.
 */

import { keepVersion, laterThan, parseVersions, type VaultVersion } from "./vaultHistory.ts";

export const VAULT_VERSION = 1;
export const PASS_ITERATIONS = 600_000;
export const RECOVERY_ITERATIONS = 100_000;
/** The passphrase guards secrets the server keeps: long enough to resist an offline guess. */
export const MIN_PASSPHRASE = 10;

export type VaultItemKind = "matricule" | "pin_carte" | "code_pompe" | "autre";

export interface VaultItem {
  id: string;
  kind: VaultItemKind;
  label: string;
  value: string;
  note?: string;
}

export interface Sealed {
  iv: string;
  ct: string;
}

export interface VaultBlob {
  v: typeof VAULT_VERSION;
  /** Random, tells two vaults apart when a phone and the account disagree. */
  id: string;
  kdf: { alg: "PBKDF2-SHA256"; iter: number; salt: string; recIter: number; recSalt: string };
  pass: Sealed;
  recovery: Sealed;
  data: Sealed;
  updatedAt: string;
  /** Earlier contents, newest first (see vaultHistory.ts). */
  prev?: VaultVersion[];
  /** Earlier contents up to this date were dropped on purpose. */
  forgotAt?: string;
  /** Other vaults kept inside this one, each sealed by its own passphrase (see vaultAside.ts). */
  aside?: VaultBlob[];
  /** Ids of the vaults once kept aside and dropped on purpose. */
  gone?: string[];
}

const AAD = {
  pass: "copibus-vault-v1:pass",
  recovery: "copibus-vault-v1:recovery",
  data: "copibus-vault-v1:data",
} as const;

const enc = new TextEncoder();
const dec = new TextDecoder();

function subtle(): SubtleCrypto {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error("WebCrypto unavailable (the vault needs HTTPS)");
  return s;
}

export function toB64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

export function fromB64(text: string): Uint8Array<ArrayBuffer> {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function random(n: number): Uint8Array<ArrayBuffer> {
  return globalThis.crypto.getRandomValues(new Uint8Array(n));
}

/** Crockford base32: no I, L, O or U, so a code read aloud or copied by hand is not misread. */
const B32 = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** 25 random symbols (125 bits), shown in five groups of five. */
export function newRecoveryCode(): string {
  const bytes = random(25);
  const chars = [...bytes].map((b) => B32[b & 31]).join("");
  const groups: string[] = [];
  for (let i = 0; i < chars.length; i += 5) groups.push(chars.slice(i, i + 5));
  return groups.join("-");
}

/** What the driver types back: case, spaces, dashes and look-alike letters do not matter. */
export function normalizeRecoveryCode(code: string): string {
  return code
    .toUpperCase()
    .replace(/[\s-]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
}

async function deriveKey(secret: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const base = await subtle().importKey("raw", enc.encode(secret.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
  return subtle().deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, base, { name: "AES-GCM", length: 256 }, false, [
    "encrypt",
    "decrypt",
  ]);
}

export async function seal(key: CryptoKey, plain: Uint8Array<ArrayBuffer>, aad: string): Promise<Sealed> {
  const iv = random(12);
  const ct = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(aad) }, key, plain));
  return { iv: toB64(iv), ct: toB64(ct) };
}

export async function open(key: CryptoKey, box: Sealed, aad: string): Promise<Uint8Array<ArrayBuffer>> {
  const plain = await subtle().decrypt({ name: "AES-GCM", iv: fromB64(box.iv), additionalData: enc.encode(aad) }, key, fromB64(box.ct));
  return new Uint8Array(plain);
}

export function importDataKey(raw: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  // Not extractable: once the vault is open, nothing in the page can read the key back out.
  return subtle().importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

/** An open vault: its items and the key that seals the next save. */
export interface OpenVault {
  key: CryptoKey;
  items: VaultItem[];
}

export class WrongSecretError extends Error {
  constructor() {
    super("wrong vault passphrase or recovery code");
  }
}

/** A new, empty vault; returns the blob to keep and the recovery code to show once. */
export async function createVault(passphrase: string, items: VaultItem[] = [], now = new Date()): Promise<{ blob: VaultBlob; recoveryCode: string; vault: OpenVault }> {
  if (passphrase.length < MIN_PASSPHRASE) throw new Error("passphrase too short");
  const raw = random(32);
  const salt = random(16);
  const recSalt = random(16);
  const recoveryCode = newRecoveryCode();
  const [passKey, recKey, key] = await Promise.all([
    deriveKey(passphrase, salt, PASS_ITERATIONS),
    deriveKey(normalizeRecoveryCode(recoveryCode), recSalt, RECOVERY_ITERATIONS),
    importDataKey(raw),
  ]);
  const [pass, recovery, data] = await Promise.all([
    seal(passKey, raw, AAD.pass),
    seal(recKey, raw, AAD.recovery),
    seal(key, enc.encode(JSON.stringify(items)), AAD.data),
  ]);
  raw.fill(0);
  const blob: VaultBlob = {
    v: VAULT_VERSION,
    id: toB64(random(9)),
    kdf: { alg: "PBKDF2-SHA256", iter: PASS_ITERATIONS, salt: toB64(salt), recIter: RECOVERY_ITERATIONS, recSalt: toB64(recSalt) },
    pass,
    recovery,
    data,
    updatedAt: now.toISOString(),
  };
  return { blob, recoveryCode, vault: { key, items } };
}

async function unwrapRaw(blob: VaultBlob, secret: string, by: "pass" | "recovery"): Promise<Uint8Array<ArrayBuffer>> {
  const key =
    by === "pass"
      ? await deriveKey(secret, fromB64(blob.kdf.salt), blob.kdf.iter)
      : await deriveKey(normalizeRecoveryCode(secret), fromB64(blob.kdf.recSalt), blob.kdf.recIter);
  try {
    return await open(key, blob[by], AAD[by]);
  } catch {
    throw new WrongSecretError();
  }
}

/** The codes of a vault already open: its key does not change from one save to the next. */
export async function readItems(key: CryptoKey, blob: Pick<VaultBlob, "data">): Promise<VaultItem[]> {
  const parsed: unknown = JSON.parse(dec.decode(await open(key, blob.data, AAD.data)));
  if (!Array.isArray(parsed)) throw new Error("vault data is not a list");
  return parsed.filter(isItem);
}

/** Opens the vault with its passphrase. Throws WrongSecretError on a wrong one. */
export async function unlockVault(blob: VaultBlob, passphrase: string): Promise<OpenVault> {
  const raw = await unwrapRaw(blob, passphrase, "pass");
  const key = await importDataKey(raw);
  raw.fill(0);
  return { key, items: await readItems(key, blob) };
}

/** Opens the vault with its recovery code (forgotten passphrase), without changing anything. */
export async function unlockVaultWithRecovery(blob: VaultBlob, recoveryCode: string): Promise<OpenVault> {
  const raw = await unwrapRaw(blob, recoveryCode, "recovery");
  const key = await importDataKey(raw);
  raw.fill(0);
  return { key, items: await readItems(key, blob) };
}

/** Seals new items into the blob; the wrapped keys stay as they are, and the content replaced is kept as an earlier version. */
export async function saveItems(blob: VaultBlob, vault: Pick<OpenVault, "key">, items: VaultItem[], now = new Date()): Promise<VaultBlob> {
  const data = await seal(vault.key, enc.encode(JSON.stringify(items)), AAD.data);
  return keepVersion({ ...blob, data, updatedAt: laterThan(blob, now) }, blob);
}

/**
 * New passphrase, proven by the old one or by the recovery code (forgotten
 * passphrase). The data key does not change, so a copy kept elsewhere still opens.
 */
export async function changePassphrase(blob: VaultBlob, proof: { passphrase: string } | { recoveryCode: string }, next: string, now = new Date()): Promise<VaultBlob> {
  if (next.length < MIN_PASSPHRASE) throw new Error("passphrase too short");
  const raw = "passphrase" in proof ? await unwrapRaw(blob, proof.passphrase, "pass") : await unwrapRaw(blob, proof.recoveryCode, "recovery");
  const salt = random(16);
  const passKey = await deriveKey(next, salt, PASS_ITERATIONS);
  const pass = await seal(passKey, raw, AAD.pass);
  raw.fill(0);
  return { ...blob, kdf: { ...blob.kdf, iter: PASS_ITERATIONS, salt: toB64(salt) }, pass, updatedAt: laterThan(blob, now) };
}

/** A fresh recovery code (the old one stops working), proven by the passphrase. */
export async function renewRecoveryCode(blob: VaultBlob, passphrase: string, now = new Date()): Promise<{ blob: VaultBlob; recoveryCode: string }> {
  const raw = await unwrapRaw(blob, passphrase, "pass");
  const recSalt = random(16);
  const recoveryCode = newRecoveryCode();
  const recKey = await deriveKey(normalizeRecoveryCode(recoveryCode), recSalt, RECOVERY_ITERATIONS);
  const recovery = await seal(recKey, raw, AAD.recovery);
  raw.fill(0);
  return { blob: { ...blob, kdf: { ...blob.kdf, recIter: RECOVERY_ITERATIONS, recSalt: toB64(recSalt) }, recovery, updatedAt: laterThan(blob, now) }, recoveryCode };
}

const KINDS: readonly VaultItemKind[] = ["matricule", "pin_carte", "code_pompe", "autre"];

function isItem(x: unknown): x is VaultItem {
  if (typeof x !== "object" || x === null) return false;
  const o = x as Record<string, unknown>;
  return (
    typeof o.id === "string" &&
    typeof o.label === "string" &&
    typeof o.value === "string" &&
    KINDS.includes(o.kind as VaultItemKind) &&
    (o.note === undefined || typeof o.note === "string")
  );
}

function isSealed(x: unknown): x is Sealed {
  return typeof x === "object" && x !== null && typeof (x as Sealed).iv === "string" && typeof (x as Sealed).ct === "string";
}

/** A sealed box read from outside, or null. */
export function parseSealed(x: unknown): Sealed | null {
  return isSealed(x) ? x : null;
}

/** Far above what Copibus ever writes: a crafted file must not freeze the phone. */
const MAX_ITERATIONS = 5_000_000;

/** Shape check of a blob read from the phone, the account or a file; never trusts it further. */
export function parseVaultBlob(x: unknown): VaultBlob | null {
  if (typeof x !== "object" || x === null) return null;
  const o = x as Record<string, unknown>;
  const kdf = o.kdf as Record<string, unknown> | undefined;
  if (o.v !== VAULT_VERSION || typeof o.id !== "string" || typeof o.updatedAt !== "string") return null;
  if (!kdf || kdf.alg !== "PBKDF2-SHA256" || typeof kdf.salt !== "string" || typeof kdf.recSalt !== "string") return null;
  // A blob that asks for few rounds would make a guess cheap: refuse it rather than open it.
  if (typeof kdf.iter !== "number" || kdf.iter < PASS_ITERATIONS || typeof kdf.recIter !== "number" || kdf.recIter < RECOVERY_ITERATIONS) return null;
  if (kdf.iter > MAX_ITERATIONS || kdf.recIter > MAX_ITERATIONS) return null;
  if (!isSealed(o.pass) || !isSealed(o.recovery) || !isSealed(o.data)) return null;
  const blob = { ...(o as unknown as VaultBlob) };
  if (o.prev !== undefined) blob.prev = parseVersions(o.prev);
  if (o.aside !== undefined)
    blob.aside = (Array.isArray(o.aside) ? o.aside : []).flatMap((a: unknown) => {
      const inner = typeof a === "object" && a !== null ? parseVaultBlob({ ...a, aside: undefined, gone: undefined }) : null;
      return inner ? [inner] : [];
    });
  if (o.gone !== undefined) blob.gone = (Array.isArray(o.gone) ? o.gone : []).filter((g): g is string => typeof g === "string");
  return blob;
}
