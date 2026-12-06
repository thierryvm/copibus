/**
 * Weather from Open-Meteo (free, no key, non-commercial use, CC BY 4.0).
 * Answers are one or two short sentences for a driver.
 */
export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

const DEFAULT_PLACE = "Banneux";
const TIMEOUT_MS = 6000;

const WMO: ReadonlyArray<readonly [number, string]> = [
  [0, "ciel dégagé"],
  [1, "plutôt dégagé"],
  [2, "partiellement nuageux"],
  [3, "couvert"],
  [48, "brouillard"],
  [55, "bruine"],
  [57, "bruine verglaçante"],
  [65, "pluie"],
  [67, "pluie verglaçante"],
  [77, "neige"],
  [82, "averses"],
  [86, "averses de neige"],
  [99, "orage"],
];

/** French label of a WMO weather code (Open-Meteo `weather_code`). */
export function weatherLabel(code: number): string {
  for (const [max, label] of WMO) if (code <= max) return label;
  return "temps inconnu";
}

const FREEZING = new Set([56, 57, 66, 67]);

async function getJson(fetchFn: Fetch, url: string): Promise<unknown> {
  const res = await fetchFn(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

interface Place {
  readonly name: string;
  readonly lat: number;
  readonly lon: number;
}

async function geocode(fetchFn: Fetch, name: string): Promise<Place | null> {
  const url = `https://geocoding-api.open-meteo.com/v1/search?count=1&language=fr&countryCode=BE&name=${encodeURIComponent(name)}`;
  const json = (await getJson(fetchFn, url)) as { results?: { name: string; latitude: number; longitude: number }[] };
  const hit = json.results?.[0];
  return hit ? { name: hit.name, lat: hit.latitude, lon: hit.longitude } : null;
}

interface Forecast {
  current: { temperature_2m: number; weather_code: number; wind_speed_10m: number; precipitation: number };
  hourly: { time: string[]; temperature_2m: number[]; weather_code: number[]; precipitation_probability: number[] };
}

/** Builds the spoken sentence from an Open-Meteo forecast. Exported for tests. */
export function weatherSentence(place: string, f: Forecast): string {
  const c = f.current;
  const now = `${place} : ${Math.round(c.temperature_2m)} °C, ${weatherLabel(c.weather_code)}, vent ${Math.round(c.wind_speed_10m)} km/h.`;
  const hours = f.hourly.time.map((t, i) => ({
    h: t.slice(11, 13),
    p: f.hourly.precipitation_probability[i] ?? 0,
    code: f.hourly.weather_code[i] ?? 0,
    t: f.hourly.temperature_2m[i] ?? c.temperature_2m,
  }));
  const wet = hours.filter((x) => x.p >= 50);
  const later = wet.length > 0 ? ` Pluie probable vers ${wet.map((x) => `${Number(x.h)} h`).slice(0, 3).join(", ")}.` : " Pas de pluie probable dans les 4 h.";
  const icy =
    FREEZING.has(c.weather_code) ||
    hours.some((x) => FREEZING.has(x.code)) ||
    ((c.temperature_2m <= 1 || hours.some((x) => x.t <= 1)) && (c.precipitation > 0 || wet.length > 0));
  return now + later + (icy ? " ATTENTION : risque de verglas." : "");
}

export async function weather(fetchFn: Fetch, placeName?: string): Promise<string> {
  const name = placeName?.trim() || DEFAULT_PLACE;
  const place = await geocode(fetchFn, name);
  if (!place) return `Lieu « ${name} » introuvable en Belgique.`;
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}` +
    "&current=temperature_2m,weather_code,wind_speed_10m,precipitation" +
    "&hourly=temperature_2m,weather_code,precipitation_probability&forecast_hours=4&timezone=Europe%2FBrussels";
  const f = (await getJson(fetchFn, url)) as Forecast;
  return weatherSentence(place.name, f);
}
