import { beforeEach, describe, expect, it } from "vitest";
import { newBackupKey, openBackupKey, openSnapshot, parseBackupBlob, sealSnapshot } from "./backupCrypto.ts";
import {
  BACKUP_META_KEY,
  applyRemote,
  covers,
  gatherSnapshot,
  isBackedUp,
  mergeSnapshots,
  readMeta,
  type Snapshot,
} from "./backupSnapshot.ts";
import { createVault } from "./vaultCrypto.ts";

class MemStore {
  private m = new Map<string, string>();
  get length() {
    return this.m.size;
  }
  key(i: number) {
    return [...this.m.keys()][i] ?? null;
  }
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
}

describe("what the backup keeps", () => {
  it("keeps settings and day data, never the session, the vault or rebuildable caches", () => {
    for (const k of ["copibus.voice.ownerCode", "copibus.hours.2026-12-20", "copibus.plan.2026-12-21", "copibus.duties", "copibus.fix.abc"]) expect(isBackedUp(k)).toBe(true);
    for (const k of ["copibus.auth", "copibus.vault.v1", "copibus.vault.fails", "copibus.prepared.v2.x", "copibus.voice.piper.x", "copibus.duties.before-scan", BACKUP_META_KEY, "other"])
      expect(isBackedUp(k)).toBe(false);
  });
});

describe("merging two phones", () => {
  let store: MemStore;
  beforeEach(() => {
    store = new MemStore();
  });

  it("stamps a key when its value changes, and only then", () => {
    store.setItem("copibus.voice.speed", "lent");
    const first = gatherSnapshot(store, readMeta(store), 1000);
    expect(first.snap["copibus.voice.speed"]).toEqual({ v: "lent", t: 1000 });
    const same = gatherSnapshot(store, first.meta, 2000);
    expect(same.snap["copibus.voice.speed"]?.t).toBe(1000);
    store.setItem("copibus.voice.speed", "rapide");
    expect(gatherSnapshot(store, same.meta, 3000).snap["copibus.voice.speed"]?.t).toBe(3000);
  });

  it("takes the newest value per key and keeps what only one side has", () => {
    const local: Snapshot = { a: { v: "1", t: 10 }, b: { v: "L", t: 50 }, "copibus.x": { v: "1", t: 1 } };
    const remote: Snapshot = {
      "copibus.voice.name": { v: "Charline", t: 20 },
      "copibus.voice.speed": { v: "lent", t: 5 },
      "copibus.hours.d": { v: "R", t: 9 },
    };
    const l: Snapshot = { "copibus.voice.speed": { v: "rapide", t: 30 }, "copibus.hours.d": { v: "L", t: 1 } };
    const { merged, take } = mergeSnapshots(l, remote);
    expect(merged["copibus.voice.speed"]?.v).toBe("rapide");
    expect(merged["copibus.hours.d"]?.v).toBe("R");
    expect(merged["copibus.voice.name"]?.v).toBe("Charline");
    expect(take.sort()).toEqual(["copibus.hours.d", "copibus.voice.name"]);
    expect(mergeSnapshots(local, {}).merged).toEqual(local);
  });

  it("restores onto an empty phone and records it, so the next round pushes nothing", () => {
    const remote: Snapshot = { "copibus.voice.ownerCode": { v: "ABC-1", t: 77 }, "copibus.eve.presence": { v: "bavarde", t: 88 } };
    const { snap, meta } = gatherSnapshot(store, readMeta(store), 100);
    const { merged, take } = mergeSnapshots(snap, remote);
    const next = applyRemote(store, meta, merged, take);
    expect(store.getItem("copibus.voice.ownerCode")).toBe("ABC-1");
    const again = gatherSnapshot(store, next, 200);
    expect(again.snap["copibus.eve.presence"]?.t).toBe(88);
    expect(covers(remote, again.snap)).toBe(true);
  });

  it("ignores keys that are not backed up, even if the account copy carries them", () => {
    const { merged, take } = mergeSnapshots({}, { "copibus.auth": { v: "token", t: 1 }, "copibus.vault.v1": { v: "x", t: 1 } });
    expect(take).toEqual([]);
    expect(merged).toEqual({});
  });
});

describe("backup encryption", () => {
  const snap: Snapshot = { "copibus.voice.ownerCode": { v: "SECRET-CODE-42", t: 1 }, "copibus.hours.d": { v: "x".repeat(5000), t: 2 } };

  it("round-trips, and leaves nothing readable in the stored row", async () => {
    const { vault } = await createVault("bus du matin 64");
    const { key, wrapped } = await newBackupKey(vault.key);
    const data = await sealSnapshot(key, snap);
    const row = JSON.stringify({ v: 1, wrapped, data });
    expect(row).not.toContain("SECRET-CODE");
    expect(row).not.toContain("ownerCode");
    expect(parseBackupBlob(JSON.parse(row))).not.toBeNull();
    const back = await openBackupKey(vault.key, wrapped);
    expect(await openSnapshot(back, data)).toEqual(snap);
  }, 30_000);

  it("is opened only by the vault that wrapped it, and a swapped box is refused", async () => {
    const a = await createVault("bus du matin 64");
    const b = await createVault("bus du soir 65!");
    const { key, wrapped } = await newBackupKey(a.vault.key);
    await expect(openBackupKey(b.vault.key, wrapped)).rejects.toThrow();
    const data = await sealSnapshot(key, snap);
    await expect(openSnapshot(key, wrapped)).rejects.toThrow();
    await expect(openSnapshot(await openBackupKey(a.vault.key, wrapped), { ...data, ct: data.ct.slice(0, -4) + "AAAA" })).rejects.toThrow();
  }, 30_000);

  it("refuses a blob of the wrong shape", () => {
    expect(parseBackupBlob(null)).toBeNull();
    expect(parseBackupBlob({ v: 3, wrapped: { iv: "a", ct: "b" }, data: { iv: "a", ct: "b" } })).toBeNull();
    expect(parseBackupBlob({ v: 1, wrapped: {}, data: {} })).toBeNull();
  });
});
