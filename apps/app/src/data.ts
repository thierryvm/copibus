import { useEffect, useMemo, useState } from "react";
import { SPRIMONT_DEPOT_KEY, useFlag } from "./settings.ts";
import {
  feedCovers,
  parseDutyFile,
  planDutyDay,
  parseLinePackage,
  parseNetworkIndex,
  plannedService,
  versionDepot,
  versionsCollide,
  versionsForDepot,
  type DayCode,
  type DutyVersion,
  type LinePackage,
  type Service,
  type Source,
} from "@copibus/core";

export const DUTIES_KEY = "copibus.duties";
export const SERVICE_KEY_PREFIX = "copibus.service.";
/** The version the driver picked by hand for a date, by its id. */
export const VERSION_KEY_PREFIX = "copibus.version.";
/** Duty files are small; anything larger is not one. */
export const MAX_FILE_BYTES = 512 * 1024;
/** TEC Liège-Verviers region, the one the Banneux depot belongs to. */
export const REGION = "L";

/** Ids of imported versions the driver saved as updates of the sheet: they win over the shipped ones. */
export const DUTY_UPDATES_KEY = "copibus.duties.updates";

export function readUpdates(): string[] {
  try {
    const list: unknown = JSON.parse(readStorage(DUTY_UPDATES_KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStorage(key: string, value: string | null): boolean {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export type Duties = { state: "none" } | { state: "invalid" } | { state: "ok"; versions: DutyVersion[] };

/** The duty file shipped with the app, so a driver finds their services without importing anything. */
const BUNDLED_DUTIES_PATH = "duties.json";

/** A slow network must not leave the driver on "loading" forever. */
const BUNDLED_TIMEOUT_MS = 10_000;

/**
 * The shipped duty file as text: undefined while loading, null when missing,
 * unreadable or too slow to come. `retry` fetches it again.
 */
function useBundledDuties(): { text: string | null | undefined; retry: () => void } {
  const [text, setText] = useState<string | null | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    fetch(`/data/${BUNDLED_DUTIES_PATH}`, { signal: AbortSignal.timeout(BUNDLED_TIMEOUT_MS) })
      .then((res) => (res.ok ? res.text() : null))
      .then((body) => {
        if (alive) setText(body !== null && body.length <= MAX_FILE_BYTES ? body : null);
      })
      .catch(() => {
        if (alive) setText(null);
      });
    return () => {
      alive = false;
    };
  }, [attempt]);
  const retry = () => {
    setText(undefined);
    setAttempt((n) => n + 1);
  };
  return { text, retry };
}

export function parseStored(raw: string | null): Duties {
  if (raw === null) return { state: "none" };
  try {
    return { state: "ok", versions: parseDutyFile(JSON.parse(raw)) };
  } catch {
    return { state: "invalid" };
  }
}

/**
 * True when `selectDutyVersion` could pick both versions for one date (see
 * `versionsCollide`). Sheets of two different depots never clash: the depot
 * chosen in Moi keeps one of them.
 */
export function versionsOverlap(a: DutyVersion, b: DutyVersion): boolean {
  return versionDepot(a) === versionDepot(b) && versionsCollide(a, b);
}

export interface CombinedDuties {
  readonly duties: Duties;
  /** Imported versions in use on top of the shipped ones (0 when the import stands alone). */
  readonly added: number;
  /** The saved import could not be read; the shipped duties are used instead when usable. */
  readonly importInvalid: boolean;
  /** A readable import is used alone, the shipped duties being unusable. */
  readonly standalone: boolean;
}

/**
 * The shipped duties plus the imported ones. The shipped file is kept up to
 * date and checked against the TEC data, so it wins: an imported version is
 * dropped when it has the id of a shipped version of the same service, or when
 * both could apply on the same date (that would make the day ambiguous). An
 * import only adds what the shipped file lacks. Before this, an old import hid
 * every service shipped later. An unreadable import never hides the shipped
 * duties. Only a version the driver saved as an update of the sheet ("C'est une
 * mise à jour", its id in `updates`) replaces the shipped one.
 */
export function combineDuties(imported: Duties, bundled: Duties, updates: readonly string[] = []): CombinedDuties {
  if (imported.state !== "ok") {
    const importInvalid = imported.state === "invalid";
    return { duties: importInvalid && bundled.state !== "ok" ? imported : bundled, added: 0, importInvalid, standalone: false };
  }
  if (bundled.state !== "ok") return { duties: imported, added: 0, importInvalid: false, standalone: true };
  // A scan the driver marked as an update of the sheet replaces the shipped version it clashes with.
  const newer = imported.versions.filter((v) => updates.includes(v.id));
  const shipped = bundled.versions.filter(
    (s) => !newer.some((v) => (s.service === v.service && s.id === v.id && versionDepot(s) === versionDepot(v)) || versionsOverlap(s, v)),
  );
  const extra = imported.versions.filter(
    (v) =>
      // Same id replaces only within one depot: another depot's sheet keeps its own version.
      !shipped.some((s) => (s.service === v.service && s.id === v.id && versionDepot(s) === versionDepot(v)) || versionsOverlap(s, v)),
  );
  return { duties: { state: "ok", versions: [...shipped, ...extra] }, added: extra.length, importInvalid: false, standalone: false };
}

/**
 * The driver's duties: the shipped file plus an optional import (see
 * `combineDuties`). `raw` is the imported text (null when none), `bundled`
 * the shipped one's state.
 */
export function useDuties() {
  const [raw, setRaw] = useState<string | null>(() => readStorage(DUTIES_KEY));
  const { text: bundled, retry: retryBundled } = useBundledDuties();
  // An import made in another tab of the app applies here too.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === DUTIES_KEY || e.key === null) setRaw(readStorage(DUTIES_KEY));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  const [fromSprimont] = useFlag(SPRIMONT_DEPOT_KEY);
  const { duties, added, importInvalid, standalone } = useMemo(() => {
    const combined = combineDuties(parseStored(raw), parseStored(bundled ?? null), readUpdates());
    if (combined.duties.state !== "ok") return combined;
    // A sheet printed for both depots: the driver sees only the one of the depot they start from.
    const versions = versionsForDepot(combined.duties.versions, fromSprimont ? "Sprimont" : "Banneux");
    return { ...combined, duties: { state: "ok" as const, versions } };
  }, [raw, bundled, fromSprimont]);
  // While the shipped file is still loading, the import is not "alone" yet.
  return {
    raw,
    setRaw,
    bundled,
    retryBundled,
    duties,
    added,
    importInvalid,
    standalone: standalone && bundled !== undefined,
    imported: raw !== null,
  };
}

/** Whether the driver's planning (see planning.ts) gives this service on that date. */
function planNamesService(ymd: string, service: string): boolean {
  const raw = readStorage(`copibus.plan.${ymd}`);
  if (raw === null) return false;
  try {
    return (JSON.parse(raw) as { service?: unknown }).service === service;
  } catch {
    return false;
  }
}

/** Saved instead of a service number when the driver says "no service" that day. */
export const NO_SERVICE = "";

/**
 * The service for a date: the driver's saved choice while the services still
 * list it (a new file may drop it) or while the driver's imported planning
 * names it for that date (a service Copibus has no version of yet), otherwise
 * the one dated for that day. A saved "no service" wins over the planned one.
 */
export function savedOrPlannedService(versions: readonly DutyVersion[], services: readonly string[], ymd: string): string | null {
  const saved = readStorage(SERVICE_KEY_PREFIX + ymd);
  if (saved === NO_SERVICE) return null;
  // A service from the driver's planning counts even when Copibus has no version of it yet.
  if (saved !== null && (services.includes(saved) || planNamesService(ymd, saved))) return saved;
  return plannedService(versions, ymd);
}

export type Network =
  | { state: "loading" }
  | { state: "error" }
  | { state: "ok"; source: Source; services: Service[]; packages: LinePackage[] };

/** A stalled download must end in an error the driver can retry, not endless loading. */
const NETWORK_TIMEOUT_MS = 20_000;

/** A response the server answered with an error status; the status decides whether to retry. */
export class HttpError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
    this.name = "HttpError";
  }
}

export async function fetchJson(path: string): Promise<unknown> {
  const res = await fetch(`/data/${path}`, { signal: AbortSignal.timeout(NETWORK_TIMEOUT_MS) });
  if (!res.ok) throw new HttpError(res.status);
  return res.json();
}

/** Pauses before each new attempt: a flaky 4G link often recovers within seconds. */
export const RETRY_DELAYS_MS: readonly number[] = [1_000, 3_000];

/**
 * Network failures, timeouts and server errors may pass; a missing file
 * (404) or another client error will not, so it fails at once.
 */
export function isTransient(err: unknown): boolean {
  if (!(err instanceof HttpError)) return true;
  return err.status >= 500 || err.status === 408 || err.status === 429;
}

/**
 * Runs a task again after each delay until it succeeds; the last error is
 * rethrown, and an error that retrying cannot fix is rethrown at once.
 * All or nothing stays the rule above: a partial network would give a
 * wrong day code, so retrying is the only safe recovery.
 */
export async function withRetry<T>(
  task: () => Promise<T>,
  delays: readonly number[] = RETRY_DELAYS_MS,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  shouldRetry: (err: unknown) => boolean = isTransient,
): Promise<T> {
  for (const delay of delays) {
    try {
      return await task();
    } catch (err) {
      if (!shouldRetry(err)) throw err;
      await wait(delay);
    }
  }
  return task();
}

/**
 * Every line package: the day code depends on the whole network, and the
 * courses of a service are looked up in the timetables.
 */
export function useNetwork(): Network {
  const [network, setNetwork] = useState<Network>({ state: "loading" });
  useEffect(() => {
    let alive = true;
    (async () => {
      const index = parseNetworkIndex(await withRetry(() => fetchJson("index.json")));
      const packages = await Promise.all(
        index.lines.map(async (l) => parseLinePackage(await withRetry(() => fetchJson(l.file)))),
      );
      return { source: index.source, services: packages.flatMap((p) => p.services), packages };
    })()
      .then((value) => alive && setNetwork({ state: "ok", ...value }))
      .catch(() => alive && setNetwork({ state: "error" }));
    return () => {
      alive = false;
    };
  }, []);
  return network;
}

export const DAY_CODE_LABELS: Record<DayCode, string> = {
  N3: "jour scolaire",
  ME: "mercredi scolaire",
  VA: "congé scolaire",
  SA: "samedi",
  DI: "dimanche",
  FE: "jour férié",
};

export function ymdToDate(ymd: string): Date {
  return new Date(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8));
}

export function formatYmd(ymd: string): string {
  return `${ymd.slice(6, 8)}/${ymd.slice(4, 6)}/${ymd.slice(0, 4)}`;
}

/** Times past midnight are written 24:xx, 25:xx on the sheet; show the clock time. */
export function clock(hhmm: string): string {
  const [h = "0", m = "00"] = hhmm.split(":");
  return `${String(Number(h) % 24).padStart(2, "0")}:${m}`;
}

/** YYYYMMDD of a local date. */
function toYmd(d: Date): string {
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
}

/** The seven dates, Monday to Sunday, of the week holding `ymd`. */
export function weekDays(ymd: string): string[] {
  const d = ymdToDate(ymd);
  const monday = d.getDate() - ((d.getDay() + 6) % 7);
  return Array.from({ length: 7 }, (_, i) => toYmd(new Date(d.getFullYear(), d.getMonth(), monday + i)));
}

/** How many weeks (Monday to Monday) separate the week of `from` from the week of `to`. */
export function weeksBetween(from: string, to: string): number {
  const a = ymdToDate(weekDays(from)[0] ?? from);
  const b = ymdToDate(weekDays(to)[0] ?? to);
  return Math.round((b.getTime() - a.getTime()) / (7 * 24 * 3600 * 1000));
}

/** A day the week screen asked the today screen to open. */
let requestedDay: string | null = null;

export function requestDay(ymd: string): void {
  requestedDay = ymd;
}

/** The requested day, if any. Clear it with `clearRequestedDay` once used. */
export function peekRequestedDay(): string | null {
  return requestedDay;
}

export function clearRequestedDay(): void {
  requestedDay = null;
}

/**
 * Index of the step under way at `nowSec` (seconds in the service day), or 0
 * before the first step and after the last one. A null start never matches.
 */
export function currentStepIndex(starts: readonly (number | null)[], nowSec: number, endSec: number | null): number {
  const first = starts.find((s) => s !== null);
  if (first === undefined || first === null || nowSec < first || (endSec !== null && nowSec >= endSec)) return 0;
  let current = 0;
  starts.forEach((s, i) => {
    if (s !== null && s <= nowSec) current = i;
  });
  return current;
}

/** Before v2, one key held the last prepared day only. */
const PREPARED_KEY_V1 = "copibus.prepared.v1";
/** One key per prepared day and service: `copibus.prepared.v2.<ymd>:<service>`. */
export const PREPARED_PREFIX = "copibus.prepared.v2.";

/** A day prepared for offline driving, and a few cached files that prove it still is. */
export interface Prepared {
  complete: boolean;
  probes: string[];
  /** Fingerprint of the routes prepared: a change means the day must be prepared again. */
  fp?: string;
}

export function preparedKey(ymd: string, slot: string): string {
  return `${PREPARED_PREFIX}${ymd}:${slot}`;
}

/**
 * What a prepared day is saved under besides its date: the service and the
 * version, since two versions of one service run different courses and maps.
 */
export function preparedSlot(service: string, versionId: string): string {
  return `${service}:${versionId}`;
}

/** The stored record, or null when absent or not one. */
export function parsePrepared(raw: string | null): Prepared | null {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return null;
    const { complete, probes, fp } = value as Record<string, unknown>;
    if (typeof complete !== "boolean" || !Array.isArray(probes) || !probes.every((p) => typeof p === "string")) return null;
    return typeof fp === "string" ? { complete, probes: probes as string[], fp } : { complete, probes: probes as string[] };
  } catch {
    return null;
  }
}

/** Prepared-day keys dated before `todayYmd`: those days are over. */
export function stalePreparedKeys(keys: readonly string[], todayYmd: string): string[] {
  return keys.filter((k) => k.startsWith(PREPARED_PREFIX) && k.slice(PREPARED_PREFIX.length, PREPARED_PREFIX.length + 8) < todayYmd);
}

export function readPrepared(ymd: string, slot: string): Prepared | null {
  return parsePrepared(readStorage(preparedKey(ymd, slot)));
}

/** Saves a prepared day and drops the records of past days. */
export function savePrepared(ymd: string, slot: string, record: Prepared, todayYmd: string): void {
  writeStorage(preparedKey(ymd, slot), JSON.stringify(record));
  writeStorage(PREPARED_KEY_V1, null);
  try {
    const keys = Array.from({ length: window.localStorage.length }, (_, i) => window.localStorage.key(i) ?? "");
    for (const key of stalePreparedKeys(keys, todayYmd)) writeStorage(key, null);
  } catch {
    // Storage unreadable: nothing to prune.
  }
}

/**
 * A number that grows whenever another tab of the app changes a key starting
 * with `prefix`, so a view can read that storage again.
 */
export function useStorageChanges(prefix: string): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key.startsWith(prefix)) setVersion((n) => n + 1);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [prefix]);
  return version;
}

/** Fired in this tab when the driver changes a day's service or version (`storage` only reaches other tabs). */
const CHOICE_EVENT = "copibus:choice";

function announceChoice(): void {
  window.dispatchEvent(new Event(CHOICE_EVENT));
}

/**
 * Saves the service of a date (null: no service that day). A new service
 * resets the date's version to Copibus's choice, since a version belongs to
 * one service; picking the same service again keeps a forced version. False
 * when the phone refused to store it.
 */
export function saveDayService(ymd: string, service: string | null): boolean {
  const next = service ?? NO_SERVICE;
  const changed = readStorage(SERVICE_KEY_PREFIX + ymd) !== next;
  // Version first: a refused second write then leaves no stale version on a new service.
  const savedVersion = changed ? writeStorage(VERSION_KEY_PREFIX + ymd, null) : true;
  const savedService = writeStorage(SERVICE_KEY_PREFIX + ymd, next);
  announceChoice();
  return savedService && savedVersion;
}

/** What the phone holds for a date, as it is, so that a change can be undone. */
export interface DayChoice {
  readonly service: string | null;
  readonly version: string | null;
}

export function readDayChoice(ymd: string): DayChoice {
  return { service: readStorage(SERVICE_KEY_PREFIX + ymd), version: readStorage(VERSION_KEY_PREFIX + ymd) };
}

/** Puts a date back as it was; false when the phone refused to store it. */
export function restoreDayChoice(ymd: string, choice: DayChoice): boolean {
  const version = writeStorage(VERSION_KEY_PREFIX + ymd, choice.version);
  const service = writeStorage(SERVICE_KEY_PREFIX + ymd, choice.service);
  announceChoice();
  return version && service;
}

/** Saves the version forced for a date, by its id; null lets Copibus choose. */
export function saveDayVersion(ymd: string, id: string | null): boolean {
  const saved = writeStorage(VERSION_KEY_PREFIX + ymd, id);
  announceChoice();
  return saved;
}

/** The version forced for a date, if any. */
export function savedVersionId(ymd: string): string | null {
  return readStorage(VERSION_KEY_PREFIX + ymd);
}

/**
 * A number that grows whenever a day's service or version changes, in this
 * tab or another one, so a view reads the saved choices again.
 */
export function useDayChoices(): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const bump = () => setVersion((n) => n + 1);
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key.startsWith(SERVICE_KEY_PREFIX) || e.key.startsWith(VERSION_KEY_PREFIX) || e.key.startsWith("copibus.plan.")) bump();
    };
    window.addEventListener(CHOICE_EVENT, bump);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(CHOICE_EVENT, bump);
      window.removeEventListener("storage", onStorage);
    };
  }, []);
  return version;
}

/**
 * For the service sheet on a TEC special day (24, 26, 31 December): the
 * regular sheet of a service when the TEC runs all its courses at the same
 * minute, as the day screen does (`planDutyDay` with the packages).
 */
export function specialDaySheet(versions: readonly DutyVersion[], ymd: string, network: Extract<Network, { state: "ok" }>) {
  return (service: string): DutyVersion | null => {
    const plan = planDutyDay(versions, service, ymd, network.services, REGION, feedCovers(network.source, ymd), null, network.packages);
    return plan.status === "ready" && plan.specialDay ? plan.version : null;
  };
}
