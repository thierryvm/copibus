/**
 * Destination films ("girouettes") of the depot, from the depot's printed
 * "Liste des films". The Observ column of a service sheet gives the film
 * number to set on the bus front for each course; "002" on a sheet is film 2.
 */

export interface Film {
  /** Public line number the film belongs to, null for a film shared by every line. */
  readonly line: string | null;
  /** Text shown on the bus front. */
  readonly label: string;
}

export const FILMS: Readonly<Record<string, Film>> = Object.freeze({
  "301": { line: "63", label: "Liège Guillemins" },
  "302": { line: "63", label: "Esneux Gare" },
  "303": { line: "63", label: "Esneux Pont" },
  "304": { line: "63", label: "Comblain-au-Pont" },
  "305": { line: "63", label: "Liège Guillemins via Esneux Gare" },
  "306": { line: "63", label: "Comblain-au-Pont via Esneux Gare" },
  "307": { line: "63", label: "Angleur Gare" },
  "401": { line: "64", label: "Liège Guillemins" },
  "402": { line: "64", label: "Banneux Église" },
  "403": { line: "64", label: "Aywaille Gare" },
  "404": { line: "64", label: "Chênée Pont" },
  "405": { line: "64", label: "Beaufays Route de Ninane" },
  "406": { line: "64", label: "Banneux Église via Pont de Sougné" },
  "407": { line: "64", label: "Aywaille Gare via Banneux" },
  "408": { line: "64", label: "Liège Guillemins via Banneux" },
  "409": { line: "64", label: "Liège Guillemins via Pont de Sougné" },
  "501": { line: "65", label: "Liège Guillemins" },
  "502": { line: "65", label: "Liège Guillemins via Ninane" },
  "503": { line: "65", label: "Liège Guillemins via Lincé" },
  "504": { line: "65", label: "Liège Guillemins via Lincé-Ninane" },
  "505": { line: "65", label: "Aywaille Gare" },
  "506": { line: "65", label: "Aywaille Gare via Lincé" },
  "507": { line: "65", label: "Aywaille Gare via Ninane" },
  "508": { line: "65", label: "Chênée Pont" },
  "509": { line: "65", label: "Dolembreux Carrefour" },
  "510": { line: "65", label: "Ninane" },
  "511": { line: "65", label: "Remouchamps Gare" },
  "512": { line: "65", label: "Remouchamps Gare via Ninane" },
  "513": { line: "65", label: "Remouchamps Gare via Lincé" },
  "514": { line: "65", label: "Remouchamps Gare via Ninane-Lincé" },
  "515": { line: "65", label: "Remouchamps Gare via Lincé-Reffe" },
  "516": { line: "65", label: "Remouchamps Hautregard" },
  "517": { line: "65", label: "Remouchamps Hautregard via Lincé" },
  "518": { line: "65", label: "Remouchamps Hautregard via Ninane" },
  "519": { line: "65", label: "Sprimont Fond Leval via Hornay" },
  "520": { line: "65", label: "Sprimont Fond Leval via Lincé" },
  "521": { line: "65", label: "Beaufays Route de Ninane" },
  "522": { line: "65", label: "Florzé Garage" },
  "523": { line: "65", label: "Florzé Garage via Ninane" },
  "524": { line: "65", label: "Florzé Garage via Ninane-Lincé" },
  "525": { line: "65", label: "Florzé Garage via Lincé" },
  "950": { line: "95", label: "Neuville Domaine" },
  "951": { line: "95", label: "Rotheux Centrale électrique" },
  "210": { line: "142", label: "Esneux" },
  "211": { line: "142", label: "Comblain-au-Pont" },
  "212": { line: "142", label: "Esneux via Oneux" },
  "213": { line: "142", label: "Oneux" },
  "214": { line: "142", label: "Aywaille Gare" },
  "215": { line: "142", label: "Pont de Sougné" },
  "228": { line: "142", label: "St-Roch Ferrières via Aywaille" },
  "229": { line: "142", label: "Comblain-au-Pont" },
  "601": { line: "165", label: "St-Roch Ferrières" },
  "602": { line: "165", label: "St-Roch Ferrières via Xhoris" },
  "603": { line: "165", label: "Hamoir Église" },
  "604": { line: "165", label: "Hamoir Route de Xhignesse" },
  "605": { line: "165", label: "Aywaille Gare" },
  "606": { line: "165", label: "Aywaille Gare via Xhoris" },
  "607": { line: "165", label: "Comblain via Aywaille Gare" },
  "620": { line: "265", label: "Verleumont" },
  "621": { line: "265", label: "Verleumont via Chevron" },
  "622": { line: "265", label: "Chevron" },
  "623": { line: "265", label: "Houssonloge" },
  "624": { line: "265", label: "Houssonloge via Parc artisanal" },
  "625": { line: "265", label: "Aywaille Gare" },
  "626": { line: "265", label: "Remouchamps Grottes" },
  "342": { line: "342", label: "Comblain-Halleux via Géromont-Oneux" },
  "230": { line: "362", label: "Aywaille Gare via Deigné" },
  "231": { line: "362", label: "Aywaille Gare via Sendrogne" },
  "238": { line: "362", label: "Cornemont via Banneux Église" },
  "239": { line: "362", label: "Spa Pompéa via Banneux Bas" },
  "241": { line: "362", label: "Theux St-Roch" },
  "242": { line: "362", label: "Theux St-Roch Banneux Bas" },
  "244": { line: "362", label: "Theux St-Roch via Sendrogne" },
  "245": { line: "362", label: "Aywaille Gare via Banneux Bas" },
  "830": { line: "378", label: "Esneux" },
  "831": { line: "378", label: "Neuville-en-Condroz" },
  "832": { line: "378", label: "Circuit d'Esneux" },
  "930": { line: "389", label: "Nessonvaux-Trooz-Beaufays" },
  "931": { line: "389", label: "Beaufays-Trooz-Nessonvaux" },
  "250": { line: "442", label: "Comblain-au-Pont" },
  "251": { line: "442", label: "Poulseur Écoles" },
  "640": { line: "465", label: "La Reid Institut provincial via Ferrières" },
  "641": { line: "465", label: "La Reid Institut provincial" },
  "642": { line: "465", label: "Bomal Athénée" },
  "643": { line: "465", label: "La Reid ISA" },
  "644": { line: "465", label: "St-Roch Ferrières via Ferrières" },
  "645": { line: "465", label: "Aywaille Gare" },
  "646": { line: "465", label: "La Reid Institut provincial" },
  "647": { line: "465", label: "La Reid Maison communale" },
  "648": { line: "465", label: "Filot Cabine via Ferrières" },
  "770": { line: "727", label: "Verviers Palais" },
  "771": { line: "727", label: "Aywaille Gare" },
  "772": { line: "727", label: "Florzé Garage" },
  "773": { line: "727", label: "Houssonloge" },
  "774": { line: "727", label: "Louveigné Plein Vent" },
  "775": { line: "727", label: "Louveigné Tilleul" },
  "776": { line: "727", label: "Verviers Palais - Marché" },
  "90": { line: "E20", label: "Liège Guillemins Express" },
  "91": { line: "E20", label: "Tinlot Carrefour - Express" },
  "92": { line: "E20", label: "Marloie Gare" },
  "93": { line: "E20", label: "Terminus Monument Gramme" },
  "1": { line: null, label: "Service spécial" },
  "2": { line: null, label: "Pas en service" },
  "3": { line: null, label: "École" },
  "4": { line: null, label: "TEC Liège-Verviers" },
  "5": { line: null, label: "Piscine" },
  "27": { line: null, label: "Navettes" },
  "29": { line: null, label: "Rentrée au dépôt" },
  "30": { line: null, label: "Sortie du dépôt" },
  "33": { line: null, label: "Atelier" },
  "89": { line: null, label: "Pause repas" },
  "95": { line: null, label: "Autobus Liégeois" },
  "99": { line: null, label: "Pas en service - Réserve" },
  "100": { line: null, label: "Complet" },
  "160": { line: null, label: "Les Combes - F1" },
  "161": { line: null, label: "Probemal - Expo - Movie Mills" },
  "162": { line: null, label: "Shuttle F1" },
});

/** The film for a sheet code ("002" and "2" are the same film), or null when the list has none. */
export function findFilm(code: string): Film | null {
  const key = code.trim().replace(/^0+(?=\d)/, "");
  return Object.hasOwn(FILMS, key) ? (FILMS[key] ?? null) : null;
}

/** What Ève says and the course card shows: "Girouette 408, Liège Guillemins via Banneux". */
export function filmPhrase(code: string): string {
  const film = findFilm(code);
  const number = code.trim().replace(/^0+(?=\d)/, "");
  return film ? `Girouette ${number}, ${film.label}` : `Girouette ${number}`;
}

/**
 * The bus-front line of a course for the card and for Ève: the film from the
 * sheet, then the route mention when the film text does not already carry it.
 * Null when the sheet gives neither.
 */
export function courseFront(entry: { readonly film?: string; readonly via?: string }): string | null {
  const via = entry.via?.trim();
  if (entry.film === undefined) return via ? `Via ${via}` : null;
  const phrase = filmPhrase(entry.film);
  if (!via || saysVia(phrase, via)) return phrase;
  return `${phrase}, via ${via}`;
}

/** True when `text` already names this exact route mention ("via Lincé", not "via Lincé-Reffe" for "Lincé"). */
function saysVia(text: string, via: string): boolean {
  const escaped = via.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\bvia ${escaped}(?![\\p{L}-])`, "u").test(text.toLowerCase());
}
