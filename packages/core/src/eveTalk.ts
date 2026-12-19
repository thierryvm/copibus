/**
 * Ève's small talk: short warm lines in the calm moments of a day, so she is
 * there without being in the way. Never while manoeuvring, near a stop, a
 * turn or a connection, off route, or while she is already talking: the
 * caller passes those facts and `chatMoment` says no.
 */

/** How present the driver wants Ève (Moi, « Ève et la voix »). */
export type Presence = "discrete" | "normale" | "bavarde";
export const PRESENCES: readonly Presence[] = ["discrete", "normale", "bavarde"];

/** Chance that a calm message gets a light word (see withSmile). */
export const SMILE_CHANCES: Readonly<Record<Presence, number>> = { discrete: 0, normale: 0.2, bavarde: 0.45 };

/** Silence before Ève chats while driving (seconds); null: she never does. */
export const QUIET_BEFORE_CHAT_S: Readonly<Record<Presence, number | null>> = { discrete: null, normale: 15 * 60, bavarde: 7 * 60 };

/** From this many minutes late, a chat line is a word of comfort. */
export const LATE_COMFORT_MIN = 3;
/** No chat this close to a departure: the driver gets ready. */
export const NO_CHAT_BEFORE_DEPARTURE_MIN = 5;

export type ChatMoment = "route" | "retard" | "pause";

export interface ChatInput {
  presence: Presence;
  /** Seconds since Ève last said anything. */
  quietSec: number;
  /** Seconds since her last chat line. */
  sinceChatSec: number;
  step: "course" | "transfer" | "depot" | "end" | "before";
  speaking: boolean;
  offRoute: boolean;
  /** A stop is coming up (its announcement is near). */
  approaching: boolean;
  connectionNear: boolean;
  /** A turn is coming up within a few hundred metres. */
  turnAhead: boolean;
  lateMinutes: number;
  /** Minutes before the next departure, during a pause; null otherwise. */
  minutesToDeparture: number | null;
}

/** Whether Ève may chat now, and in which spirit; null: keep quiet. */
export function chatMoment(s: ChatInput): ChatMoment | null {
  const quiet = QUIET_BEFORE_CHAT_S[s.presence];
  if (quiet === null || s.speaking || s.offRoute) return null;
  if (s.step === "course") {
    if (s.approaching || s.connectionNear || s.turnAhead) return null;
    if (s.quietSec < quiet || s.sinceChatSec < quiet) return null;
    return s.lateMinutes >= LATE_COMFORT_MIN ? "retard" : "route";
  }
  if (s.step === "transfer" || s.step === "depot") {
    // A pause: half the silence is enough, never just before leaving again.
    if (s.minutesToDeparture === null || s.minutesToDeparture < NO_CHAT_BEFORE_DEPARTURE_MIN) return null;
    if (s.quietSec < quiet / 2 || s.sinceChatSec < quiet) return null;
    return "pause";
  }
  return null;
}

const LINES: Readonly<Record<ChatMoment, readonly string[]>> = {
  route: [
    "Belle route, hein ? Moi je ne vois que des coordonnées, mais je suis sûre qu'elle est jolie.",
    "Petite pensée du jour : un bus, c'est une voiture qui a beaucoup d'amis.",
    "Si un voyageur te demande si tu connais la route, dis-lui que tu as une copilote.",
    "Tu sais ce qui est rond, qui tourne et qui ne s'arrête jamais ? Ma conversation. Bon, et les ronds-points.",
    "Je viens de calculer : tu conduis mieux que tous les GPS que je connais. Bon, je n'en connais qu'un : moi.",
    "Tout va bien de mon côté. Je surveille la route du coin de l'œil. Enfin, de la LED.",
    "Les Ardennes en bus, c'est comme les montagnes russes, mais avec un horaire.",
    "Tu veux une info inutile ? Un bus de douze mètres, c'est environ quatre girafes couchées. Ne me demande pas pourquoi je sais ça.",
    "J'ai essayé d'apprendre à conduire. Problème : je n'ai pas de pieds.",
    "Tranquille pour l'instant. Je te préviens dès qu'il y a quelque chose.",
    "On forme une bonne équipe : toi le volant, moi le blabla.",
    "Si tu croises un collègue, fais-lui un petit signe de ma part.",
  ],
  retard: [
    "Un peu de retard, ce n'est pas grave. La sécurité d'abord, les minutes suivront.",
    "Respire. Les voyageurs préfèrent arriver un peu tard qu'en vol plané.",
    "Le retard, ce n'est pas toi, c'est la route. Et la route, elle n'a pas d'horaire.",
    "On rattrapera ce qu'on peut, sans forcer. Tu fais du bon boulot.",
    "Même les trains ont du retard. Et eux, ils ont des rails.",
    "Pas de stress : je compte les minutes pour toi, toi tu gardes ton calme.",
  ],
  pause: [
    "Petite pause bien méritée. Je garde un œil sur l'heure, toi souffle un peu.",
    "Tu sais ce qu'un bus dit à un autre bus au terminus ? Rien, ils sont trop fatigués. Comme toi, peut-être.",
    "Profite du calme. Je te préviens quand il faudra repartir.",
    "Pause ! Les jambes, ça se dégourdit, même pour un chauffeur.",
    "Si tu as un fruit dans ton sac, c'est le moment. Moi, je me recharge à l'USB.",
    "Le terminus, c'est un peu le salon du chauffeur. Mets-toi à l'aise.",
  ],
};

/**
 * A chat line for the moment, avoiding the ones said recently when possible.
 * `random` is injectable for tests.
 */
export function chatLine(moment: ChatMoment, recent: ReadonlySet<string> = new Set(), random: () => number = Math.random): string {
  const all = LINES[moment];
  const fresh = all.filter((l) => !recent.has(l));
  const pool = fresh.length > 0 ? fresh : all;
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))] ?? all[0] ?? "";
}
