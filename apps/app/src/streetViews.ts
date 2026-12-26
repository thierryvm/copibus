/**
 * The road view of each stop (streetview.json), checked with Google's metadata
 * API: see tools/streetview/README.md. A bare position lets Google pick the closest
 * 360° photo, sometimes a stranger's isolated one.
 */
import { useEffect, useState } from "react";
import { streetViewUrl, type Stop } from "@copibus/core";

/** Where Google's car stood, and its panorama ID; null when there is no road view near the stop. */
export type RoadView = { readonly pano: string; readonly lat: number; readonly lon: number } | null;

/** IDs of Google's own panoramas. Visitors' photos have longer ones ("CIHM0og..."). */
const ROAD_PANO = /^[\w-]{22}$/;

export function parseStreetViews(data: unknown): Map<string, RoadView> {
  const out = new Map<string, RoadView>();
  const stops = typeof data === "object" && data !== null ? (data as { stops?: unknown }).stops : null;
  if (typeof stops !== "object" || stops === null) return out;
  for (const [id, raw] of Object.entries(stops as Record<string, unknown>)) {
    if (raw === null) out.set(id, null);
    else if (Array.isArray(raw)) {
      const [pano, lat, lon] = raw as unknown[];
      if (typeof pano === "string" && ROAD_PANO.test(pano) && typeof lat === "number" && typeof lon === "number") out.set(id, { pano, lat, lon });
    }
  }
  return out;
}

export interface StopLink {
  readonly href: string;
  readonly kind: "street" | "map";
}

/** Google Maps with a pin on the pole. */
export function poleMapUrl(stop: Stop): string {
  return `https://www.google.com/maps/search/?api=1&query=${stop.lat.toFixed(6)}%2C${stop.lon.toFixed(6)}`;
}

/**
 * The links to show for a stop. A checked stop opens its road view. An
 * unchecked one keeps the plain Street View link, which may open a visitor's
 * photo, with the map beside it. Without any road view, only the map.
 */
export function stopLinks(views: ReadonlyMap<string, RoadView>, stop: Stop, heading: number | null): readonly StopLink[] {
  const view = views.get(stop.id);
  if (view) return [{ kind: "street", href: streetViewUrl(view.lat, view.lon, heading, view.pano) }];
  const map: StopLink = { kind: "map", href: poleMapUrl(stop) };
  if (view === null) return [map];
  return [{ kind: "street", href: streetViewUrl(stop.lat, stop.lon, heading) }, map];
}

const NONE: ReadonlyMap<string, RoadView> = new Map();
let loaded: ReadonlyMap<string, RoadView> | null = null;
let loading: Promise<ReadonlyMap<string, RoadView>> | null = null;

function load(): Promise<ReadonlyMap<string, RoadView>> {
  loading ??= fetch("/data/streetview.json")
    .then((r) => (r.ok ? (r.json() as Promise<unknown>) : Promise.reject(new Error(String(r.status)))))
    .then((data) => (loaded = parseStreetViews(data)))
    .catch(() => {
      // Offline: plain links meanwhile, and another try with the next screen.
      loading = null;
      return NONE;
    });
  return loading;
}

/** One download shared by every link on the page. */
export function useStreetViews(): ReadonlyMap<string, RoadView> {
  const [views, setViews] = useState(loaded ?? NONE);
  useEffect(() => {
    let alive = true;
    void load().then((v) => {
      if (alive) setViews(v);
    });
    return () => {
      alive = false;
    };
  }, []);
  return views;
}
