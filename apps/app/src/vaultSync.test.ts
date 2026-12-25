import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VAULT_KEY, readLocalVault, writeLocalVault } from "./vault.ts";
import { changePassphrase, createVault, readItems, saveItems, unlockVault, type OpenVault, type VaultBlob, type VaultItem } from "./vaultCrypto.ts";
import { MAX_VERSIONS, forgetVersions, isEmptyVault, lostItems, putBack, reconcile } from "./vaultHistory.ts";
import { fetchAccountVault, syncVault } from "./vaultSync.ts";

const PASS = "bus du matin 64";
const U = "driver";
const item = (id: string, value: string, label = id): VaultItem => ({ id, kind: "autre", label, value });
const at = (s: number) => new Date(Date.UTC(2026, 11, 25, 12, 0, s));

class Phone {
  m = new Map<string, string>();
  getItem = (k: string) => this.m.get(k) ?? null;
  setItem = (k: string, v: string) => void this.m.set(k, v);
  removeItem = (k: string) => void this.m.delete(k);
}

/** The `vaults` table, with "only if unchanged since"; `onRead` and `onWrite` run just before the answer. */
class Account {
  row: { blob: unknown; updated_at: string } | null = null;
  n = 0;
  writes = 0;
  onRead: (() => void) | null = null;
  onWrite: (() => void) | null = null;
  put(blob: unknown) {
    this.writes++;
    this.row = { blob: JSON.parse(JSON.stringify(blob)) as unknown, updated_at: `r${++this.n}` };
    return this.row;
  }
  private fire(k: "onRead" | "onWrite") {
    const f = this[k];
    this[k] = null;
    f?.();
  }
  client(): SupabaseClient {
    const from = () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: () => {
            const data = this.row;
            this.fire("onRead");
            return Promise.resolve({ data, error: null });
          },
        }),
      }),
      insert: (r: { blob: unknown }) => ({
        select: () => ({
          single: () => {
            this.fire("onWrite");
            return Promise.resolve(this.row ? { data: null, error: { code: "23505" } } : { data: this.put(r.blob), error: null });
          },
        }),
      }),
      update: (r: { blob: unknown }) => ({
        eq: () => ({
          eq: (_: string, rev: string) => ({
            select: () => {
              this.fire("onWrite");
              return Promise.resolve({ data: this.row?.updated_at === rev ? [this.put(r.blob)] : [], error: null });
            },
          }),
        }),
      }),
    });
    return { from } as unknown as SupabaseClient;
  }
}

let account: Account;
let sb: SupabaseClient;
let phone: Phone;
let empty: VaultBlob;
let vault: OpenVault;

function use(p: Phone) {
  phone = p;
  vi.stubGlobal("localStorage", p);
}
const codes = async (blob: VaultBlob | null) => (blob ? (await readItems(vault.key, blob)).map((i) => i.value) : null);
const onAccount = async () => codes(await fetchAccountVault(sb, U));

beforeEach(async () => {
  account = new Account();
  sb = account.client();
  use(new Phone());
  const made = await createVault(PASS, [], at(0));
  empty = made.blob;
  vault = made.vault;
}, 30_000);
afterEach(() => vi.unstubAllGlobals());

describe("vault copy in the account", () => {
  it("sends the codes of the phone, and brings them back on an empty phone with the passphrase", async () => {
    writeLocalVault(await saveItems(empty, vault, [item("a", "1111"), item("b", "2222")], at(1)));
    expect((await syncVault(sb, U)).kind).toBe("ok");
    use(new Phone());
    expect((await syncVault(sb, U)).kind).toBe("ok");
    const back = readLocalVault();
    expect(back && (await unlockVault(back, PASS)).items.map((i) => i.value)).toEqual(["1111", "2222"]);
  }, 30_000);

  it("never lets a phone still holding the empty vault wipe the codes of the account", async () => {
    account.put(await saveItems(empty, vault, [item("a", "1111")], at(5)));
    writeLocalVault(empty);
    await syncVault(sb, U);
    expect(await codes(readLocalVault())).toEqual(["1111"]);
    expect(await onAccount()).toEqual(["1111"]);
  });

  it("keeps a code saved while the account was answering, and sends it too", async () => {
    const one = await saveItems(empty, vault, [item("a", "1111")], at(1));
    const two = await saveItems(one, vault, [item("a", "1111"), item("b", "2222")], at(2));
    const three = await saveItems(two, vault, [item("a", "1111"), item("b", "2222"), item("c", "3333")], at(3));
    account.put(empty);
    writeLocalVault(one);
    account.onRead = () => writeLocalVault(two);
    account.onWrite = () => writeLocalVault(three);
    expect((await syncVault(sb, U)).kind).toBe("ok");
    expect(await codes(readLocalVault())).toEqual(["1111", "2222", "3333"]);
    expect(await onAccount()).toEqual(["1111", "2222", "3333"]);
  });

  it("does not overwrite what another phone wrote in between", async () => {
    account.put(empty);
    writeLocalVault(await saveItems(empty, vault, [item("a", "1111")], at(1)));
    const other = await saveItems(empty, vault, [item("b", "2222")], at(2));
    account.onWrite = () => void account.put(other);
    await syncVault(sb, U);
    const blob = readLocalVault();
    expect(await codes(blob)).toEqual(["2222"]);
    // The code of this phone is still there, one tap away, on both sides.
    for (const b of [blob, await fetchAccountVault(sb, U)]) expect(await codes(b?.prev?.[0] ? { ...empty, data: b.prev[0].data } : null)).toEqual(["1111"]);
  });

  it("writes nothing when both copies are the same", async () => {
    writeLocalVault(await saveItems(empty, vault, [item("a", "1111")], at(1)));
    await syncVault(sb, U);
    const { writes } = account;
    await syncVault(sb, U);
    expect(account.writes).toBe(writes);
  });

  it("leaves two different vaults alone until the driver chooses", async () => {
    const other = (await createVault("bus du soir 65", [item("z", "9999")], at(9))).blob;
    account.put(other);
    writeLocalVault(empty);
    expect((await syncVault(sb, U)).kind).toBe("choose");
    expect(readLocalVault()?.id).toBe(empty.id);
    expect((await fetchAccountVault(sb, U))?.id).toBe(other.id);
    expect((await syncVault(sb, U, "remote")).kind).toBe("ok");
    expect(readLocalVault()?.id).toBe(other.id);
  }, 30_000);

  it("refuses to write over an account copy it cannot read", async () => {
    account.put({ v: 99, from: "a newer app" });
    writeLocalVault(empty);
    await expect(syncVault(sb, U)).rejects.toThrow();
    expect(account.writes).toBe(1);
    expect(phone.getItem(VAULT_KEY)).not.toBeNull();
  });
});

describe("earlier contents of the vault", () => {
  it("finds an erased and a changed code again, and puts them back", async () => {
    const full = await saveItems(empty, vault, [item("a", "1111", "PIN"), item("b", "2222", "Pompe")], at(1));
    const now = [item("a", "4444", "PIN")];
    const blob = await saveItems(full, vault, now, at(2));
    const versions = await Promise.all((blob.prev ?? []).map(async (v) => ({ at: v.at, items: await readItems(vault.key, v) })));
    const lost = lostItems(now, versions);
    expect(lost.map((l) => l.item.value)).toEqual(["1111", "2222"]);
    expect(putBack(now, item("b", "2222", "Pompe")).map((i) => i.value)).toEqual(["4444", "2222"]);
    expect(putBack(now, item("a", "1111", "PIN")).map((i) => i.value)).toEqual(["1111"]);
    expect(JSON.stringify(blob)).not.toMatch(/1111|2222|4444|Pompe/);
  });

  it("opens them after a change of passphrase, keeps the last ones only, and skips empty ones", async () => {
    let blob = empty;
    for (let i = 1; i <= MAX_VERSIONS + 4; i++) blob = await saveItems(blob, vault, [item("a", `v${i}`)], at(i));
    expect(blob.prev).toHaveLength(MAX_VERSIONS);
    const moved = await changePassphrase(blob, { passphrase: PASS }, "bus du soir 65!");
    const open = await unlockVault(moved, "bus du soir 65!");
    const first = moved.prev?.[0];
    expect(first && (await readItems(open.key, first))[0]?.value).toBe(`v${MAX_VERSIONS + 3}`);
    expect((await saveItems(empty, vault, [item("a", "1")], at(1))).prev).toEqual([]);
  }, 30_000);

  it("stays under what the account accepts, even with a very full vault", async () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ ...item(`i${i}`, "x".repeat(200)), note: "n".repeat(200) }));
    let blob = empty;
    for (let i = 1; i < 6; i++) blob = await saveItems(blob, vault, [...many, item("a", `${i}`)], at(i));
    expect(JSON.stringify(blob).length).toBeLessThan(65_536);
  });

  it("forgets them for good when asked, whatever the other copy still holds", async () => {
    const one = await saveItems(empty, vault, [item("a", "1111")], at(1));
    const two = await saveItems(one, vault, [], at(2));
    const clean = forgetVersions(two, at(3));
    expect(clean.prev).toEqual([]);
    for (const older of [one, two]) expect(reconcile(clean, older).prev).toEqual([]);
  });

  it("dates a save after the one it replaces, even with a phone clock that runs behind", async () => {
    const one = await saveItems(empty, vault, [item("a", "1111")], at(50));
    const late = await saveItems(one, vault, [item("a", "2222")], at(10));
    expect(late.updatedAt > one.updatedAt).toBe(true);
    expect(await codes(reconcile(one, late))).toEqual(["2222"]);
  });

  it("knows an empty vault from its size, without opening it", async () => {
    expect(isEmptyVault(empty)).toBe(true);
    expect(isEmptyVault(await saveItems(empty, vault, [item("a", "1")], at(1)))).toBe(false);
  });
});
