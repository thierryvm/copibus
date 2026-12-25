import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { MAX_ASIDE, holdsAside } from "./vaultAside.ts";
import { isUncopied, markCopied, readLocalVault, writeLocalVault } from "./vault.ts";
import { createVault, parseVaultBlob, saveItems, unlockVault, type OpenVault, type VaultBlob, type VaultItem } from "./vaultCrypto.ts";
import { forgetAside, reconcile, sameCopy, setAside, swapAside, takeCodes } from "./vaultHistory.ts";
import { bringBack, readVaultFile, vaultFileText } from "./vaultFile.ts";
import { syncVault } from "./vaultSync.ts";
import { onlyOnThisPhone } from "./useVaultCare.ts";

const OLD = "bus du matin 64";
const NEW = "bus du soir 65!";
const U = "driver";
const item = (id: string, value: string, label = id): VaultItem => ({ id, kind: "autre", label, value });
const at = (s: number) => new Date(Date.UTC(2026, 11, 25, 12, 0, s));
const need = <T>(x: T | null | undefined): T => {
  if (x === null || x === undefined) throw new Error("missing");
  return x;
};

/** The `vaults` table, reduced to one row written only if unchanged. */
class Account {
  row: { blob: unknown; updated_at: string } | null = null;
  n = 0;
  down = false;
  put(blob: unknown) {
    this.row = { blob: JSON.parse(JSON.stringify(blob)) as unknown, updated_at: `r${++this.n}` };
    return this.row;
  }
  get blob() {
    return need(parseVaultBlob(this.row?.blob));
  }
  client(): SupabaseClient {
    const failed = { data: null, error: { code: "network" } };
    const from = () => ({
      select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: this.row, error: null }) }) }),
      insert: (r: { blob: unknown }) => ({ select: () => ({ single: () => Promise.resolve(this.down ? failed : { data: this.put(r.blob), error: null }) }) }),
      update: (r: { blob: unknown }) => ({
        eq: () => ({
          eq: (_: string, rev: string) => ({
            select: () => Promise.resolve(this.down ? failed : { data: this.row?.updated_at === rev ? [this.put(r.blob)] : [], error: null }),
          }),
        }),
      }),
    });
    return { from } as unknown as SupabaseClient;
  }
}

function freshPhone() {
  const m = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  });
}

let old: VaultBlob;
let fresh: VaultBlob;
let empty: VaultBlob;
let freshOpen: OpenVault;
let account: Account;
let sb: SupabaseClient;

beforeAll(async () => {
  const a = await createVault(OLD, [], at(0));
  old = await saveItems(a.blob, a.vault, [item("a", "1111", "PIN"), item("b", "2222", "Pompe")], at(1));
  const b = await createVault(NEW, [], at(5));
  empty = b.blob;
  freshOpen = b.vault;
  fresh = await saveItems(b.blob, b.vault, [item("a", "3333", "PIN")], at(6));
}, 30_000);
beforeEach(() => {
  account = new Account();
  sb = account.client();
  freshPhone();
});
afterEach(() => vi.unstubAllGlobals());

const asideCodes = async (blob: VaultBlob, pass: string) => (await unlockVault(need(blob.aside?.[0]), pass)).items.map((i) => i.value);

describe("a vault replaced by another", () => {
  it.each(["local", "remote"] as const)("is kept aside with its codes, on the phone and in the account (%s kept)", async (keep) => {
    account.put(old);
    writeLocalVault(fresh);
    expect((await syncVault(sb, U, keep)).kind).toBe("ok");
    const [kept, dropped] = keep === "local" ? [fresh, OLD] : [old, NEW];
    for (const blob of [need(readLocalVault()), account.blob]) {
      expect(blob.id).toBe(kept.id);
      expect(await asideCodes(blob, dropped)).toEqual(keep === "local" ? ["1111", "2222"] : ["3333"]);
    }
  }, 30_000);

  it("is not asked about again on a phone that still uses it", async () => {
    account.put(old);
    writeLocalVault(fresh);
    await syncVault(sb, U, "local");
    freshPhone();
    writeLocalVault(old);
    expect((await syncVault(sb, U)).kind).toBe("ok");
    expect(readLocalVault()?.id).toBe(fresh.id);
  });

  it("takes along what that phone kept aside itself", async () => {
    account.put(setAside(fresh, old, at(10)));
    writeLocalVault({ ...old, aside: [{ ...fresh, id: "third" }] });
    expect((await syncVault(sb, U)).kind).toBe("ok");
    expect(account.blob.aside?.map((v) => v.id).sort()).toEqual([old.id, "third"].sort());
  });

  it("asks again when that phone changed a code since", async () => {
    account.put(setAside(fresh, old, at(10)));
    writeLocalVault({ ...old, updatedAt: at(20).toISOString() });
    expect((await syncVault(sb, U)).kind).toBe("choose");
  });

  it("keeps the choice made without network, and sends it later", async () => {
    account.put(old);
    writeLocalVault(fresh);
    account.down = true;
    await expect(syncVault(sb, U, "local")).rejects.toBeTruthy();
    account.down = false;
    expect((await syncVault(sb, U)).kind).toBe("ok");
    expect(account.blob.id).toBe(fresh.id);
    expect(holdsAside(account.blob, old)).toBe(true);
  });

  it("can take its place back, and the swap reaches the account", async () => {
    account.put(old);
    writeLocalVault(fresh);
    await syncVault(sb, U, "local");
    writeLocalVault(swapAside(need(readLocalVault()), old.id));
    expect((await syncVault(sb, U)).kind).toBe("ok");
    expect(account.blob.id).toBe(old.id);
    expect(await asideCodes(account.blob, NEW)).toEqual(["3333"]);
  }, 30_000);

  it("is really forgotten when asked, whatever the other copy still holds", () => {
    const both = setAside(fresh, old, at(10));
    const clean = forgetAside(both, old.id, at(11));
    expect(clean.aside).toEqual([]);
    expect(reconcile(clean, both).aside).toEqual([]);
    expect(reconcile(both, clean).aside).toEqual([]);
    expect(holdsAside(setAside(clean, old, at(12)), old)).toBe(true);
  });

  it("is not kept when it never held a code, but what it kept aside is", () => {
    expect(setAside(old, empty, at(10)).aside ?? []).toEqual([]);
    expect(holdsAside(setAside(old, setAside(empty, fresh.id === empty.id ? { ...fresh, id: "third" } : fresh, at(9)), at(10)), { ...fresh, id: "third" })).toBe(true);
  });

  it("stays through a save, a round trip and an update of the vault in use", async () => {
    const both = setAside(fresh, old, at(10));
    const saved = await saveItems(both, freshOpen, [item("a", "4444", "PIN")], at(11));
    const back = need(parseVaultBlob(JSON.parse(JSON.stringify(saved))));
    expect(holdsAside(back, old)).toBe(true);
    expect(sameCopy(back, saved)).toBe(true);
    expect(sameCopy(both, fresh)).toBe(false);
  });

  it("never makes the vault too big for the account", async () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ ...item(`i${i}`, "x".repeat(200)), note: "n".repeat(200) }));
    let big = await saveItems(empty, freshOpen, many, at(20));
    for (let i = 0; i < 5; i++) big = await saveItems(big, freshOpen, [...many, item("a", `${i}`)], at(21 + i));
    let blob = old;
    for (let i = 0; i < 5; i++) blob = setAside(blob, { ...big, id: `v${i}`, updatedAt: at(30 + i).toISOString() }, at(40 + i));
    expect(JSON.stringify(blob).length).toBeLessThan(65_536);
    expect(need(blob.aside).length).toBeLessThanOrEqual(MAX_ASIDE);
    expect(blob.data).toEqual(old.data);
  });

  it("hands its codes over without doubling or overwriting any", () => {
    let n = 0;
    const got = takeCodes([item("a", "3333", "PIN"), item("c", "9", "Casier")], [item("a", "1111", "PIN"), item("b", "2222", "Pompe"), item("x", "9", "Casier")], () => `new${++n}`);
    expect(got.map((i) => `${i.label}=${i.value}`)).toEqual(["PIN=3333", "Casier=9", "PIN (ancien)=1111", "Pompe=2222"]);
    expect(new Set(got.map((i) => i.id)).size).toBe(4);
    expect(takeCodes(got, [item("a", "1111", "PIN")], () => "again")).toHaveLength(4);
  });
});

describe("a vault kept in a file", () => {
  it("comes back on an empty phone with the same passphrase, without any account", async () => {
    const text = vaultFileText(old, at(9));
    expect(text).not.toMatch(/1111|2222|Pompe/);
    expect(bringBack(need(readVaultFile(text)))).toBe("restored");
    expect((await unlockVault(need(readLocalVault()), OLD)).items.map((i) => i.value)).toEqual(["1111", "2222"]);
  }, 30_000);

  it("never writes over what the phone holds", async () => {
    writeLocalVault(fresh);
    expect(bringBack(old)).toBe("aside");
    expect(readLocalVault()?.data).toEqual(fresh.data);
    expect(await asideCodes(need(readLocalVault()), OLD)).toEqual(["1111", "2222"]);
    freshPhone();
    writeLocalVault(fresh);
    expect(bringBack(empty)).toBe("joined");
    expect(readLocalVault()?.data).toEqual(fresh.data);
  }, 30_000);

  it("reads « Télécharger mes données » too, and refuses anything else", () => {
    expect(readVaultFile(JSON.stringify({ vault_encrypted: { blob: old, updated_at: "x" } }))?.id).toBe(old.id);
    for (const bad of ["", "hello", "null", "[]", "{}", JSON.stringify({ vault: { ...old, kdf: { ...old.kdf, iter: 1 } } }), JSON.stringify({ vault: { ...old, kdf: { ...old.kdf, iter: 1e12 } } })])
      expect(readVaultFile(bad)).toBeNull();
  });
});

describe("the reminder that codes are only on this phone", () => {
  const HOUR = 3_600_000;
  it("shows without an account until a copy exists, and again after a change", () => {
    const now = at(30).getTime();
    expect(onlyOnThisPhone(old, false, now, 0)).toBe(true);
    markCopied(old);
    expect(isUncopied(old)).toBe(false);
    expect(onlyOnThisPhone(old, false, now, 0)).toBe(false);
    expect(onlyOnThisPhone({ ...old, updatedAt: at(29).toISOString() }, false, now, 0)).toBe(true);
    expect(onlyOnThisPhone(empty, false, now, 0)).toBe(false);
    expect(onlyOnThisPhone(null, false, now, 0)).toBe(false);
  });

  it("leaves a signed-in phone the time to copy, then speaks up, and ends once the account has answered", async () => {
    const saved = Date.parse(old.updatedAt);
    expect(onlyOnThisPhone(old, true, saved + HOUR / 2, HOUR)).toBe(false);
    expect(onlyOnThisPhone(old, true, saved + 2 * HOUR, 5_000)).toBe(false);
    expect(onlyOnThisPhone(old, true, saved + 2 * HOUR, HOUR)).toBe(true);
    writeLocalVault(old);
    await syncVault(sb, U);
    expect(onlyOnThisPhone(old, true, saved + 2 * HOUR, HOUR)).toBe(false);
  });
});
