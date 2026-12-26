import { decodePolyline, displayStopName, formatClock, type Connection, type LinePackage, type Trip } from "@copibus/core";
import type { DriveLeg } from "./Drive.tsx";

/** A TEC trip as a course of the driving screen: route, stops and times straight from the timetable. */
export function courseLeg(
  course: string,
  found: { readonly trip: Trip; readonly pkg: LinePackage },
  extra: { readonly note?: string | undefined; readonly front?: string | null | undefined; readonly connections?: readonly Connection[] | undefined; readonly headsign?: string } = {},
): DriveLeg {
  const { trip, pkg } = found;
  const first = trip.times[0];
  const last = trip.times.at(-1);
  const pattern = pkg.patterns[trip.pattern];
  return {
    course,
    title: `${first ? formatClock(first.departure) : ""} ${course} ${first ? displayStopName(first.stop.name) : ""} → ${last ? displayStopName(last.stop.name) : ""}`.trim(),
    line: pattern ? decodePolyline(pattern.shape) : [],
    stops: trip.times,
    route: { shortName: pkg.route.short_name, color: pkg.route.color, textColor: pkg.route.text_color },
    headsign: extra.headsign ?? displayStopName(trip.headsign),
    note: extra.note,
    front: extra.front ?? null,
    connections: extra.connections,
    turns: { routeId: pkg.route.id, pattern: trip.pattern },
    tripId: trip.id,
  };
}
