/**
 * Tells when the driver has finished his question, from the loudness alone:
 * a voice stands out of the bus's own noise, then stops. The noise level is
 * learnt as it goes (it follows a drop at once and a rise slowly).
 */
export const TICK_MS = 50;
const NO_SPEECH_MS = 6_000;
const LONGEST_MS = 12_000;
const PAUSE_MS = 1_200;
/** Shorter than this is a knock, not a word. */
const WORD_MS = 150;
const ABOVE_NOISE = 2.5;
const QUIETEST_VOICE = 0.01;
const NOISE_RISE = 1.01;

export type Listening = "listening" | "done" | "nothing";

export function speechEnd(): (level: number) => Listening {
  let noise = Infinity;
  let elapsed = 0;
  let loud = 0;
  let quiet = 0;
  let spoke = false;
  return (level) => {
    elapsed += TICK_MS;
    noise = Math.min(level, noise * NOISE_RISE);
    if (level > Math.max(noise * ABOVE_NOISE, QUIETEST_VOICE)) {
      loud += TICK_MS;
      quiet = 0;
      if (loud >= WORD_MS) spoke = true;
    } else {
      loud = 0;
      quiet += TICK_MS;
    }
    if (spoke && quiet >= PAUSE_MS) return "done";
    if (!spoke && elapsed >= NO_SPEECH_MS) return "nothing";
    // Never silent (a loud bus): what was recorded is worth a try.
    return elapsed >= LONGEST_MS ? "done" : "listening";
  };
}
