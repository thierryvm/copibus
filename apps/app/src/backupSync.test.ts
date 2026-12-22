import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newBackupKey, openBackupKey } from "./backupCrypto.ts";
import { ok, readMeta, type BackupMeta } from "./backupSnapshot.ts";
import { createVault, type OpenVault, type VaultBlob } from "./vaultCrypto.ts";

const keys = vi.hoisted(() => ({ held: null as CryptoKey | null }));
vi.mock("./backupKeyStore.ts", () => ({
  loadBackupKey: () => Promise.resolve(keys.held),
  saveBackupKey: (_: string, k: CryptoKey) => {
    keys.held = k;
    return Promise.resolve(true);
  },
}));
const { alignBackup, backupCutOff, backupNeedsCare, fetchBackupRow, manualBackupMessage, matchVault, syncBackup } = await import("./backup.ts");
const { storeScannedVersion, readHistory } = await import("./scanSave.ts");
const { parseStored, readUpdates } = await import("./data.ts");

class Phone {
  private m = new Map<string, string>();
  get length() {
    return this.m.size;
  }
  key = (i: number) => [...this.m.keys()][i] ?? null;
  getItem = (k: string) => this.m.get(k) ?? null;
  setItem = (k: string, v: string) => void this.m.set(k, v);
  removeItem = (k: string) => void this.m.delete(k);
}

/** The two tables, with the "only if unchanged since" rule of the real one. */
class Account {
  rows: Record<string, { blob: unknown; updated_at: string } | undefined> = {};
  n = 0;
  client(): SupabaseClient {
    const from = (table: string) => {
      const write = (blob: unknown) => (this.rows[table] = { blob: JSON.parse(JSON.stringify(blob)) as unknown, updated_at: `r${++this.n}` });
      return {
        select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: this.rows[table] ?? null, error: null }) }) }),
        insert: (r: { blob: unknown }) => ({
          select: () => ({ single: () => Promise.resolve(this.rows[table] ? { data: null, error: { code: "23505" } } : { data: write(r.blob), error: null }) }),
        }),
        update: (r: { blob: unknown }) => ({
          eq: () => ({ eq: (_: string, rev: string) => ({ select: () => Promise.resolve({ data: this.rows[table]?.updated_at === rev ? [write(r.blob)] : [], error: null }) }) }),
        }),
      };
    };
    return { from } as unknown as SupabaseClient;
  }
}

const U = "driver";
let account: Account;
let sb: SupabaseClient;
let phone: Phone;
let vault: { blob: VaultBlob; vault: OpenVault };
let now = 1_000_000;

function use(p: Phone) {
  phone = p;
  vi.stubGlobal("window", { localStorage: p, dispatchEvent: () => true });
  vi.stubGlobal("localStorage", p);
}
const sync = async (options = {}) => {
  now += 1000;
  if (!keys.held) throw new Error("no key");
  return syncBackup(sb, U, keys.held, options);
};
const version = (id: string, days: number[], service = "299") => ({
  id,
  service,
  days,
  dayCode: "N3",
  entries: [
    { start: "06:00", kind: "COM", place: "A", vehicle: "7001", line: "64", course: "64-2" },
    { start: "07:00", kind: "end", place: "B", vehicle: null },
  ],
});
const scan = (id: string, days: number[]) => {
  now += 1000;
  expect(storeScannedVersion(version(id, days) as never).ok).toBe(true);
};
const services = () => {
  const d = parseStored(phone.getItem("copibus.duties"));
  return d.state === "ok" ? d.versions.map((v) => v.id).sort() : d.state;
};

beforeEach(async () => {
  now = 1_000_000;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  account = new Account();
  sb = account.client();
  use(new Phone());
  vault = await createVault("bus du matin 64");
  account.rows.vaults = { blob: vault.blob, updated_at: "v1" };
  const made = await newBackupKey(vault.vault.key);
  keys.held = made.key;
  phone.setItem("copibus.eve.presence", "bavarde");
  await sync({ rekey: { ...made, vaultId: vault.blob.id } });
}, 30_000);
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("a vault erased and created again", () => {
  it("closes the backup again with the new vault, which then opens it on an empty phone", async () => {
    const next = await createVault("bus du soir 65!");
    account.rows.vaults = undefined;
    const before = await fetchBackupRow(sb, U);
    expect(before && matchVault(before, null)).toBe("gone");
    expect(await alignBackup(sb, U, next.blob, next.vault.key)).toBe("not-ready");
    account.rows.vaults = { blob: next.blob, updated_at: "v2" };
    expect(before && matchVault(before, next.blob)).toBe("old");
    expect(await alignBackup(sb, U, next.blob, next.vault.key)).toBe("rekeyed");

    const row = await fetchBackupRow(sb, U);
    expect(row && matchVault(row, next.blob)).toBe("ok");
    use(new Phone());
    keys.held = row && (await openBackupKey(next.vault.key, row.blob.wrapped));
    expect((await sync({ restoring: true })).kind).toBe("ok");
    expect(phone.getItem("copibus.eve.presence")).toBe("bavarde");
  }, 30_000);

  it("leaves the backup alone when the vault is the right one, and marks an older row", async () => {
    const row = account.rows.backups as { blob: { vaultId?: string } };
    delete row.blob.vaultId;
    const seen = await fetchBackupRow(sb, U);
    expect(seen && matchVault(seen, vault.blob)).toBe("unknown");
    expect(await alignBackup(sb, U, vault.blob, vault.vault.key)).toBe("same");
    const after = await fetchBackupRow(sb, U);
    expect(after && matchVault(after, vault.blob)).toBe("ok");
    expect((await sync()).kind).toBe("ok");
  }, 30_000);

  it("changes nothing when this phone cannot read the copy", async () => {
    const next = await createVault("bus du soir 65!");
    account.rows.vaults = { blob: next.blob, updated_at: "v2" };
    keys.held = null;
    const row = account.rows.backups;
    expect(await alignBackup(sb, U, next.blob, next.vault.key)).toBe("unreadable");
    expect(account.rows.backups).toBe(row);
  }, 30_000);
});

describe("scanned services, one by one", () => {
  it("a scan on a new phone before « Retrouver » adds to the others", async () => {
    scan("299-A", [1]);
    scan("299-B", [2]);
    scan("299-C", [3]);
    await sync();
    use(new Phone());
    scan("299-E", [5]);
    await sync({ restoring: true });
    expect(services()).toEqual(["299-A", "299-B", "299-C", "299-E"]);
    use(new Phone());
    await sync({ restoring: true });
    expect(services()).toEqual(["299-A", "299-B", "299-C", "299-E"]);
  });

  it("the same sheet scanned under two ids keeps the latest, the other goes to the history", async () => {
    scan("299-A", [1]);
    scan("299-B", [2]);
    await sync();
    use(new Phone());
    scan("299-A2", [1]);
    await sync({ restoring: true });
    expect(services()).toEqual(["299-A2", "299-B"]);
    expect(readHistory().map((h) => h.version.id)).toEqual(["299-A"]);
  });

  it("keeps the « mise à jour » flag with its version", async () => {
    storeScannedVersion(version("299-A", [1]) as never, { update: true });
    await sync();
    use(new Phone());
    await sync({ restoring: true });
    expect(readUpdates()).toEqual(["299-A"]);
  });

  it("reads a copy made when the services were one single value", async () => {
    const { sealSnapshot } = await import("./backupCrypto.ts");
    const file = JSON.stringify({ format: "copibus-duties/1", versions: [version("299-A", [1]), version("299-B", [2])] });
    const row = account.rows.backups as { blob: Record<string, unknown> };
    if (!keys.held) throw new Error("no key");
    row.blob = { ...row.blob, v: 1, data: await sealSnapshot(keys.held, { "copibus.duties": { v: file, t: 5 }, "copibus.duties.updates": { v: '["299-B"]', t: 5 } }) };
    use(new Phone());
    scan("299-E", [5]);
    await sync({ restoring: true });
    expect(services()).toEqual(["299-A", "299-B", "299-E"]);
    expect(readUpdates()).toEqual(["299-B"]);
  });

  it("a damaged file is not taken for an erasure: the account puts it right", async () => {
    scan("299-A", [1]);
    await sync();
    phone.setItem("copibus.duties", "{oops");
    await sync();
    expect(services()).toEqual(["299-A"]);
  });
});

describe("what is erased stays erased", () => {
  const erase = (k: string) => {
    now += 1000;
    phone.removeItem(k);
  };

  it("on this phone and on the other one", async () => {
    phone.setItem("copibus.voice.ownerCode", "X");
    scan("299-A", [1]);
    await sync();
    const one = phone;
    const two = new Phone();
    use(two);
    await sync({ restoring: true });
    expect(services()).toEqual(["299-A"]);

    use(one);
    erase("copibus.voice.ownerCode");
    erase("copibus.duties");
    await sync();
    await sync();
    expect(phone.getItem("copibus.voice.ownerCode")).toBeNull();
    use(two);
    await sync();
    expect(phone.getItem("copibus.voice.ownerCode")).toBeNull();
    expect(services()).toBe("none");
    // Typed again later: it comes back on both.
    now += 1000;
    phone.setItem("copibus.voice.ownerCode", "Y");
    await sync();
    use(one);
    await sync();
    expect(phone.getItem("copibus.voice.ownerCode")).toBe("Y");
  });

  it("but a phone that lost its storage erases nothing", async () => {
    for (const d of ["1", "2", "3"]) phone.setItem(`copibus.hours.2026120${d}`, d);
    await sync();
    for (const d of ["1", "2", "3"]) phone.removeItem(`copibus.hours.2026120${d}`);
    phone.removeItem("copibus.eve.presence");
    await sync();
    expect(phone.getItem("copibus.hours.20261202")).toBe("2");
  });

  it("and another driver's bookkeeping erases nothing in this account", async () => {
    const meta: BackupMeta = { ...readMeta(phone), user: "someone else", keys: { "copibus.eve.presence": { h: "x", t: 1 } } };
    phone.removeItem("copibus.eve.presence");
    phone.setItem("copibus.backup.meta", JSON.stringify(meta));
    await sync();
    expect(phone.getItem("copibus.eve.presence")).toBe("bavarde");
  });
});

describe("« Sauvegarder maintenant » answers", () => {
  it("sent when something changed, already up to date when nothing did", async () => {
    const at = new Date(2026, 11, 22, 18, 56);
    phone.setItem("copibus.voice.loudness", "fort");
    const first = await sync();
    const second = await sync();
    if (first.kind !== "ok" || second.kind !== "ok") throw new Error("sync failed");
    expect(manualBackupMessage(first, at)).toContain("Sauvegardé à 18:56");
    expect(manualBackupMessage(second, at)).toContain("Déjà à jour, vérifié à 18:56");
  });
});

describe("a backup in trouble is said", () => {
  it("when the vault no longer opens it, or nothing was copied for days", () => {
    const day = 86_400_000;
    const fine: BackupMeta = { rev: "r", keys: {}, lastOkAt: 10 * day, vault: "ok" };
    expect(backupNeedsCare(fine, 11 * day)).toBe(false);
    expect(backupNeedsCare({ ...fine, lastError: "Failed to fetch" }, 11 * day)).toBe(false);
    expect(backupNeedsCare(fine, 14 * day)).toBe(true);
    expect(backupNeedsCare({ ...fine, vault: "old" }, 11 * day)).toBe(true);
    expect(backupNeedsCare({ rev: null, keys: {} }, 11 * day)).toBe(false);
  });

  it("at once when the sign-in was ended from another device, not when the driver signed out", () => {
    const fine: BackupMeta = { rev: "r", keys: {}, lastOkAt: 1, vault: "ok" };
    expect(backupCutOff(fine, true)).toBe(false);
    expect(backupCutOff(fine, false)).toBe(true);
    expect(backupCutOff({ ...fine, signedOut: true }, false)).toBe(false);
    expect(backupCutOff({ rev: null, keys: {} }, false)).toBe(false);
    // Signed in again and copied: the next cut is said again.
    expect(backupCutOff(ok({ ...fine, signedOut: true }, "r2"), false)).toBe(true);
  });
});
