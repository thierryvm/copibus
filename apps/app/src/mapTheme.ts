import { useEffect, useState } from "react";

/** How the driving map is drawn: following the sun, always dark, or always light. */
export type MapTheme = "auto" | "dark" | "light";

export const MAP_THEMES: readonly { id: MapTheme; label: string }[] = [
  { id: "auto", label: "Auto" },
  { id: "dark", label: "Sombre" },
  { id: "light", label: "Claire" },
];

/** Remembered on the phone: the map theme chosen by the driver. */
export const MAP_THEME_KEY = "copibus.drive.mapTheme";
/** The former on/off night map ("1" = dark), read once so a driver who chose it keeps it. */
const LEGACY_NIGHT_KEY = "copibus.drive.night";

function isTheme(v: string | null): v is MapTheme {
  return v === "auto" || v === "dark" || v === "light";
}

/** The chosen theme; storage can be blocked, then Auto. */
export function readMapTheme(): MapTheme {
  try {
    const v = localStorage.getItem(MAP_THEME_KEY);
    if (isTheme(v)) return v;
    // Before Auto existed, the night map was an explicit choice (off by default).
    return localStorage.getItem(LEGACY_NIGHT_KEY) === "1" ? "dark" : "auto";
  } catch {
    return "auto";
  }
}

export function writeMapTheme(theme: MapTheme): void {
  try {
    localStorage.setItem(MAP_THEME_KEY, theme);
    // Other readers in the same tab (driving screen, Moi) follow at once.
    window.dispatchEvent(new StorageEvent("storage", { key: MAP_THEME_KEY }));
  } catch {
    // Not remembered: the choice holds until the screen closes.
  }
}

/** The theme, kept in step with other screens and tabs. */
export function useMapTheme(): [MapTheme, (t: MapTheme) => void] {
  const [theme, setTheme] = useState(readMapTheme);
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === MAP_THEME_KEY || e.key === null) setTheme(readMapTheme());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  return [
    theme,
    (t: MapTheme) => {
      writeMapTheme(t);
      setTheme(t);
    },
  ];
}

/** Banneux: every line of the depot is within a few minutes of sunset from here. */
const HOME = { lat: 50.53, lon: 5.72 };

const RAD = Math.PI / 180;

/** Sun elevation in degrees at a time and place (NOAA approximation, well under a degree off). */
export function sunElevation(ms: number, lat: number = HOME.lat, lon: number = HOME.lon): number {
  const days = ms / 86_400_000 + 2440587.5 - 2451545; // days since J2000.0
  const meanLon = (280.46 + 0.9856474 * days) % 360;
  const anomaly = ((357.528 + 0.9856003 * days) % 360) * RAD;
  const eclLon = (meanLon + 1.915 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly)) * RAD;
  const obliquity = (23.439 - 0.0000004 * days) * RAD;
  const decl = Math.asin(Math.sin(obliquity) * Math.sin(eclLon));
  const ra = Math.atan2(Math.cos(obliquity) * Math.sin(eclLon), Math.cos(eclLon));
  const gmst = (280.46061837 + 360.98564736629 * days) % 360;
  const hourAngle = (gmst + lon) * RAD - ra;
  const latR = lat * RAD;
  return Math.asin(Math.sin(latR) * Math.sin(decl) + Math.cos(latR) * Math.cos(decl) * Math.cos(hourAngle)) / RAD;
}

/** Below this sun elevation the cabin is dim enough for the dark map (official sunset is -0.833°). */
const DUSK_ELEVATION = -0.833;

/** Whether the map is drawn dark at that moment. */
export function mapIsDark(theme: MapTheme, ms: number): boolean {
  if (theme !== "auto") return theme === "dark";
  return sunElevation(ms) < DUSK_ELEVATION;
}
