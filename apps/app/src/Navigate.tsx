/**
 * Free GPS, on the road: the next turn in big, the map, Ève's voice, and a new
 * route when the bus leaves the planned one. No timetable here: only the road
 * to the place the driver chose.
 */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ArrowUp, CornerUpLeft, CornerUpRight, Flag, LocateFixed, RotateCw, Undo2, Volume2, VolumeX } from "lucide-react";
import {
  NAV_ARRIVED_M,
  REROUTE_OFF_M,
  formatClock,
  formatDistance,
  headingAlong,
  matchFix,
  maneuverPhrase,
  pointAlong,
  remainingSeconds,
  shouldReroute,
  spokenDistance,
  stopsReached,
  turnCall,
  upcomingTurn,
  vehicleLimits,
  VEHICLES,
  type LatLon,
  type NavRoute,
  type Place,
  type TurnManeuver,
} from "@copibus/core";
import { ScreenOffWarning, useWakeLock } from "./ScreenOn.tsx";
import { mapIsDark, useMapTheme } from "./mapTheme.ts";
import { hushEve, sayAfter as say, sayNow, wakeEve } from "./Mascot.tsx";
import { warmVoice } from "./cloudVoice.ts";
import { useConfirm } from "./Confirm.tsx";
import { useBackGesture } from "./driveSession.ts";
import { NavFetchError, fetchRoute, readVehicle } from "./navApi.ts";
import { useNavMap } from "./navMap.ts";

/** Simulated bus speed (m/s): about 50 km/h, sped up 4 times. */
const SIM_MS = 14 * 4;
/** Beyond this accuracy a fix is shown but never trusted (Wi-Fi, a PC). */
const POOR_ACCURACY_M = 30;

interface Fix {
  readonly pos: LatLon;
  readonly accuracy: number;
  readonly heading: number | null;
  readonly time: number;
  /** Matched on the route shown when the fix came: where along it, and how far off. */
  readonly along: number | null;
  readonly off: number | null;
  /** The last point matched on the road, kept while the bus is off it. */
  readonly lastAlong: number | null;
  readonly route: NavRoute;
}

function TurnIcon({ m }: { m: TurnManeuver | null }) {
  if (!m) return <Flag className="ico" aria-hidden="true" />;
  if ([9, 10, 11, 18, 20, 23].includes(m.type)) return <CornerUpRight className="ico" aria-hidden="true" />;
  if ([14, 15, 16, 19, 21, 24].includes(m.type)) return <CornerUpLeft className="ico" aria-hidden="true" />;
  if (m.type === 26) return <RotateCw className="ico" aria-hidden="true" />;
  if (m.type === 12 || m.type === 13) return <Undo2 className="ico" aria-hidden="true" />;
  return <ArrowUp className="ico" aria-hidden="true" />;
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const nowSecOfDay = (ms: number) => {
  const d = new Date(ms);
  return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds();
};
const minutes = (s: number) => (s < 3600 ? `${Math.max(1, Math.round(s / 60))} min` : `${Math.floor(s / 3600)} h ${String(Math.round((s % 3600) / 60)).padStart(2, "0")}`);

export default function Navigate({ initial, stops, simulate, onClose }: { initial: NavRoute; stops: readonly Place[]; simulate: boolean; onClose: () => void }) {
  const [route, setRoute] = useState(initial);
  /** Stops reached before the current route was computed (a new route only covers the ones left). */
  const [base, setBase] = useState(0);
  const [vehicle] = useState(readVehicle);
  const [routeAt, setRouteAt] = useState(() => Date.now());
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [fix, setFix] = useState<Fix | null>(null);
  const [gps, setGps] = useState<"waiting" | "ok" | "denied">("waiting");
  const [muted, setMuted] = useState(false);
  const [follow, setFollow] = useState(true);
  const [offSince, setOffSince] = useState<number | null>(null);
  const [rerouting, setRerouting] = useState(false);
  /** The last try for a new route failed: the driver is told to join the planned road again. */
  const [noRoute, setNoRoute] = useState<"offline" | "failed" | null>(null);
  const [arrived, setArrived] = useState(false);
  const [simStart] = useState(() => Date.now());
  const trackRef = useRef<{ along: number; time: number } | null>(null);
  const saidRef = useRef(new Set<string>());
  const mapBox = useRef<HTMLDivElement | null>(null);
  const [theme] = useMapTheme();
  const night = mapIsDark(theme, nowMs);

  // Clock: faster while simulating so the bus glides.
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), simulate ? 250 : 1000);
    return () => window.clearInterval(id);
  }, [simulate]);

  const { state: screen, controller: wakeLock } = useWakeLock();
  useEffect(() => warmVoice(), []);
  useEffect(() => {
    void wakeLock.enable();
    return () => void wakeLock.disable();
  }, [wakeLock]);
  useEffect(() => () => hushEve("free GPS closed"), []);

  // The GPS callback matches each fix on the route shown now, without restarting the watch.
  const routeRef = useRef(route);
  useEffect(() => {
    routeRef.current = route;
  });
  useEffect(() => {
    if (simulate) return;
    const geo = navigator.geolocation as Geolocation | undefined;
    if (!geo) return;
    const id = geo.watchPosition(
      (p) => {
        const now = Date.now();
        const moving = p.coords.speed !== null && p.coords.speed > 2;
        const heading = moving && p.coords.heading !== null && !Number.isNaN(p.coords.heading) ? p.coords.heading : null;
        const pos: LatLon = [p.coords.latitude, p.coords.longitude];
        const r = routeRef.current;
        // Same match as the service drive: near the last good fix, no further than the bus can have gone, facing its way.
        const proj = p.coords.accuracy <= POOR_ACCURACY_M ? matchFix(r.line, pos, trackRef.current, heading, p.coords.accuracy, now) : null;
        const onRoad = proj !== null && proj.off <= REROUTE_OFF_M;
        if (proj && onRoad) trackRef.current = { along: proj.along, time: now };
        setGps("ok");
        setFix({ pos, accuracy: p.coords.accuracy, heading, time: now, along: proj?.along ?? null, off: proj?.off ?? null, lastAlong: trackRef.current?.along ?? null, route: r });
      },
      (err) => {
        // A passing error (timeout, a tunnel) keeps the last fix: it goes stale on its own after 10 s.
        if (err.code !== err.PERMISSION_DENIED) return;
        setFix(null);
        setGps("denied");
      },
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 },
    );
    return () => geo.clearWatch(id);
  }, [simulate]);

  // Where the bus is along the road: simulated, or the GPS fix matched like in the service drive.
  const simAlong = simulate ? Math.min(route.lengthM, ((nowMs - Math.max(simStart, routeAt)) / 1000) * SIM_MS) : null;
  // A fix for another route (just replaced), too old (screen locked) or too vague places nothing.
  const trusted = !simulate && fix !== null && fix.route === route && nowMs - fix.time < 10_000;
  const off = trusted ? fix.off : null;
  const along = simulate ? simAlong : trusted && fix.off !== null && fix.off <= REROUTE_OFF_M ? fix.along : null;
  const bus: LatLon | null = simulate ? (simAlong !== null ? pointAlong(route.line, simAlong) : null) : (fix?.pos ?? null);
  const heading = simulate ? (simAlong !== null ? headingAlong(route.line, simAlong) : null) : (fix?.heading ?? null);
  const offRoute = !simulate && off !== null && off > REROUTE_OFF_M;
  // Off the road, the time and distance left count from the last point matched on it.
  const known = along ?? (trusted ? fix.lastAlong : null);
  const left = Math.max(0, route.lengthM - (known ?? 0));
  const leftS = remainingSeconds(route, known);
  const next = upcomingTurn(route.maneuvers, known);
  const reached = Math.min(stops.length, base + stopsReached(route, known));
  const dest = stops[stops.length - 1] as Place;
  const target = stops[Math.min(reached, stops.length - 1)] ?? dest;
  // Distance and time to the next stop when there are several.
  const targetEnd = route.legEnds[Math.min(reached - base, route.legEnds.length - 1)] ?? route.lengthM;

  // Off the road for a while: a new route from where the bus is, facing its way.
  if (off !== null && off > REROUTE_OFF_M && offSince === null) setOffSince(nowMs);
  if ((off === null || off <= REROUTE_OFF_M) && offSince !== null) setOffSince(null);
  // Decided while rendering (React's "adjust state on change" pattern); the effect below fetches.
  if (noRoute !== null && along !== null) setNoRoute(null);
  if (!rerouting && !arrived && fix && shouldReroute(off, offSince, routeAt, nowMs)) setRerouting(true);
  useEffect(() => {
    if (!rerouting || !fix) return;
    // Said once per episode: the tries that follow a failure stay silent.
    if (!muted && noRoute === null) sayNow("Je recalcule l'itinéraire.");
    let alive = true;
    const left = stops.slice(reached);
    fetchRoute(fix.pos, left.map((p): LatLon => [p.lat, p.lon]), fix.heading, vehicle)
      .then((r) => {
        if (!alive) return;
        trackRef.current = null;
        saidRef.current = new Set([...saidRef.current].filter((k) => k === "start" || k.startsWith("stop:")));
        setBase(reached);
        setRoute(r);
        setNoRoute(null);
      })
      .catch((e: unknown) => {
        // Kept on the old route; the next try waits REROUTE_MIN_GAP_MS.
        if (!alive) return;
        const why = e instanceof NavFetchError && e.kind === "offline" ? "offline" : "failed";
        if (!muted && noRoute === null) sayNow(`${why === "offline" ? "Pas de réseau" : "Je ne trouve pas de nouveau chemin"}. Rejoins le trajet prévu, je réessaie.`);
        setNoRoute(why);
      })
      .finally(() => {
        if (!alive) return;
        setRouteAt(Date.now());
        setOffSince(null);
        setRerouting(false);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one request per rerouting episode, from the fix that started it
  }, [rerouting]);

  // Ève: the start, every turn (far then near), the arrival.
  useEffect(() => {
    if (muted) return;
    if (!saidRef.current.has("start")) {
      saidRef.current.add("start");
      const first = stops.length > 1 && stops[0] ? ` Première étape : ${stops[0].name}.` : "";
      say(`C'est parti pour ${dest.name}. ${spokenDistance(route.lengthM)}, environ ${minutes(route.durationS)}.${first}`);
    }
    if (along === null || arrived) return;
    // A stop on the way: said once, with the one that follows.
    const key = `stop:${reached}`;
    if (reached > 0 && reached < stops.length && !saidRef.current.has(key)) {
      const done = stops[reached - 1];
      const then = stops[reached];
      if (done && then && say(`Étape ${reached} : ${done.name}. Prochaine étape : ${then.name}.`)) saidRef.current.add(key);
    }
    const call = turnCall(route.maneuvers, along, saidRef.current);
    if (call && say(call.text)) for (const k of [call.key, ...call.covers]) saidRef.current.add(k);
  }, [along, route, muted, arrived, dest, reached, stops]);
  if (!arrived && along !== null && reached >= stops.length && left <= NAV_ARRIVED_M) setArrived(true);
  useEffect(() => {
    if (arrived && !muted) say(`Tu es arrivé : ${dest.name}.`);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, at the arrival
  }, [arrived]);

  const map = useNavMap(mapBox, night, { line: route.line, along, bus, heading, stops: stops.slice(reached).map((p): LatLon => [p.lat, p.lon]), follow, fast: simulate }, () => setFollow(false));

  // Leaving in the middle of the road asks first, like the service drive.
  const [ask, confirmSheet] = useConfirm();
  const asking = useRef(false);
  const leave = async () => {
    if (simulate || arrived) return onClose();
    if (asking.current) return;
    asking.current = true;
    const yes = await ask({ title: "Arrêter le guidage ?", text: `Ève ne te guidera plus vers ${dest.name}.`, ok: "Arrêter" });
    asking.current = false;
    if (yes) onClose();
  };
  useBackGesture(() => void leave());

  // Without network the driver stays off the road in words too, even when the last fix gets old.
  const away = offRoute || noRoute !== null;
  const awayText = noRoute !== null ? "Rejoins le trajet prévu" : "Ève calcule un nouveau chemin…";
  const phrase = next ? maneuverPhrase(next.maneuver) : null;
  return createPortal(
    <div className="drive nav" role="dialog" aria-modal="true" aria-label={`GPS vers ${dest.name}`}>
      <header className="drive-top tone-line">
        <button type="button" className="drive-exit" onClick={() => void leave()} aria-label="Quitter le GPS">
          <ArrowLeft className="ico" aria-hidden="true" />
          <span className="drive-exit-text">Fin</span>
        </button>
        <span className="drive-badge drive-badge-empty nav-turn" aria-hidden="true">
          <TurnIcon m={arrived || away ? null : (next?.maneuver ?? null)} />
        </span>
        <div className="drive-head" aria-live="polite">
          <p className="drive-mode">{arrived ? "Arrivé" : away ? "Hors itinéraire" : next ? formatDistance(next.distM) : formatDistance(left)}</p>
          <p className="drive-dest">
            {arrived ? dest.name : away ? awayText : phrase ? capitalize(phrase) : `Continue vers ${target.name}`}
          </p>
        </div>
      </header>

      {confirmSheet}
      <div className="drive-view">
      <ScreenOffWarning state={screen} />
      <div className="drive-map">
        <div ref={mapBox} className={`drive-map-canvas${map.ready ? "" : " is-loading"}`} />
        {!map.ready && (
          <div className="drive-map-cover" role="status">
            <p className="drive-map-cover-title">{map.failed ? "Carte indisponible · Guidage vocal actif" : "Chargement de la carte…"}</p>
          </div>
        )}
        {noRoute !== null ? (
          <p className="drive-off" role="status">
            {noRoute === "offline" ? "Pas de réseau" : "Pas de nouveau chemin"} : je réessaie tout seul
          </p>
        ) : (
          rerouting && <p className="drive-off">Nouvel itinéraire…</p>
        )}
        {!simulate && gps === "denied" && <p className="drive-off">GPS refusé : autorise la position pour Copibus.</p>}
        {!follow && (
          <button type="button" className="btn drive-recenter" onClick={() => setFollow(true)}>
            <LocateFixed className="ico" aria-hidden="true" /> Recentrer
          </button>
        )}
      </div>
      </div>

      <footer className="nav-foot">
        <div className="nav-eta">
          <strong className="clock">{formatClock(nowSecOfDay(nowMs) + leftS)}</strong>
          <span className="muted">
            {formatDistance(left)} · {minutes(leftS)}
            {simulate ? " · simulation" : ""}
          </span>
          {stops.length > 1 && !arrived && (
            <span className="nav-stop">
              Étape {reached + 1}/{stops.length} : {target.name} · {formatDistance(Math.max(0, targetEnd - (known ?? 0)))}
            </span>
          )}
          <span className="muted small">
            {VEHICLES[vehicle].label} · {vehicleLimits(vehicle)} · © OpenStreetMap, Valhalla
          </span>
        </div>
        <button
          type="button"
          className="btn nav-mute"
          aria-pressed={muted}
          onClick={() => {
            if (muted) wakeEve();
            else hushEve("silence button");
            setMuted(!muted);
          }}
        >
          {muted ? <VolumeX className="ico" aria-hidden="true" /> : <Volume2 className="ico" aria-hidden="true" />}
          {muted ? "Muet" : "Voix"}
        </button>
      </footer>
    </div>,
    document.body,
  );
}
