// The course the test drives, read from the app's own data exactly as the app reads it.
import { readFileSync } from "node:fs";
import { decodePolyline, displayStopName, feedCovers, findCourseTrip, parseDutyFile, parseLinePackage, parseNetworkIndex, parseServiceTime, planDutyDay } from "../../../packages/core/src/index.ts";

const data = (file) => JSON.parse(readFileSync(new URL(`../../../apps/app/public/data/${file}`, import.meta.url), "utf8"));
const REGION = "L";

/** The next day, from today, on which `versionId` really runs, and its course `course` with its line on the map. */
export function nextRun(versionId, course) {
  const index = parseNetworkIndex(data("index.json"));
  const packages = index.lines.map((l) => parseLinePackage(data(l.file)));
  const services = packages.flatMap((p) => p.services);
  const versions = parseDutyFile(data("duties.json"));
  const version = versions.find((v) => v.id === versionId);
  if (!version) throw new Error(`${versionId} is not in the catalogue`);
  for (let i = 0; i < 60; i++) {
    const day = new Date();
    day.setHours(12, 0, 0, 0);
    day.setDate(day.getDate() + i);
    const ymd = `${day.getFullYear()}${String(day.getMonth() + 1).padStart(2, "0")}${String(day.getDate()).padStart(2, "0")}`;
    if (!feedCovers(index.source, ymd)) continue;
    const plan = planDutyDay(versions, version.service, ymd, services, REGION, true, null, packages);
    if (plan.status !== "ready" || plan.version.id !== versionId || plan.timetableYmd !== ymd) continue;
    const entry = version.entries.find((e) => e.course === course);
    const match = findCourseTrip(packages, course, ymd, parseServiceTime(entry.start));
    if (match.status !== "found") throw new Error(`${course} not found on ${ymd}: ${match.status}`);
    const { trip, pkg } = match;
    return {
      ymd,
      service: version.service,
      line: decodePolyline(pkg.patterns[trip.pattern].shape),
      stops: trip.times.map((t) => ({ name: displayStopName(t.stop.name), departure: t.departure })),
      departure: trip.times[0].departure,
      arrival: trip.times.at(-1).arrival,
      /** How far to shift the page's clock so that it reads `seconds` after midnight of that day. */
      clockShift: (seconds) => new Date(day).setHours(0, 0, 0, 0) + seconds * 1000 - Date.now(),
    };
  }
  throw new Error(`${versionId} runs on no day of the loaded timetable`);
}

const RAD = Math.PI / 180;
export function metres([aLat, aLon], [bLat, bLon]) {
  return Math.hypot((bLat - aLat) * 110_574, (bLon - aLon) * 111_320 * Math.cos(aLat * RAD));
}
export const lengthOf = (line) => line.slice(1).reduce((sum, p, i) => sum + metres(line[i], p), 0);
