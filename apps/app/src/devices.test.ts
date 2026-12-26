import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newBackupKey } from "./backupCrypto.ts";
import { createVault } from "./vaultCrypto.ts";

const keys = vi.hoisted(() => ({ held: null as CryptoKey | null }));
vi.mock("./backupKeyStore.ts", () => ({
  loadBackupKey: () => Promise.resolve(keys.held),
  saveBackupKey: () => Promise.resolve(true),
  forgetBackupKey: () => {
    keys.held = null;
    return Promise.resolve();
  },
}));
const { syncBackup } = await import("./backup.ts");
const { announcePulled } = await import("./backupEvents.ts");
const { isUnused, leaveDevice } = await import("./deviceData.ts");
const { hasUnsent } = await import("./backupSnapshot.ts");
const { deleteTrip, readTrips, saveTrip } = await import("./trips.ts");
const { writeLocalVault } = await import("./vault.ts");

class Device {
  private m = new Map<string, string>();
  get length() {
    return this.m.size;
  }
  key = (i: number) => [...this.m.keys()][i] ?? null;
  getItem = (k: string) => this.m.get(k) ?? null;
  setItem = (k: string, v: string) => void this.m.set(k, v);
  removeItem = (k: string) => void this.m.delete(k);
}

let rows: Record<string, { blob: unknown; updated_at: string } | undefined>;
let offline = false;
const signOut = vi.fn(() => Promise.resolve({ error: null }));
function client(): SupabaseClient {
  let n = 0;
  const answer = (data: unknown) => (offline ? Promise.reject(new Error("Failed to fetch")) : Promise.resolve({ data, error: null }));
  const from = (table: string) => {
    const write = (blob: unknown) => (rows[table] = { blob: JSON.parse(JSON.stringify(blob)) as unknown, updated_at: `r${++n}` });
    return {
      select: () => ({ eq: () => ({ maybeSingle: () => answer(rows[table] ?? null) }) }),
      insert: (r: { blob: unknown }) => ({ select: () => ({ single: () => answer(write(r.blob)) }) }),
      update: (r: { blob: unknown }) => ({ eq: () => ({ eq: (_: string, rev: string) => ({ select: () => answer(rows[table]?.updated_at === rev ? [write(r.blob)] : []) }) }) }),
    };
  };
  return { from, auth: { signOut } } as unknown as SupabaseClient;
}

const U = "driver";
const DAY = "copibus.plan.20261227";
let sb: SupabaseClient;
let device: Device;
let key: CryptoKey;
const sent = vi.fn(() => true);

function use(d: Device) {
  device = d;
  vi.stubGlobal("window", { localStorage: d, dispatchEvent: sent });
  vi.stubGlobal("localStorage", d);
}
const sync = (options = {}) => syncBackup(sb, U, key, options);

let phone: Device;
beforeEach(async () => {
  rows = {};
  offline = false;
  sent.mockClear();
  signOut.mockClear();
  vi.stubGlobal("StorageEvent", class extends Event { key = null; });
  sb = client();
  phone = new Device();
  use(phone);
  const { blob, vault } = await createVault("bus du matin 64");
  writeLocalVault(blob);
  rows.vaults = { blob, updated_at: "v1" };
  const made = await newBackupKey(vault.key);
  key = keys.held = made.key;
  phone.setItem(DAY, '{"service":"201"}');
  phone.setItem("copibus.eve.presence", "bavarde");
  await sync({ rekey: { ...made, vaultId: blob.id } });
}, 30_000);
afterEach(() => vi.unstubAllGlobals());

describe("a second device", () => {
  it("takes the account's values over what was lying there, and keeps the rest", async () => {
    use(new Device());
    device.setItem(DAY, '{"service":"999"}');
    device.setItem("copibus.drive.mapTheme", "dark");
    await sync({ restoring: true });
    expect(device.getItem(DAY)).toBe('{"service":"201"}');
    expect(device.getItem("copibus.drive.mapTheme")).toBe("dark");
    use(phone);
    await sync();
    expect(device.getItem(DAY)).toBe('{"service":"201"}');
    expect(device.getItem("copibus.drive.mapTheme")).toBe("dark");
  });

  it("then follows both ways", async () => {
    const pc = new Device();
    use(pc);
    await sync({ restoring: true });
    pc.setItem(DAY, '{"service":"203"}');
    await sync();
    use(phone);
    expect(await sync()).toMatchObject({ kind: "ok", pulled: 1 });
    expect(phone.getItem(DAY)).toBe('{"service":"203"}');
  });

  it("tells the open screens, but never during a drive", () => {
    sent.mockClear();
    announcePulled(0, () => false);
    announcePulled(2, () => true);
    expect(sent).not.toHaveBeenCalled();
    announcePulled(0, () => false);
    expect(sent).toHaveBeenCalledTimes(1);
    announcePulled(0, () => false);
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it("is new until the driver puts something in it", () => {
    const pc = new Device();
    pc.setItem("copibus.tab", "today");
    expect(isUnused(pc)).toBe(true);
    pc.setItem(DAY, "{}");
    expect(isUnused(pc)).toBe(false);
  });
});

describe("a setting changed on one device", () => {
  it("is seen as unsent until a round took it, erased or not", async () => {
    expect(hasUnsent(phone)).toBe(false);
    phone.setItem("copibus.drive.everyStop", "0");
    expect(hasUnsent(phone)).toBe(true);
    await sync();
    expect(hasUnsent(phone)).toBe(false);
    phone.removeItem("copibus.eve.presence");
    expect(hasUnsent(phone)).toBe(true);
    await sync();
    phone.setItem("copibus.tab", "me");
    expect(hasUnsent(phone)).toBe(false);
    expect(hasUnsent(new Device())).toBe(false);
  });
});

describe("saved GPS trips", () => {
  const stop = { name: "Verviers-Central", detail: "Gare", lat: 50.588, lon: 5.862 };
  const names = () => readTrips().map((t) => t.name).sort();

  it("add up between devices, and an erased one goes everywhere", async () => {
    saveTrip("Navette", [stop], "bus");
    await sync();
    const pc = new Device();
    use(pc);
    saveTrip("Garage", [stop], "bus");
    await sync({ restoring: true });
    expect(names()).toEqual(["Garage", "Navette"]);
    use(phone);
    await sync();
    expect(names()).toEqual(["Garage", "Navette"]);
    deleteTrip(readTrips().find((t) => t.name === "Navette")?.id ?? "");
    await sync();
    use(pc);
    await sync();
    expect(names()).toEqual(["Garage"]);
    deleteTrip(readTrips()[0]?.id ?? "");
    await sync();
    use(phone);
    await sync();
    expect(names()).toEqual([]);
  });

  it("a damaged list erases nothing in the account, which puts it right", async () => {
    saveTrip("Navette", [stop], "bus");
    await sync();
    for (const broken of ["{oops", '["junk"]']) {
      phone.setItem("copibus.gps.trips", broken);
      await sync();
      expect(names()).toEqual(["Navette"]);
    }
  });

  it("are unreadable in the account row", async () => {
    saveTrip("Navette", [stop], "bus");
    await sync();
    expect(JSON.stringify(rows.backups)).not.toContain("Verviers");
  });
});

describe("« Se déconnecter et tout effacer ici »", () => {
  it("sends the last change, then leaves nothing behind", async () => {
    phone.setItem(DAY, '{"service":"207"}');
    phone.setItem("copibus.auth", "session");
    phone.setItem("other.app", "x");
    expect(await leaveDevice(sb, U)).toBe(true);
    expect(signOut).toHaveBeenCalledWith({ scope: "local" });
    expect([phone.length, phone.getItem("other.app")]).toEqual([1, "x"]);
    expect(keys.held).toBeNull();
    use(new Device());
    await sync({ restoring: true });
    expect(device.getItem(DAY)).toBe('{"service":"207"}');
  });

  it("erases nothing without an answer from the account", async () => {
    offline = true;
    await expect(leaveDevice(sb, U)).rejects.toThrow();
    expect(phone.getItem(DAY)).not.toBeNull();
    expect(signOut).not.toHaveBeenCalled();
  });

  it("erases nothing when data here was never copied", async () => {
    keys.held = null;
    expect(await leaveDevice(sb, U)).toBe(false);
    expect(phone.getItem(DAY)).not.toBeNull();
    expect(signOut).not.toHaveBeenCalled();
  });

  it("erases nothing when the account has another vault than the one that opens the copy", async () => {
    const other = await createVault("bus du soir 65!");
    rows.vaults = { blob: other.blob, updated_at: "v9" };
    phone.removeItem("copibus.vault.v1");
    expect(await leaveDevice(sb, U)).toBe(false);
    expect(phone.getItem(DAY)).not.toBeNull();
  }, 30_000);
});
