import type { Tone } from "./voiceStyle.ts";

/** Ève's six expressions, as drawn on the validated sheet (apps/app/public/mascotte). */
export type EveMood = "repos" | "ecoute" | "parle" | "reflechit" | "encourage" | "alerte";

/** From this many minutes late, Ève looks worried (a calm alert face, no flashing). */
export const WORRIED_LATE_MIN = 5;

/** What the drive screen knows that changes how Ève looks. */
export interface DriveMoodInput {
  /** The voice is talking now, and in which tone; null when silent. */
  speaking: Tone | null;
  /** The bus left the line's route. */
  offRoute: boolean;
  /** Minutes behind the timetable (0 when on time or ahead). */
  lateMinutes: number;
  /** A connection is at the next stop or the one after. */
  connectionNear: boolean;
  /** The day is being prepared for offline use. */
  preparing: boolean;
  /** The current step of the day. */
  step: "course" | "transfer" | "depot" | "end" | "before";
}

/**
 * Ève's face on the drive screen, from the most urgent to the calmest:
 * off route, then the voice (an alert in its alert face, a joke or a pleasant
 * word in her happy face, anything else talking),
 * then the day itself (worried when late, attentive near a connection, at rest
 * during a pause or before the day starts, glad when it ends).
 */
export function driveMood(s: DriveMoodInput): EveMood {
  if (s.offRoute || s.speaking === "alerte") return "alerte";
  if (s.speaking === "detente") return "encourage";
  if (s.speaking !== null) return "parle";
  if (s.preparing) return "reflechit";
  if (s.step === "end") return "encourage";
  if (s.step === "course") {
    if (s.lateMinutes >= WORRIED_LATE_MIN) return "alerte";
    if (s.connectionNear) return "ecoute";
  }
  return "repos";
}

/**
 * Ève's face elsewhere in the app (header button): she talks when the voice
 * talks, in her alert face for an alert, happy for a joke, and rests otherwise.
 */
export function idleMood(speaking: Tone | null): EveMood {
  if (speaking === "alerte") return "alerte";
  if (speaking === "detente") return "encourage";
  return speaking !== null ? "parle" : "repos";
}
