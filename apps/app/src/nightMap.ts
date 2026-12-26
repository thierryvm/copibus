/**
 * The night map, readable from the wheel. The free dark style draws near-black
 * roads on black (photo of 26/12): here roads and names get light enough to
 * read, on a night blue that does not dazzle.
 *
 * Works on the layers' kind (OpenMapTiles names), not on their ids: a new
 * version of the style keeps its colours. An unknown layer stays as it is.
 */
import type { ExpressionSpecification, LayerSpecification, Map as MapLibre } from "maplibre-gl";

export const NIGHT = {
  ground: "#0d1524",
  green: "#10201f",
  water: "#16406a",
  building: "#1b2841",
  casing: "#060a12",
  path: "#46546c",
  minor: "#66769a",
  main: "#9fb0cc",
  rail: "#3c4a62",
  text: "#e6edf8",
} as const;

const MAIN_ROADS = ["motorway", "trunk", "primary", "secondary", "tertiary"];
const PATHS = ["path", "track", "pier"];
const roadColor: ExpressionSpecification = ["match", ["get", "class"], MAIN_ROADS, NIGHT.main, PATHS, NIGHT.path, ["rail", "transit"], NIGHT.rail, NIGHT.minor];
/** Street names grow with the zoom: 17 is the driving camera. */
const nameSize: ExpressionSpecification = ["interpolate", ["linear"], ["zoom"], 12, 12, 15, 14, 17, 17];

type Change = readonly [kind: "paint" | "layout", name: string, value: unknown];

/** What changes on one layer of the dark style. */
export function nightChanges(layer: LayerSpecification): Change[] {
  if (layer.type === "background") return [["paint", "background-color", NIGHT.ground]];
  const from = "source-layer" in layer ? layer["source-layer"] : undefined;
  if (layer.type === "symbol") {
    if (!layer.layout?.["text-field"]) return [];
    const readable: Change[] = [
      ["paint", "text-color", NIGHT.text],
      ["paint", "text-opacity", 1],
      ["paint", "text-halo-color", NIGHT.casing],
      ["paint", "text-halo-width", 1.8],
      ["paint", "text-halo-blur", 0],
    ];
    return from === "transportation_name" ? [...readable, ["layout", "text-size", nameSize]] : readable;
  }
  if (layer.type === "line" && from === "transportation") {
    return [
      ["paint", "line-color", /casing/i.test(layer.id) ? NIGHT.casing : roadColor],
      ["paint", "line-opacity", 1],
    ];
  }
  if (layer.type === "line" && from === "waterway") return [["paint", "line-color", NIGHT.water]];
  if (layer.type === "fill") {
    if (from === "water") return [["paint", "fill-color", NIGHT.water]];
    if (from === "building") return [["paint", "fill-color", NIGHT.building], ["paint", "fill-outline-color", NIGHT.building]];
    if (from === "landcover" || from === "park") return [["paint", "fill-color", NIGHT.green]];
    if (from === "landuse") return [["paint", "fill-color", NIGHT.ground]];
  }
  return [];
}

/** Lightens the dark style, once it is loaded and before Copibus adds its own layers. */
export function lightenNightMap(map: MapLibre): void {
  for (const layer of map.getStyle().layers) {
    for (const [kind, name, value] of nightChanges(layer)) {
      if (kind === "paint") map.setPaintProperty(layer.id, name as never, value as never);
      else map.setLayoutProperty(layer.id, name as never, value as never);
    }
  }
}

/** On a big screen, seen from further away, the route and the bus are drawn larger. */
export function routeScale(mapWidth: number): number {
  return mapWidth >= 900 ? 1.6 : 1;
}
