/** The other buses on the driving map: a badge with the line number, and an arrow the way it heads. */
import type { GeoJSONSource, Map as MapLibre } from "maplibre-gl";
import type { MapBus } from "@copibus/core";

const SOURCE = "other-buses";
const HEADINGS = "bus-headings";
const INK = "#05070d";
/** Pale, so the orange of the driver's own connection stands out. */
const OTHER = "#dfe8f5";
const LINKED = "#ffb547";
const SHARP = 2;
/** The drawings below, shown 1.45 times bigger than half their size: big enough to read at a glance from the wheel. */
export const BADGE_RATIO = (2 * SHARP) / 1.45;

type Placed = Pick<MapBus, "line" | "lat" | "lon"> & { readonly bearing?: number | undefined };

function canvas(w: number, h: number): CanvasRenderingContext2D | null {
  const c = document.createElement("canvas");
  c.width = w * SHARP;
  c.height = h * SHARP;
  const g = c.getContext("2d");
  g?.scale(SHARP, SHARP);
  return g;
}

/** Drawn at BADGE_RATIO times the size for sharp screens. */
export function lineBadgeImage(line: string, fill = LINKED): ImageData | null {
  const h = 44;
  const w = Math.max(h, 22 * line.length + 24);
  const g = canvas(w, h);
  if (!g) return null;
  g.fillStyle = fill;
  g.strokeStyle = INK;
  g.lineWidth = 4;
  g.beginPath();
  g.roundRect(2, 2, w - 4, h - 4, 12);
  g.fill();
  g.stroke();
  g.fillStyle = INK;
  g.font = "bold 26px sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(line, w / 2, h / 2 + 1);
  return g.getImageData(0, 0, w * SHARP, h * SHARP);
}

/** The arrow sits at the top of a square centred on the bus: turning the square points it. */
function headingImage(fill: string): ImageData | null {
  const size = 136;
  const g = canvas(size, size);
  if (!g) return null;
  g.fillStyle = fill;
  g.strokeStyle = INK;
  g.lineWidth = 4;
  g.lineJoin = "round";
  g.beginPath();
  g.moveTo(size / 2, 4);
  g.lineTo(size / 2 + 17, 28);
  g.lineTo(size / 2 - 17, 28);
  g.closePath();
  g.fill();
  g.stroke();
  return g.getImageData(0, 0, size * SHARP, size * SHARP);
}

const points = (buses: readonly Placed[], properties: (b: Placed) => Record<string, unknown>) => ({
  type: "FeatureCollection" as const,
  features: buses.map((b) => ({ type: "Feature" as const, properties: properties(b), geometry: { type: "Point" as const, coordinates: [b.lon, b.lat] } })),
});

export function addMapBusLayers(map: MapLibre): void {
  for (const id of [HEADINGS, SOURCE]) map.addSource(id, { type: "geojson", data: points([], () => ({})) });
  for (const [name, fill] of [["heading-other", OTHER], ["heading-linked", LINKED]] as const) {
    const image = headingImage(fill);
    if (image) map.addImage(name, image, { pixelRatio: BADGE_RATIO });
  }
  map.addLayer({
    id: HEADINGS,
    type: "symbol",
    source: HEADINGS,
    layout: { "icon-image": ["get", "icon"], "icon-rotate": ["get", "bearing"], "icon-rotation-alignment": "map", "icon-pitch-alignment": "viewport", "icon-allow-overlap": true, "icon-ignore-placement": true },
  });
  map.addLayer({ id: SOURCE, type: "symbol", source: SOURCE, layout: { "icon-image": ["get", "icon"], "icon-allow-overlap": true, "icon-ignore-placement": true } });
}

/** `linked`: the connections' buses, whose orange badge is drawn by the driving screen; only their arrow is ours. */
export function drawMapBuses(map: MapLibre, others: readonly Placed[], linked: readonly Placed[]): void {
  for (const { line } of others) {
    const icon = `other-bus-${line}`;
    if (map.hasImage(icon)) continue;
    const image = lineBadgeImage(line, OTHER);
    if (image) map.addImage(icon, image, { pixelRatio: BADGE_RATIO });
  }
  (map.getSource(SOURCE) as GeoJSONSource | undefined)?.setData(points(others, (b) => ({ icon: `other-bus-${b.line}` })));
  const heading = (buses: readonly Placed[], icon: string) => points(buses.filter((b) => b.bearing !== undefined), (b) => ({ icon, bearing: b.bearing })).features;
  (map.getSource(HEADINGS) as GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: [...heading(others, "heading-other"), ...heading(linked, "heading-linked")] });
}
