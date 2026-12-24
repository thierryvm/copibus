import { displayStopName, formatClock, layover, pauseLeft, type DriveStep, type Turnaround } from "@copibus/core";
import type { DriveLeg } from "./Drive.tsx";
import { quaiChange } from "./quaiChange.ts";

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

/** " Attention, 3 demi-tours sur ce parcours : après …, après … et après …." or "". */
export function turnaroundBriefing(turnarounds: readonly Turnaround[] | undefined): string {
  if (!turnarounds?.length) return "";
  const places = turnarounds.map((t) => (t.after ? `après ${displayStopName(t.after)}` : null)).filter((p): p is string => p !== null);
  const count = turnarounds.length === 1 ? "un demi-tour" : `${turnarounds.length} demi-tours`;
  if (places.length === 0) return ` Attention, ${count} sur ce parcours.`;
  const list = places.length === 1 ? places[0] : `${places.slice(0, -1).join(", ")} et ${places[places.length - 1]}`;
  return ` Attention, ${count} sur ce parcours : ${list}.`;
}

/**
 * How long the pause before the next departure is: what is left of it once it is under way
 * (`waiting`) or the arrival is confirmed (`nowSec` given), otherwise what the timetable plans.
 */
export function pauseSentence(step: Extract<DriveStep<DriveLeg>, { kind: "transfer" }>, nowSec: number | undefined, waiting: boolean): string {
  if (nowSec === undefined) return layover(step.to.departure - step.start, true).sentence;
  return waiting ? pauseLeft(step.to.departure - nowSec) : layover(step.to.departure - nowSec).sentence;
}

/**
 * Ève's line on the screen of a stopped bus: only what the screen does not already show. The line,
 * the direction, the departure stop and its time stand in large type above; the voice still says them.
 * Warnings (U-turns, sheet notes) always stay. Null: the spoken sentence is short enough as it is.
 */
export function restLine(
  step: DriveStep<DriveLeg>,
  next: DriveStep<DriveLeg> | undefined,
  { before, waiting, nowSec }: { readonly before: boolean; readonly waiting: boolean; readonly nowSec: number | undefined },
): string | null {
  if (step.kind === "course") {
    const { course, front, note, turnarounds } = step.leg;
    return `Course ${course}.${front ? ` ${front}.` : ""}${turnaroundBriefing(turnarounds)}${note ? ` ${note}` : ""}`;
  }
  if (step.kind === "depot") {
    if (step.phase === "coupure") return null;
    const to = next?.kind === "transfer" ? `, puis descends à vide jusqu'à ${displayStopName(next.to.stop.name)}` : "";
    // Before the service, the big time is when it starts, not when the bus leaves the depot.
    return `Va chercher ton bus${to}.${before ? ` Départ du dépôt à ${formatClock(step.end)}.` : ""}`;
  }
  if (step.kind === "transfer" && step.role === "out") return "Sortie du dépôt, à vide.";
  if (step.kind === "transfer" && step.role === "between") {
    const quai = quaiChange(step);
    if (quai) return `Dépose au quai ${quai.from}, puis va au quai ${quai.to}. ${pauseSentence(step, nowSec, waiting)}`;
    return step.empty ? "Haut le pied, sans voyageurs." : `Coupure. ${pauseSentence(step, nowSec, waiting)}`;
  }
  return null;
}
