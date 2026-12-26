/**
 * Numbers as the microphone writes them, "trois cent soixante-deux", turned
 * into the digits the driver means, "362": a line or a service is looked up by
 * its number. "Septante" and "nonante" are said here as much as in Liège.
 */
const UNITS: Readonly<Record<string, number>> = {
  un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9,
  dix: 10, onze: 11, douze: 12, treize: 13, quatorze: 14, quinze: 15, seize: 16,
};
const TENS: Readonly<Record<string, number>> = { vingt: 20, vingts: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60, septante: 70, huitante: 80, octante: 80, nonante: 90 };

const isNumber = (w: string | undefined): boolean => w !== undefined && (Object.hasOwn(UNITS, w) || Object.hasOwn(TENS, w) || w === "cent" || w === "cents");

function valueOf(words: readonly string[]): number {
  let hundreds = 0;
  let rest = 0;
  for (const w of words) {
    if (w === "cent" || w === "cents") {
      hundreds = (rest || 1) * 100;
      rest = 0;
    } else if (w.startsWith("vingt") && rest === 4) rest = 80;
    else rest += UNITS[w] ?? TENS[w] ?? 0;
  }
  return hundreds + rest;
}

/** `plain`: lower case, no accents, single spaces. "un" and "une" alone stay words. */
export function digitsFor(plain: string): string {
  const words = plain.split(" ");
  const out: string[] = [];
  for (let i = 0; i < words.length; ) {
    let end = i;
    // "vingt et un", "soixante et onze": "et" counts only between a ten and a one.
    while (isNumber(words[end]) || (end > i && words[end] === "et" && Object.hasOwn(TENS, words[end - 1] ?? "") && /^(?:une?|onze)$/.test(words[end + 1] ?? ""))) end += 1;
    const said = words.slice(i, end);
    if (said.length === 0 || (said.length === 1 && /^une?$/.test(said[0] ?? ""))) {
      out.push(words[i] ?? "");
      i += 1;
    } else {
      out.push(String(valueOf(said)));
      i = end;
    }
  }
  return out.join(" ");
}
