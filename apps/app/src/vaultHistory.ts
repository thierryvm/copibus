import { MAX_BLOB_CHARS, joinAside, withAside } from "./vaultAside.ts";
import type { Sealed, VaultBlob, VaultItem } from "./vaultCrypto.ts";

/**
 * The earlier contents of the vault (ADR 0014, 2026-12-25): each save keeps the one it replaces, still
 * sealed by the vault's own key and inside the same blob. It follows the vault into the account, and a
 * code erased or overwritten by mistake, or by a bug, can be put back.
 */
export interface VaultVersion {
  data: Sealed;
  /** When this content had been saved. */
  at: string;
}

export const MAX_VERSIONS = 8;

/** "[]" sealed: 2 bytes and the 16 of the AES-GCM tag, in base64. */
const EMPTY_CT_CHARS = 24;

/** True when the vault holds no code at all. Told from its size: nothing is decrypted. */
export function isEmptyVault(blob: Pick<VaultBlob, "data">): boolean {
  return blob.data.ct.length <= EMPTY_CT_CHARS;
}

/** `blob` with these versions, newest first, without doubles nor empty ones, and within the size cap. */
function withVersions(blob: VaultBlob, versions: readonly VaultVersion[]): VaultBlob {
  const seen = new Set([blob.data.ct]);
  const prev = [...versions]
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
    .filter((v) => !isEmptyVault(v) && !seen.has(v.data.ct) && seen.add(v.data.ct))
    .slice(0, MAX_VERSIONS);
  // The oldest versions go first when the vault gets too big for the account.
  while (prev.length > 0 && JSON.stringify({ ...blob, prev }).length > MAX_BLOB_CHARS) prev.pop();
  return { ...blob, prev };
}

/** `next` replaces `old`: what `old` held stays within reach. */
export function keepVersion(next: VaultBlob, old: VaultBlob): VaultBlob {
  return withVersions(next, [{ data: old.data, at: old.updatedAt }, ...(old.prev ?? [])]);
}

/** Later than `blob` even when this phone's clock is behind: the newest save must win. */
export function laterThan(blob: Pick<VaultBlob, "updatedAt">, now: Date): string {
  const before = Date.parse(blob.updatedAt);
  return new Date(Number.isNaN(before) ? now.getTime() : Math.max(now.getTime(), before + 1)).toISOString();
}

/** Drops the earlier contents for good; a copy that still holds them will not bring them back. */
export function forgetVersions(blob: VaultBlob, now = new Date()): VaultBlob {
  const updatedAt = laterThan(blob, now);
  return { ...blob, prev: [], forgotAt: updatedAt, updatedAt };
}

/**
 * The phone's and the account's copies of one same vault: the newest wins. If the other one held
 * something the winner never knew (saved on two phones), it joins the earlier versions.
 */
export function reconcile(local: VaultBlob, remote: VaultBlob): VaultBlob {
  const [newest, lose] = remote.updatedAt > local.updatedAt ? [remote, local] : [local, remote];
  const win = joinAside(newest, lose);
  const known = win.data.ct === lose.data.ct || (win.prev ?? []).some((v) => v.data.ct === lose.data.ct);
  if (known || isEmptyVault(lose) || lose.updatedAt <= (win.forgotAt ?? "")) return win;
  return withVersions(win, [{ data: lose.data, at: lose.updatedAt }, ...(win.prev ?? [])]);
}

/**
 * `keep` becomes the vault in use and `other`, a different vault, is set aside in it. Dated after both,
 * so that no other copy takes the choice back.
 */
export function setAside(keep: VaultBlob, other: VaultBlob, now = new Date()): VaultBlob {
  const holdsCodes = !isEmptyVault(other) || (other.prev ?? []).length > 0;
  const vaults = [...(holdsCodes ? [other] : []), ...(other.aside ?? []), ...(keep.aside ?? [])];
  const gone = [...(keep.gone ?? []), ...(other.gone ?? [])].filter((id) => id !== other.id && id !== keep.id);
  const updatedAt = laterThan(keep.updatedAt > other.updatedAt ? keep : other, now);
  const next = withAside({ ...keep, updatedAt }, vaults, gone);
  return withVersions(next, next.prev ?? []);
}

/** Drops a vault kept aside, for good. */
export function forgetAside(blob: VaultBlob, id: string, now = new Date()): VaultBlob {
  return withAside({ ...blob, updatedAt: laterThan(blob, now) }, blob.aside ?? [], [...(blob.gone ?? []), id]);
}

/** Goes back to a vault kept aside; the one in use takes its place there. */
export function swapAside(blob: VaultBlob, id: string, now = new Date()): VaultBlob | null {
  const back = blob.aside?.find((v) => v.id === id);
  return back ? setAside(back, blob, now) : null;
}

/** Same content, same date, same earlier versions (the account reorders the keys: no text comparison). */
export function sameCopy(a: VaultBlob, b: VaultBlob): boolean {
  const print = (v: VaultBlob) => [v.id, v.updatedAt, v.data.ct, v.pass.ct, v.recovery.ct, ...(v.prev ?? []).map((p) => p.data.ct), "aside", ...(v.aside ?? []).map((a) => `${a.id}@${a.updatedAt}`), "gone", ...(v.gone ?? [])].join("|");
  return print(a) === print(b);
}

export interface LostItem {
  item: VaultItem;
  /** Last time it was seen in the vault. */
  at: string;
}

/** Codes of the earlier versions that are no longer in the vault as they were, latest first. */
export function lostItems(current: readonly VaultItem[], versions: readonly { at: string; items: readonly VaultItem[] }[]): LostItem[] {
  const print = (i: VaultItem) => `${i.label}|${i.value}`;
  const seen = new Set(current.map(print));
  const out: LostItem[] = [];
  for (const v of versions)
    for (const item of v.items) {
      if (seen.has(print(item))) continue;
      seen.add(print(item));
      out.push({ item, at: v.at });
    }
  return out;
}

/** Puts one back: over its later value if the code is still there, else at the end. */
export function putBack(items: readonly VaultItem[], lost: VaultItem): VaultItem[] {
  return items.some((i) => i.id === lost.id) ? items.map((i) => (i.id === lost.id ? lost : i)) : [...items, lost];
}

/** Adds the codes of another vault to these; the ones already there, same name and same code, are not doubled. */
export function takeCodes(items: readonly VaultItem[], other: readonly VaultItem[], newId: () => string): VaultItem[] {
  const out = [...items];
  for (const item of other) {
    if (out.some((i) => i.label === item.label && i.value === item.value)) continue;
    const label = out.some((i) => i.label === item.label) ? `${item.label.slice(0, 30)} (ancien)` : item.label;
    if (out.some((i) => i.label === label && i.value === item.value)) continue;
    out.push({ ...item, label, id: out.some((i) => i.id === item.id) ? newId() : item.id });
  }
  return out;
}

/** Versions read from outside: the badly shaped ones are left out, the vault still opens. */
export function parseVersions(x: unknown): VaultVersion[] {
  if (!Array.isArray(x)) return [];
  return x.filter((v): v is VaultVersion => {
    const o = v as { at?: unknown; data?: { iv?: unknown; ct?: unknown } } | null;
    return typeof o?.at === "string" && typeof o.data?.iv === "string" && typeof o.data.ct === "string";
  });
}
