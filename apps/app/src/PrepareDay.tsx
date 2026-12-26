import { useEffect, useMemo, useRef, useState } from "react";
import { Check } from "lucide-react";
import type { LatLon } from "@copibus/core";
import type { DriveLeg } from "./Drive.tsx";
import { AUTO_PREPARE_KEY, readFlag } from "./settings.ts";
import { prepareDay, probesPresent } from "./prefetch.ts";
import { useOnline } from "./useOnline.ts";
import { useToday } from "./useToday.ts";
import { readPrepared, savePrepared } from "./data.ts";

export type PrepState =
  | { status: "idle" }
  | { status: "running"; percent: number }
  | { status: "done"; complete: boolean }
  | { status: "failed" };

/** The lines a preparation downloads: a course without a shape still has its stops to cover. */
function legLines(legs: readonly DriveLeg[]): LatLon[][] {
  return legs.map((l) => (l.line.length > 1 ? [...l.line] : l.stops.map((s): LatLon => [s.stop.lat, s.stop.lon])));
}

/**
 * A short fingerprint of the day's routes: when the routes change (new data,
 * a corrected version), the day saved earlier no longer matches and is
 * prepared again, with no tap from the driver.
 */
export function routesFingerprint(lines: readonly (readonly LatLon[])[]): string {
  let h = 5381;
  const add = (n: number) => {
    h = ((h << 5) + h + n) | 0;
  };
  add(lines.length);
  for (const line of lines) {
    add(line.length);
    for (const [lat, lon] of line) {
      add(Math.round(lat * 1e5));
      add(Math.round(lon * 1e5));
    }
  }
  return (h >>> 0).toString(36);
}

function preparedState(ymd: string, slot: string, fp: string): PrepState {
  const saved = readPrepared(ymd, slot);
  // Prepared before the routes changed: the map kept may miss the new ones.
  if (!saved || (saved.fp !== undefined && saved.fp !== fp)) return { status: "idle" };
  return { status: "done", complete: saved.complete };
}

const localYmd = (d: Date): string =>
  `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;

/** Days being prepared in this tab, by "<ymd>:<slot>". */
const preparing = new Set<string>();

/**
 * Downloads the map, the routes and the voice of a day, for driving without
 * network. Shared by the day screen and the driving mode (which only runs it on its own).
 */
export function usePrepareDay(legs: readonly DriveLeg[], ymd: string, slot: string) {
  const online = useOnline();
  const today = useToday();
  // Driving mode renders every second: hash the routes only when they change.
  const lines = useMemo(() => legLines(legs), [legs]);
  const fp = useMemo(() => routesFingerprint(lines), [lines]);
  const [state, setState] = useState<PrepState>(() => preparedState(ymd, slot, fp));

  // Another day, service or set of routes: start again from what is saved for it.
  const shown = useRef(`${ymd}:${slot}:${fp}`);
  useEffect(() => {
    const key = `${ymd}:${slot}:${fp}`;
    if (shown.current === key) return;
    shown.current = key;
    setState(preparedState(ymd, slot, fp));
  }, [ymd, slot, fp]);

  // The browser may have evicted the cache since: check a few saved files.
  useEffect(() => {
    const saved = readPrepared(ymd, slot);
    if (!saved) return;
    let alive = true;
    void probesPresent(saved.probes).then((present) => {
      if (alive && !present) setState({ status: "idle" });
    });
    return () => {
      alive = false;
    };
  }, [ymd, slot]);

  // With automatic preparation on (Moi tab, on by default), a day that is not
  // fully kept on the phone (never prepared, prepared in part, routes changed,
  // or evicted since) is prepared as soon as it is opened with network.
  const idle = state.status === "idle" || (state.status === "done" && !state.complete);
  // Once per day and set of routes: a day that stays partial (a dead zone) must not loop.
  const autoTried = useRef("");
  useEffect(() => {
    const key = `${ymd}:${slot}:${fp}`;
    if (autoTried.current === key || !readFlag(AUTO_PREPARE_KEY) || !online || !idle) return;
    const timer = window.setTimeout(() => {
      autoTried.current = key;
      void run();
    }, 1500);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per day, service, routes and return of the network
  }, [ymd, slot, fp, online, idle]);

  async function run() {
    const key = `${ymd}:${slot}`;
    // One preparation per day at a time, in this tab and, where the browser
    // has Web Locks, in the others: two runs would race on the same record.
    if (preparing.has(key)) return;
    preparing.add(key);
    try {
      const locks = (navigator as Navigator & { locks?: LockManager }).locks;
      if (locks) await locks.request(`copibus-prepare-${key}`, { ifAvailable: true }, async (lock) => (lock ? download() : undefined));
      else await download();
    } finally {
      preparing.delete(key);
    }
  }

  async function download() {
    setState({ status: "running", percent: 0 });
    try {
      const result = await prepareDay(lines, (percent) => setState({ status: "running", percent }));
      savePrepared(ymd, slot, { complete: result.complete, probes: result.probes, fp }, localYmd(today));
      setState({ status: "done", complete: result.complete });
    } catch (error) {
      // Never leave the button stuck on "running": say it failed and let the driver retry.
      console.error(error);
      setState({ status: "failed" });
    }
  }

  return { state, online, run };
}

export function prepareLabel(state: PrepState): string {
  return state.status === "running"
    ? `Téléchargement… ${state.percent} %`
    : state.status === "done" && state.complete
      ? "Préparer ma journée : c'est prêt"
      : "Préparer ma journée";
}

/** The day screen's button. */
export function PrepareDay({ legs, ymd, slot }: { legs: readonly DriveLeg[]; ymd: string; slot: string }) {
  const { state, online, run } = usePrepareDay(legs, ymd, slot);
  return (
    <div className={`prep prep-${state.status}${state.status === "done" && state.complete ? " prep-ready" : ""}`}>
      <button
        type="button"
        className="btn btn-big btn-prep"
        disabled={state.status === "running" || !online}
        aria-busy={state.status === "running"}
        onClick={() => void run()}
      >
        {state.status === "running" && (
          <span className="prep-bar" aria-hidden="true" style={{ width: `${state.percent}%` }} />
        )}
        <span className="prep-label">
          {state.status === "done" && state.complete && <Check className="ico" aria-hidden="true" />} {prepareLabel(state)}
        </span>
      </button>
      <p className="muted small" role="status">
        {!online && state.status !== "done"
          ? "Pas de réseau : connecte-toi (wifi ou données mobiles) pour préparer la journée."
          : state.status === "failed"
            ? "Le téléchargement a échoué. Touche le bouton pour réessayer."
            : state.status === "done" && !state.complete
              ? "Journée préparée en partie : une partie de la carte n'a pas pu être téléchargée. Garde du réseau en route, ou réessaie."
              : state.status === "done"
                ? "Carte, tracés et voix gardés sur le téléphone : la journée marche même sans réseau. Touche encore pour tout rafraîchir."
                : state.status === "running"
                  ? "Reste sur cet écran jusqu'à la fin."
                  : "Copibus le fait tout seul dès qu'il a du réseau (réglage dans Moi). Mieux en wifi."}
      </p>
    </div>
  );
}
