import type { VaultBlob } from "./vaultCrypto.ts";

/**
 * Whole vaults set aside (ADR 0014, 2026-12-25). When the phone and the account hold two different
 * vaults, or a file brings one back, only one can be in use. The other is not dropped: it travels inside
 * the one in use, still sealed by its own passphrase, until the driver has taken its codes back.
 */
export const MAX_ASIDE = 3;

/** The account refuses a vault above 64 KB: everything kept besides the codes in use must fit below this. */
export const MAX_BLOB_CHARS = 48_000;
/** Vaults the driver chose to forget: another copy that still holds them does not bring them back. */
const MAX_GONE = 12;

/** A vault as it is kept aside: never one inside another. */
function plain(blob: VaultBlob): VaultBlob {
  const copy = { ...blob };
  delete copy.aside;
  delete copy.gone;
  return copy;
}

/** `blob` with these vaults aside: one per id (its newest copy), latest first, within the size cap. */
export function withAside(blob: VaultBlob, vaults: readonly VaultBlob[], gone: readonly string[]): VaultBlob {
  const forgotten = [...new Set(gone)].slice(-MAX_GONE);
  const byId = new Map<string, VaultBlob>();
  for (const v of vaults) {
    if (v.id === blob.id || forgotten.includes(v.id)) continue;
    const seen = byId.get(v.id);
    if (!seen || seen.updatedAt < v.updatedAt) byId.set(v.id, plain(v));
  }
  let aside = [...byId.values()].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0)).slice(0, MAX_ASIDE);
  if (aside.length === 0 && forgotten.length === 0) return blob.aside || blob.gone ? plain(blob) : blob;
  const size = () => JSON.stringify({ ...blob, prev: [], aside, gone: forgotten }).length;
  // Too big: their own earlier versions go first, whole vaults only as a last resort.
  if (size() > MAX_BLOB_CHARS) aside = aside.map((v) => ({ ...v, prev: [] }));
  while (aside.length > 0 && size() > MAX_BLOB_CHARS) aside.pop();
  return { ...blob, aside, gone: forgotten };
}

/** What two copies of one same vault keep aside, together. */
export function joinAside(win: VaultBlob, lose: VaultBlob): VaultBlob {
  return withAside(win, [...(win.aside ?? []), ...(lose.aside ?? [])], [...(win.gone ?? []), ...(lose.gone ?? [])]);
}

/** True when `holder` already keeps `vault` aside, as it is now: nothing would be lost by using `holder`. */
export function holdsAside(holder: VaultBlob, vault: VaultBlob): boolean {
  return (holder.aside ?? []).some((v) => v.id === vault.id && v.updatedAt >= vault.updatedAt);
}
