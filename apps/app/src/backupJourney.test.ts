import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newBackupKey, openBackupKey, openSnapshot, parseBackupBlob, sealSnapshot } from "./backupCrypto.ts";
import { applyRemote, gatherSnapshot, mergeSnapshots, readMeta, type BackupMeta } from "./backupSnapshot.ts";
import { importPlanningText, readPlanDay } from "./planning.ts";
import { readTypedHours } from "./hours.ts";
import { createVault } from "./vaultCrypto.ts";

class Phone {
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

let phone = new Phone();
beforeEach(() => {
  phone = new Phone();
  vi.stubGlobal("window", { localStorage: phone, dispatchEvent: () => true });
});
afterEach(() => vi.unstubAllGlobals());

describe("delete the icon, reinstall, « Retrouver »", () => {
  it("brings back settings, plannings, history and typed hours on an empty phone", async () => {
    // Phone 1: settings, a past history link and a current week.
    phone.setItem("copibus.voice.name", "Charline");
    phone.setItem("copibus.voice.ownerCode", "CODE-123");
    importPlanningText("#/week?planning=20261207.202.0544.1115.0530.0531,20261209.RH,20261225.JF38&history=1", "20261221");
    importPlanningText("planning=20261221.202.0623.1935,20261222.203.1210.1955", "20261221");

    // « Activer la sauvegarde »: one box in the account, sealed by the vault.
    const { vault } = await createVault("bus du matin 64");
    const { key, wrapped } = await newBackupKey(vault.key);
    const { snap } = gatherSnapshot(phone, readMeta(phone), 1000);
    const row = JSON.parse(JSON.stringify({ v: 1, wrapped, data: await sealSnapshot(key, snap) })) as unknown;

    // Phone 2: icon deleted, app reinstalled, nothing there.
    phone = new Phone();
    vi.stubGlobal("window", { localStorage: phone, dispatchEvent: () => true });
    const blob = parseBackupBlob(row);
    expect(blob).not.toBeNull();
    if (!blob) return;
    const back = await openSnapshot(await openBackupKey(vault.key, blob.wrapped), blob.data);
    const local = gatherSnapshot(phone, readMeta(phone), 2000);
    const { merged, take } = mergeSnapshots(local.snap, back);
    const meta: BackupMeta = applyRemote(phone, local.meta, merged, take);
    expect(meta).toBeDefined();

    expect(phone.getItem("copibus.voice.name")).toBe("Charline");
    expect(phone.getItem("copibus.voice.ownerCode")).toBe("CODE-123");
    expect(readPlanDay("20261207")).toMatchObject({ service: "202", start: "05:44" });
    expect(readPlanDay("20261209")).toMatchObject({ off: "RH" });
    expect(readPlanDay("20261225")).toMatchObject({ off: "JF38" });
    expect(readPlanDay("20261221")).toMatchObject({ service: "202", start: "06:23" });
    expect(readPlanDay("20261222")).toMatchObject({ service: "203" });
    expect(readTypedHours("20261207")).toEqual({ work: "05:30", duty: "05:31" });
    expect(phone.getItem("copibus.service.20261222")).toBe("203");
  }, 30_000);
});
