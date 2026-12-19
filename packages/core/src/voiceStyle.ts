/**
 * How Ève sounds with the voices a phone gives a web page: which voice to pick,
 * how fast and how high she speaks for each kind of message, how a sentence is
 * punctuated so the engine breathes, and a light touch of humour.
 *
 * Nothing here changes what Ève says about the road: guidance sentences come
 * from the guidance code and are only re-punctuated.
 */

/** What the app knows about a voice (a subset of SpeechSynthesisVoice). */
export interface VoiceInfo {
  readonly name: string;
  readonly lang: string;
  readonly voiceURI?: string;
  readonly localService?: boolean;
}

/**
 * Apple's novelty voices (and their French twins): robotic on purpose,
 * never what a driver wants to hear for a whole day.
 */
const NOVELTY =
  /\b(?:Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Good News|Jester|Organ|Superstar|Trinoids|Whisper|Wobble|Zarvox|Eddy|Flo|Grandma|Grandpa|Grand-mère|Grand-père|Reed|Rocko|Sandy|Shelley)\b/iu;

/** Words engines use for their better, more human voices. */
const QUALITY = /(natural|naturelle|neural|premium|enhanced|améliorée|amelioree|siri)/iu;

/**
 * Ève is a woman. Browsers do not give a voice's gender, so it is read from
 * the names engines use for their French voices (Apple, Microsoft, Google,
 * Samsung). Unknown names (Android's "fr-fr-x-frc-local") stay "unknown".
 */
const FEMALE =
  /\b(?:Amélie|Amelie|Audrey|Aurélie|Aurelie|Aude|Marie|Virginie|Julie|Hortense|Denise|Charline|Eloise|Éloïse|Vivienne|Ariane|Sylvie|Brigitte|Céline|Celine|Chantal|Caroline|Juliette|Léa|Lea|Joséphine|Josephine|Coralie|Jacqueline|Yvette|Isabelle|Léonie|Leonie|Mathilde|Manon|Chloé|Chloe|Océane|Oceane|Margaux|Sophie|Lucie|Nathalie|Elsa|Claire|Agnès|Agnes|Clara|Laura|Anna|Jeanne|Camille|Pauline|Sandrine|Florence|Celeste|Céleste|Ségolène|Female|Femme)\b/iu;
const MALE =
  /\b(?:Thomas|Daniel|Nicolas|Gérard|Gerard|Henri|Jean|Paul|Claude|Alain|Antoine|Fabrice|Guillaume|Jérôme|Jerome|Maurice|Rémi|Remi|Yves|Louis|Mathieu|Frédéric|Frederic|Jacques|Lucien|Pierre|Fabien|Olivier|Arnaud|Benoît|Benoit|Remy|Alexandre|Hugo|Male|Homme)\b/iu;

export function voiceGender(v: VoiceInfo): "female" | "male" | "unknown" {
  if (FEMALE.test(v.name)) return "female";
  if (MALE.test(v.name)) return "male";
  // Chrome's "Google français" speaks with a woman's voice.
  if (/^Google\s+fran/iu.test(v.name)) return "female";
  return "unknown";
}

export function isNoveltyVoice(v: VoiceInfo): boolean {
  return NOVELTY.test(v.name);
}

/**
 * Higher is better. A woman's voice first (Ève is a woman), then a French voice from Belgium, then France, Switzerland,
 * Canada; a "natural", "premium" or "enhanced" voice beats a plain one; a compact
 * voice and a novelty voice come last. A voice that needs the network (Edge's
 * "Online (Natural)", some Google voices) gets a small penalty: Ève must keep
 * talking in a valley without signal, and the app falls back when it fails.
 */
export function voiceScore(v: VoiceInfo): number {
  const lang = v.lang.replace("_", "-").toLowerCase();
  if (!lang.startsWith("fr")) return -1000;
  let score = 0;
  if (lang === "fr-be") score += 30;
  else if (lang === "fr-fr") score += 22;
  else if (lang === "fr-ch") score += 18;
  else if (lang === "fr-ca") score += 10;
  else score += 5;
  const label = `${v.name} ${v.voiceURI ?? ""}`;
  if (QUALITY.test(label)) score += 50;
  if (/google/iu.test(v.name)) score += 25;
  if (/compact/iu.test(label)) score -= 15;
  if (v.localService === false) score -= 10;
  // A woman's voice always first, a man's last: Ève is a woman, whatever the
  // quality or the accent. A man's voice is kept only if the driver picks it.
  const gender = voiceGender(v);
  if (gender === "female") score += 100;
  else if (gender === "male") score -= 40;
  if (isNoveltyVoice(v)) score -= 200;
  return score;
}

/** The French voices of the device, best first. Novelty voices are left out. */
export function rankVoices<V extends VoiceInfo>(voices: readonly V[]): V[] {
  return voices
    .filter((v) => voiceScore(v) > -100)
    .map((v, i) => ({ v, i, s: voiceScore(v) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map(({ v }) => v);
}

/**
 * The voice Ève uses: the one the driver chose (by voiceURI, else by name) if the
 * device still has it, otherwise the best French voice.
 */
export function chooseVoice<V extends VoiceInfo>(voices: readonly V[], chosen?: string | null): V | undefined {
  if (chosen) {
    const mine = voices.find((v) => (v.voiceURI ?? v.name) === chosen) ?? voices.find((v) => v.name === chosen);
    if (mine && mine.lang.toLowerCase().startsWith("fr")) return mine;
  }
  return rankVoices(voices)[0];
}

/** A short, readable label for a voice in the settings list. */
export function voiceLabel(v: VoiceInfo): string {
  const lang = v.lang.replace("_", "-").toLowerCase();
  const where = lang === "fr-be" ? "Belgique" : lang === "fr-fr" ? "France" : lang === "fr-ca" ? "Canada" : lang === "fr-ch" ? "Suisse" : "français";
  const name = v.name.replace(/^Microsoft\s+/u, "").replace(/\s*-\s*French.*$/iu, "").replace(/\s*\(.*\)\s*$/u, "");
  const extras: string[] = [where];
  const gender = voiceGender(v);
  if (gender !== "unknown") extras.push(gender === "female" ? "femme" : "homme");
  if (QUALITY.test(`${v.name} ${v.voiceURI ?? ""}`)) extras.push("naturelle");
  if (v.localService === false) extras.push("en ligne");
  return `${name} (${extras.join(", ")})`;
}

/** The kind of message: an alert is short and firm, a chat is calmer. */
export type Tone = "info" | "alerte" | "detente";

/** Speaking speeds the driver can choose. 1 is the engine's normal speed. */
export const SPEEDS = { lent: 0.88, normal: 0.96, rapide: 1.06 } as const;
export type Speed = keyof typeof SPEEDS;

/**
 * Rate and pitch for one sentence. A whole day at one flat speed and pitch is
 * what sounds most robotic: an alert comes a bit quicker and lower, a pause or
 * a greeting a touch slower and brighter. The changes stay small: a large pitch
 * change makes a plain voice sound like a cartoon.
 */
export function prosody(tone: Tone, speed: Speed = "normal"): { rate: number; pitch: number } {
  const base = SPEEDS[speed] ?? SPEEDS.normal;
  const round = (n: number) => Math.round(n * 100) / 100;
  if (tone === "alerte") return { rate: round(base * 1.06), pitch: 0.95 };
  if (tone === "detente") return { rate: round(base * 0.97), pitch: 1.06 };
  return { rate: base, pitch: 1 };
}

/**
 * Re-punctuates a sentence so the engine pauses where a person would, and ends
 * it on a falling tone. Dashes, arrows and brackets are
 * read aloud or ignored by engines; commas are breathed.
 */
export function naturalPhrasing(text: string): string {
  let out = text.replace(/\s+/g, " ").trim();
  if (out === "") return out;
  out = out
    .replace(/\s*(?:→|->|⇒)\s*/gu, " vers ")
    .replace(/\s+[–—-]\s+/gu, ", ")
    .replace(/\s*\(\s*/gu, ", ")
    .replace(/\s*\)\s*(?=[\p{L}\d])/gu, ", ")
    .replace(/\s*\)\s*/gu, "")
    .replace(/\s*&\s*/gu, " et ")
    .replace(/\s*;\s*/gu, ". ")
    // Doubled punctuation from the joins above.
    .replace(/,\s*,/gu, ",")
    .replace(/,\s*([.!?…:])/gu, "$1")
    .replace(/\s+([,.])/gu, "$1")
    .replace(/^,\s*/u, "");
  // A sentence without a final mark is read on a flat, unfinished tone.
  if (!/[.!?…]$/u.test(out)) out += ".";
  // A lower-case start after a full stop (from ";") gets its capital back.
  return out.replace(/([.!?]\s+)(\p{Ll})/gu, (_m, p: string, c: string) => p + c.toUpperCase());
}

/**
 * Moments when Ève may add a light word. Never while manoeuvring, never on an
 * alert, a turn, a stop, a connection or the green card: those are not passed here.
 */
export type SmileMoment = "pret" | "depart" | "simulation" | "cafe" | "bonjour";

const SMILES: Readonly<Record<SmileMoment, readonly string[]>> = {
  pret: [
    "Il ne manque plus que le café, et ça, c'est ton rayon.",
    "Même sans réseau, je ne te lâche pas.",
    "Le bus n'a qu'à bien se tenir.",
  ],
  depart: ["Ceinture, rétros, bonne humeur.", "Je m'occupe du chemin, toi du volant.", "On va leur faire une belle journée."],
  simulation: ["Pas de voyageurs, pas de stress.", "Rien ne roule pour de vrai : profites-en pour repérer.", "Bus virtuel, chauffeur bien réel."],
  cafe: ["Les voyageurs attendront, le café non.", "Profite, les arrêts ne vont pas s'envoler.", "Même les bus soufflent un peu."],
  bonjour: ["Promis, je ne conduis pas.", "Je connais les arrêts, tu connais la route : bonne équipe."],
};

/** About one message in five gets a smile. */
export const SMILE_CHANCE = 0.2;

/**
 * Adds a short light line after the message, about one time in five, for the
 * calm moments listed above. `random` is injectable for tests; `chance`
 * follows how present the driver wants Ève (see SMILE_CHANCES).
 */
export function withSmile(moment: SmileMoment, text: string, random: () => number = Math.random, chance: number = SMILE_CHANCE): string {
  if (random() >= chance) return text;
  const lines = SMILES[moment];
  const line = lines[Math.min(lines.length - 1, Math.floor(random() * lines.length))];
  return line ? `${text.trim()} ${line}` : text;
}
