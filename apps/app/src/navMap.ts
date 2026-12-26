/**
 * The map of the free GPS: the road ahead in strong blue, the part driven in
 * grey, the bus and the destination. Same tiles, colours and camera as the
 * service drive, so the driver finds the same picture. A "reports" source is
 * ready for colleagues' road alerts once the shared backend exists.
 */
import { useEffect, useRef, useState, type RefObject } from "react";
import { Map as MapLibre, setWorkerUrl, type GeoJSONSource } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { splitLine, type LatLon } from "@copibus/core";
import { lightenNightMap, routeScale } from "./nightMap.ts";
import { STYLE_DAY, STYLE_NIGHT } from "./prefetch.ts";

setWorkerUrl(workerUrl);

const ROUTE_COLOR = "#1660ff";
const DONE_COLOR = "#8a94a6";
const END_COLOR = "#dc2626";
/** A stop on the way (a station of a special service). */
const STOP_COLOR = "#f59e0b";

type Geometry = { type: "LineString"; coordinates: [number, number][] } | { type: "Point"; coordinates: [number, number] };
interface Feature {
  type: "Feature";
  properties: Record<string, string | number | boolean>;
  geometry: Geometry;
}
const collection = (features: Feature[]) => ({ type: "FeatureCollection" as const, features });
const lineFeature = (pts: readonly LatLon[]): Feature[] =>
  pts.length >= 2 ? [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: pts.map(([la, lo]) => [lo, la]) } }] : [];
const point = (p: LatLon | null): Feature[] => (p ? [{ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [p[1], p[0]] } }] : []);
const points = (list: readonly LatLon[]): Feature[] => list.flatMap((p, i) => point(p).map((f) => ({ ...f, properties: { last: i === list.length - 1 } })));

export interface NavMapView {
  readonly line: readonly LatLon[];
  readonly along: number | null;
  readonly bus: LatLon | null;
  readonly heading: number | null;
  /** The stops still ahead, the destination last. */
  readonly stops: readonly LatLon[];
  readonly follow: boolean;
  readonly fast: boolean;
}

/** Builds the map in `box` and keeps it in step with `view`. Returns whether it is drawn, or failed to load. */
export function useNavMap(box: RefObject<HTMLDivElement | null>, night: boolean, view: NavMapView, onDrag: () => void): { ready: boolean; failed: boolean } {
  const mapRef = useRef<MapLibre | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const dragRef = useRef(onDrag);
  useEffect(() => {
    dragRef.current = onDrag;
  });

  useEffect(() => {
    const container = box.current;
    if (!container) return;
    let map: MapLibre;
    try {
      map = new MapLibre({ container, style: night ? STYLE_NIGHT : STYLE_DAY, center: [5.7, 50.55], zoom: 12, attributionControl: { compact: true }, pitchWithRotate: false });
    } catch {
      const id = window.setTimeout(() => setFailed(true), 0);
      return () => window.clearTimeout(id);
    }
    mapRef.current = map;
    let loaded = false;
    // The message can hold a tile URL, which reveals the position: log only the kind.
    map.on("error", () => {
      console.warn("map error");
      if (!loaded) setFailed(true);
    });
    map.on("load", () => {
      loaded = true;
      if (night) lightenNightMap(map);
      const k = routeScale(map.getContainer().clientWidth);
      for (const id of ["route-done", "route", "dest", "bus", "reports"]) map.addSource(id, { type: "geojson", data: collection([]) });
      map.addLayer({ id: "route-done", type: "line", source: "route-done", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": DONE_COLOR, "line-width": 5 * k, "line-opacity": 0.7 } });
      map.addLayer({ id: "route-halo", type: "line", source: "route", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#ffffff", "line-width": 14 * k } });
      map.addLayer({ id: "route", type: "line", source: "route", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ROUTE_COLOR, "line-width": 8 * k } });
      map.addLayer({ id: "dest", type: "circle", source: "dest", paint: { "circle-radius": 10 * k, "circle-color": ["case", ["get", "last"], END_COLOR, STOP_COLOR], "circle-stroke-color": "#ffffff", "circle-stroke-width": 3 * k } });
      map.addLayer({ id: "bus", type: "circle", source: "bus", paint: { "circle-radius": 11 * k, "circle-color": "#ffffff", "circle-stroke-color": ROUTE_COLOR, "circle-stroke-width": 5 * k } });
      setFailed(false);
      setReady(true);
    });
    map.on("dragstart", () => dragRef.current());
    return () => {
      setReady(false);
      mapRef.current = null;
      map.remove();
    };
  }, [box, night]);

  const { line, along, bus, heading, stops, follow, fast } = view;
  const stopsKey = stops.map((p) => p.join(",")).join(";");
  const alongKey = along === null ? -1 : Math.round(along / 5);

  // The road: grey behind the bus, blue ahead. Redrawn every 5 m, not every frame.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const { done, ahead } = splitLine(line, along);
    (map.getSource("route-done") as GeoJSONSource | undefined)?.setData(collection(lineFeature(done)));
    (map.getSource("route") as GeoJSONSource | undefined)?.setData(collection(lineFeature(ahead)));
    (map.getSource("dest") as GeoJSONSource | undefined)?.setData(collection(points(stops)));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- alongKey stands for along, stopsKey for stops
  }, [ready, line, alongKey, stopsKey]);

  // A fresh route (start, new route after a detour): show it whole first.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || line.length < 2 || bus) return;
    let w = 180;
    let s = 90;
    let e = -180;
    let n = -90;
    for (const [la, lo] of line) {
      w = Math.min(w, lo);
      e = Math.max(e, lo);
      s = Math.min(s, la);
      n = Math.max(n, la);
    }
    map.fitBounds([[w, s], [e, n]], { padding: 48, duration: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the line itself changes
  }, [ready, line]);

  const busLat = bus?.[0] ?? null;
  const busLon = bus?.[1] ?? null;
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    (map.getSource("bus") as GeoJSONSource | undefined)?.setData(collection(busLat !== null && busLon !== null ? point([busLat, busLon]) : []));
    if (busLat === null || busLon === null || !follow) return;
    const h = map.getContainer().clientHeight;
    map.easeTo({
      center: [busLon, busLat],
      zoom: 17,
      bearing: heading ?? map.getBearing(),
      pitch: 45,
      padding: { top: Math.round(h * 0.45), bottom: 0, left: 0, right: 0 },
      duration: fast ? 250 : 900,
      easing: (t) => t,
    });
  }, [ready, busLat, busLon, heading, follow, fast]);

  return { ready, failed };
}
