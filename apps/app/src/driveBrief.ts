import { displayStopName, formatClock, type DriveStep } from "@copibus/core";
import type { DriveLeg } from "./Drive.tsx";

/** "Liège, Gare des Guillemins" is read as "Guillemins" at the wheel; any other name stays whole. */
export function shortDestination(name: string): string {
  return name.replace(/^Liège, Gare des Guillemins/u, "Guillemins");
}

/** One line that names a step in the menu, so the driver knows where a touch takes him. */
export function stepBrief(step: DriveStep<DriveLeg> | undefined): string {
  if (!step || step.kind === "end") return "Service terminé";
  if (step.kind === "depot") return `${step.phase === "coupure" ? "Coupure au dépôt" : "Au dépôt"}, départ ${formatClock(step.end)}`;
  if (step.kind === "course") {
    const first = step.leg.stops[0];
    return `${step.leg.route ? `Ligne ${step.leg.route.shortName}` : "Course"} vers ${shortDestination(displayStopName(step.leg.headsign))}${first ? `, départ ${formatClock(first.departure)}` : ""}`;
  }
  if (step.role === "in") return "Retour au dépôt";
  if (step.role === "out" || step.empty) return `À vide vers ${shortDestination(displayStopName(step.to.stop.name))}`;
  return `Pause, départ ${formatClock(step.to.departure)}`;
}
