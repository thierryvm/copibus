// src/rateLimit.ts
function createRateLimiter({ limit, windowMs, maxClients }) {
  const windows = /* @__PURE__ */ new Map();
  return (client, nowMs) => {
    const current = windows.get(client);
    if (!current || nowMs - current.start >= windowMs) {
      windows.delete(client);
      if (windows.size >= maxClients) {
        for (const [key, w] of windows) {
          if (nowMs - w.start < windowMs) break;
          windows.delete(key);
        }
      }
      if (windows.size >= maxClients) {
        const oldest = windows.values().next();
        const ends = oldest.done ? nowMs + windowMs : oldest.value.start + windowMs;
        return Math.max(1, Math.ceil((ends - nowMs) / 1e3));
      }
      windows.set(client, { start: nowMs, count: 1 });
      return 0;
    }
    current.count += 1;
    if (current.count <= limit) return 0;
    return Math.max(1, Math.ceil((current.start + windowMs - nowMs) / 1e3));
  };
}

// ../core/src/course.ts
var DEPOT_ROUTES = Object.freeze({
  "64": "gr:tec:L0064-24183",
  "65": "gr:tec:L0065-24185",
  "362": "gr:tec:L0362-24188",
  "465": "gr:tec:L0465-24189",
  "265": "gr:tec:L0265-20222",
  "389": "gr:tec:L0389-24121"
});
function routeLineCode(routeId) {
  return routeId.replace(/-[0-9]+$/, "");
}

// ../core/src/duty.ts
var DAY_CODES = ["N3", "ME", "VA", "SA", "DI", "FE"];
var KNOWN_CODES = new Set(DAY_CODES);

// ../core/src/films.ts
var FILMS = Object.freeze({
  "301": { line: "63", label: "Li\xE8ge Guillemins" },
  "302": { line: "63", label: "Esneux Gare" },
  "303": { line: "63", label: "Esneux Pont" },
  "304": { line: "63", label: "Comblain-au-Pont" },
  "305": { line: "63", label: "Li\xE8ge Guillemins via Esneux Gare" },
  "306": { line: "63", label: "Comblain-au-Pont via Esneux Gare" },
  "307": { line: "63", label: "Angleur Gare" },
  "401": { line: "64", label: "Li\xE8ge Guillemins" },
  "402": { line: "64", label: "Banneux \xC9glise" },
  "403": { line: "64", label: "Aywaille Gare" },
  "404": { line: "64", label: "Ch\xEAn\xE9e Pont" },
  "405": { line: "64", label: "Beaufays Route de Ninane" },
  "406": { line: "64", label: "Banneux \xC9glise via Pont de Sougn\xE9" },
  "407": { line: "64", label: "Aywaille Gare via Banneux" },
  "408": { line: "64", label: "Li\xE8ge Guillemins via Banneux" },
  "409": { line: "64", label: "Li\xE8ge Guillemins via Pont de Sougn\xE9" },
  "501": { line: "65", label: "Li\xE8ge Guillemins" },
  "502": { line: "65", label: "Li\xE8ge Guillemins via Ninane" },
  "503": { line: "65", label: "Li\xE8ge Guillemins via Linc\xE9" },
  "504": { line: "65", label: "Li\xE8ge Guillemins via Linc\xE9-Ninane" },
  "505": { line: "65", label: "Aywaille Gare" },
  "506": { line: "65", label: "Aywaille Gare via Linc\xE9" },
  "507": { line: "65", label: "Aywaille Gare via Ninane" },
  "508": { line: "65", label: "Ch\xEAn\xE9e Pont" },
  "509": { line: "65", label: "Dolembreux Carrefour" },
  "510": { line: "65", label: "Ninane" },
  "511": { line: "65", label: "Remouchamps Gare" },
  "512": { line: "65", label: "Remouchamps Gare via Ninane" },
  "513": { line: "65", label: "Remouchamps Gare via Linc\xE9" },
  "514": { line: "65", label: "Remouchamps Gare via Ninane-Linc\xE9" },
  "515": { line: "65", label: "Remouchamps Gare via Linc\xE9-Reffe" },
  "516": { line: "65", label: "Remouchamps Hautregard" },
  "517": { line: "65", label: "Remouchamps Hautregard via Linc\xE9" },
  "518": { line: "65", label: "Remouchamps Hautregard via Ninane" },
  "519": { line: "65", label: "Sprimont Fond Leval via Hornay" },
  "520": { line: "65", label: "Sprimont Fond Leval via Linc\xE9" },
  "521": { line: "65", label: "Beaufays Route de Ninane" },
  "522": { line: "65", label: "Florz\xE9 Garage" },
  "523": { line: "65", label: "Florz\xE9 Garage via Ninane" },
  "524": { line: "65", label: "Florz\xE9 Garage via Ninane-Linc\xE9" },
  "525": { line: "65", label: "Florz\xE9 Garage via Linc\xE9" },
  "950": { line: "95", label: "Neuville Domaine" },
  "951": { line: "95", label: "Rotheux Centrale \xE9lectrique" },
  "210": { line: "142", label: "Esneux" },
  "211": { line: "142", label: "Comblain-au-Pont" },
  "212": { line: "142", label: "Esneux via Oneux" },
  "213": { line: "142", label: "Oneux" },
  "214": { line: "142", label: "Aywaille Gare" },
  "215": { line: "142", label: "Pont de Sougn\xE9" },
  "228": { line: "142", label: "St-Roch Ferri\xE8res via Aywaille" },
  "229": { line: "142", label: "Comblain-au-Pont" },
  "601": { line: "165", label: "St-Roch Ferri\xE8res" },
  "602": { line: "165", label: "St-Roch Ferri\xE8res via Xhoris" },
  "603": { line: "165", label: "Hamoir \xC9glise" },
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
  "342": { line: "342", label: "Comblain-Halleux via G\xE9romont-Oneux" },
  "230": { line: "362", label: "Aywaille Gare via Deign\xE9" },
  "231": { line: "362", label: "Aywaille Gare via Sendrogne" },
  "238": { line: "362", label: "Cornemont via Banneux \xC9glise" },
  "239": { line: "362", label: "Spa Pomp\xE9a via Banneux Bas" },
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
  "251": { line: "442", label: "Poulseur \xC9coles" },
  "640": { line: "465", label: "La Reid Institut provincial via Ferri\xE8res" },
  "641": { line: "465", label: "La Reid Institut provincial" },
  "642": { line: "465", label: "Bomal Ath\xE9n\xE9e" },
  "643": { line: "465", label: "La Reid ISA" },
  "644": { line: "465", label: "St-Roch Ferri\xE8res via Ferri\xE8res" },
  "645": { line: "465", label: "Aywaille Gare" },
  "646": { line: "465", label: "La Reid Institut provincial" },
  "647": { line: "465", label: "La Reid Maison communale" },
  "648": { line: "465", label: "Filot Cabine via Ferri\xE8res" },
  "770": { line: "727", label: "Verviers Palais" },
  "771": { line: "727", label: "Aywaille Gare" },
  "772": { line: "727", label: "Florz\xE9 Garage" },
  "773": { line: "727", label: "Houssonloge" },
  "774": { line: "727", label: "Louveign\xE9 Plein Vent" },
  "775": { line: "727", label: "Louveign\xE9 Tilleul" },
  "776": { line: "727", label: "Verviers Palais - March\xE9" },
  "90": { line: "E20", label: "Li\xE8ge Guillemins Express" },
  "91": { line: "E20", label: "Tinlot Carrefour - Express" },
  "92": { line: "E20", label: "Marloie Gare" },
  "93": { line: "E20", label: "Terminus Monument Gramme" },
  "1": { line: null, label: "Service sp\xE9cial" },
  "2": { line: null, label: "Pas en service" },
  "3": { line: null, label: "\xC9cole" },
  "4": { line: null, label: "TEC Li\xE8ge-Verviers" },
  "5": { line: null, label: "Piscine" },
  "27": { line: null, label: "Navettes" },
  "29": { line: null, label: "Rentr\xE9e au d\xE9p\xF4t" },
  "30": { line: null, label: "Sortie du d\xE9p\xF4t" },
  "33": { line: null, label: "Atelier" },
  "89": { line: null, label: "Pause repas" },
  "95": { line: null, label: "Autobus Li\xE9geois" },
  "99": { line: null, label: "Pas en service - R\xE9serve" },
  "100": { line: null, label: "Complet" },
  "160": { line: null, label: "Les Combes - F1" },
  "161": { line: null, label: "Probemal - Expo - Movie Mills" },
  "162": { line: null, label: "Shuttle F1" }
});

// ../core/src/dutyFile.ts
var CODES = new Set(DAY_CODES);

// ../core/src/voiceLexicon.ts
var LEXICON_TOWNS = {
  "ANGLEUR": "Angleur",
  "AWAN": "Aouan",
  "AYWAILLE": "\xC8waille",
  "BANNEUX": "Baneu",
  "BARVAUX": "Barv\xF4",
  "BEAUFAYS": "Beaufailli",
  "BLINDEF": "Blind\xE8f",
  "BOMAL": "Bomal",
  "BRA-SUR-LIENNE": "Bra-sur-Lienne",
  "CHENEE": "Ch\xEAn\xE9e",
  "CHEVRON": "Chevron",
  "CORNEMONT": "Cornemont",
  "DOLEMBREUX": "Dol\xE8mbreu",
  "EMBOURG": "Anbour",
  "ERNONHEID": "Ernon\xE8de",
  "FEROT": "F\xE8ro",
  "FERRIERES": "Ferri\xE8res",
  "FILOT": "Filo",
  "FLORZE": "Florz\xE9",
  "FORET": "For\xEAt",
  "FRAIPONT": "Fr\xE8pon",
  "GOMZE-ANDOUMONT": "Gomz\xE9-Andoumon",
  "HARZE": "Harz\xE9",
  "HORNAY": "Horn\xE8",
  "HOUSSONLOGE": "Houssonloge",
  "LA REID": "La R\xE8d",
  "LIEGE": "Li\xE8ge",
  "LIERNEUX": "Li\xE8rneu",
  "LINCE": "Linc\xE9",
  "LOUVEIGNE": "Louveign\xE9",
  "MY": "Mi",
  "NESSONVAUX": "Nessonv\xF4",
  "NINANE": "Ninane",
  "PRAYON": "Pr\xE8yon",
  "REMOUCHAMPS": "Remouchamp",
  "ROUGE-MINIERE": "Rouge-Mini\xE8re",
  "SAINT ROCH": "Saint-Rok",
  "SENDROGNE": "Sandrogne",
  "SPA": "Spa",
  "SPIXHE": "Spihe",
  "SPRIMONT": "Sprimon",
  "THEUX": "Teu",
  "TROOZ": "Tr\xF4",
  "TROU DE BRA": "Trou de Bra",
  "VAUX-SOUS-OLNE": "V\xF4-sous-Olne",
  "VERLEUMONT": "Verleumon",
  "VIEUXVILLE": "Vieux-ville",
  "WERBOMONT": "V\xE8rbomon",
  "XHORIS": "Horis"
};
var LEXICON_WORDS = {
  "Dieupart": "Dieupar",
  "Niaster": "Niast\xE8r",
  "Chera": "Ch\xE8ra",
  "Mater De\xEF": "Mat\xE8r D\xE9i",
  "Hautregard": "Hautregard",
  "Pepinster": "P\xE9pinnst\xE8re",
  "Petithan": "Petitan",
  "Oblustaine": "Oblustaine",
  "Chanteclerc": "Chantecl\xE8r",
  "Trixhes": "Trihe",
  "Havegn\xE9e": "Hav\xE8gn\xE9e",
  "Vesdre": "V\xE8sdre",
  "Stinval": "Stinval",
  "Vou\xE9": "Vou\xE9",
  "Priestet": "Pri\xE8st\xE8",
  "Wayai": "Oua\xEFa\xEF",
  "Lorc\xE9": "Lorc\xE9",
  "Wachiboux": "Ouachibou",
  "Guillemins": "Guillemins",
  "Lansival": "Lansival",
  "Adzeux": "Adzeu",
  "Deign\xE9": "D\xE8gn\xE9",
  "Doyard": "Dauyard",
  "Ogn\xE9": "Ogn\xE9",
  "Ogn\xE9e": "Ogn\xE9",
  "Xhign\xE9": "Hign\xE9",
  "Jevoumont": "J\xE8voumont",
  "Chivroux": "Chivrou",
  "P\xE9ry": "P\xE8ri",
  "Sainry": "Sainri",
  "Mosbeux": "Mosbeu",
  "Targnon": "Targnon",
  "Burnontige": "Burnontige",
  "Lespagnard": "L\xE8spagnard",
  "Fanson": "Fanson",
  "Bati": "Bati",
  "S\xE9cheval": "S\xE8cheval",
  "Sougn\xE9": "Sougn\xE9",
  "Henumont": "\xC8numon",
  "Chifgotte": "Chifgotte",
  "Riveux": "Riveu",
  "Pompea": "Pomp\xE9a",
  "Thiriart": "Tiriar",
  "Ambl\xE8ve": "Ambl\xE8ve",
  "Werbomont": "V\xE8rbomon",
  "Dieusaume": "Dieuss\xF4me",
  "Aguesses": "Agu\xE8sses",
  "Insegotte": "Insegotte",
  "Brouck": "Brouk",
  "Schinler": "Chinl\xE8r"
};

// ../core/src/pronunciation.ts
var TOWNS = {
  LIEGE: "Li\xE8ge",
  CHENEE: "Ch\xEAn\xE9e",
  LOUVEIGNE: "Louveign\xE9",
  FERRIERES: "Ferri\xE8res",
  LINCE: "Linc\xE9",
  FLORZE: "Florz\xE9",
  HARZE: "Harz\xE9",
  FEROT: "F\xE9rot",
  DEIGNE: "Deign\xE9",
  "ROUGE-MINIERE": "Rouge-Mini\xE8re",
  "GOMZE-ANDOUMONT": "Gomz\xE9-Andoumont",
  MY: "Mi",
  SPA: "Spa",
  EVE: "\xC8ve"
};
var ACRONYMS = {
  SNCB: "S N C B",
  TEC: "Tec",
  GPS: "G P S",
  PFE: "P F E",
  HLP: "haut-le-pied",
  RH: "repos",
  OK: "OK",
  AB: "A B",
  II: "Deux"
};
function townCase(word) {
  const known = TOWNS[word] ?? ACRONYMS[word];
  if (known) return known;
  return word.toLowerCase().replace(new RegExp("(^|[-\\s'])(\\p{L})", "gu"), (_m, sep, ch) => sep + ch.toUpperCase());
}
function lexiconTownWords() {
  const out = {};
  for (const [caps, said] of Object.entries(LEXICON_TOWNS)) out[TOWNS[caps] ?? caps.split(" ").map(townCase).join(" ")] = said;
  return out;
}
var PRONUNCIATIONS = {
  De\u00EF: "D\xE9i",
  Esneux: "\xC9neu",
  Tilff: "Tilf",
  Roch: "Rok",
  Eglise: "\xC9glise",
  Ecole: "\xC9cole",
  Etoile: "\xC9toile",
  Athenee: "Ath\xE9n\xE9e",
  Cimetiere: "Cimeti\xE8re",
  Pecherie: "P\xEAcherie",
  ...lexiconTownWords(),
  ...LEXICON_WORDS
};
var ABBREVIATIONS = [
  [/\bS\.N\.C\.B\.?/gu, "SNCB"],
  [new RegExp("\\bSt-(?=\\p{Lu})", "gu"), "Saint-"],
  [new RegExp("\\bSte-(?=\\p{Lu})", "gu"), "Sainte-"],
  [new RegExp("\\bSt\\.?\\s(?=\\p{Lu})", "gu"), "Saint "],
  [new RegExp("\\bSte\\.?\\s(?=\\p{Lu})", "gu"), "Sainte "],
  [/\bPl\.\s/gu, "Place "],
  [/\bAv\.\s/gu, "Avenue "],
  [/\bBd\.?\s/gu, "Boulevard "],
  [/\bRte\.?\s/gu, "Route "],
  [/\bCh\.\s/gu, "Chauss\xE9e "],
  [/\b4 Bras\b/gu, "Quatre-Bras"]
];
var CAPS_RUN = new RegExp("(?<![\\p{L}\\d])(\\p{Lu}[\\p{Lu}'-]*(?:\\s\\p{Lu}[\\p{Lu}'-]*)*)(?![\\p{L}\\d])(\\s+(?=\\p{L}))?", "gu");
var HEAD_TOWN = new RegExp("^(\\p{Lu}[\\p{Lu}'-]+(?:\\s\\p{Lu}[\\p{Lu}'-]*)*)(?![\\p{Ll}])(?:\\s+(.*))?$", "u");

// ../core/src/drive.ts
var HOLD_MAX_S = 30 * 60;

// ../core/src/punctuality.ts
var COFFEE_MIN_S = 10 * 60;
var BREATHER_MIN_S = 5 * 60;
var DEPARTURE_NUDGES_S = [5 * 60, 2 * 60];

// ../core/src/guidance.ts
var TURNAROUND = 100;
var SIGNS = {
  9: { icon: "slight-right", label: "L\xE9g\xE8rement \xE0 droite" },
  10: { icon: "right", label: "\xC0 droite" },
  11: { icon: "right", label: "Franchement \xE0 droite" },
  13: { icon: "uturn", label: "Demi-tour" },
  14: { icon: "left", label: "Franchement \xE0 gauche" },
  15: { icon: "left", label: "\xC0 gauche" },
  16: { icon: "slight-left", label: "L\xE9g\xE8rement \xE0 gauche" },
  18: { icon: "slight-right", label: "Bretelle \xE0 droite" },
  19: { icon: "slight-left", label: "Bretelle \xE0 gauche" },
  20: { icon: "slight-right", label: "Sortie \xE0 droite" },
  21: { icon: "slight-left", label: "Sortie \xE0 gauche" },
  23: { icon: "slight-right", label: "Garde la droite" },
  24: { icon: "slight-left", label: "Garde la gauche" },
  [TURNAROUND]: { icon: "uturn", label: "Demi-tour" }
};

// ../core/src/pauseForecast.ts
var FORECAST_S = 4 * 60;

// ../core/src/connections.ts
var BUS_MPS = 3e4 / 3600;

// ../core/src/connectionBus.ts
var CONNECTION_ROUTES = Object.freeze({
  ...DEPOT_ROUTES,
  "165": "gr:tec:L0165-23090",
  "727": "gr:tec:L0727-23616"
});
var SPLIT_TRIPS = Object.freeze({ "727-12": "727-121" });
var LAST_SEEN_S = 15 * 60;
function tripKey(id) {
  return id.replace(/[^A-Za-z0-9]/g, "_");
}

// ../core/src/eveAnswer.ts
var STILL_ASKED_S = 5 * 60;
var CONNECTION_SOON_S = 45 * 60;

// ../core/src/liveMap.ts
var LIVE_MAP_LINES = Object.keys(CONNECTION_ROUTES);
var CODES2 = new Set(Object.values(CONNECTION_ROUTES).map((r) => tripKey(routeLineCode(r))));

// ../core/src/alerts.ts
var EFFECTS = {
  1: "no-service",
  2: "reduced",
  4: "detour",
  6: "modified",
  9: "stop-moved"
};
var CAUSES = {
  3: "probl\xE8me technique",
  4: "gr\xE8ve",
  5: "\xE9v\xE9nement",
  6: "accident",
  8: "m\xE9t\xE9o",
  9: "entretien",
  10: "travaux",
  11: "intervention de police",
  12: "urgence m\xE9dicale"
};
function translated(v) {
  const list = v?.translation;
  if (!Array.isArray(list)) return "";
  const items = list.filter((t) => typeof t?.text === "string");
  const fr = items.find((t) => t.language === "fr") ?? items[0];
  return fr ? fr.text.replace(/\s+/g, " ").trim() : "";
}
function epochMs(v) {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  if (!Number.isFinite(n) || n <= 0 || n > 4e9) return void 0;
  return n * 1e3;
}
function fullRouteId(id) {
  return id.includes(":") ? id : `gr:tec:${id}`;
}
function parseGtfsRtAlerts(doc) {
  const d = doc;
  const ts = epochMs(d?.header?.timestamp);
  const entities = Array.isArray(d?.entity) ? d.entity : [];
  const alerts = [];
  for (const e of entities) {
    const id = e?.id;
    const a = e?.alert;
    if (typeof id !== "string" || !a || typeof a !== "object") continue;
    const routes = /* @__PURE__ */ new Set();
    const stops = /* @__PURE__ */ new Map();
    const trips = /* @__PURE__ */ new Map();
    for (const ie of Array.isArray(a.informedEntity) ? a.informedEntity : []) {
      if (!ie || typeof ie !== "object") continue;
      const x = ie;
      const route = typeof x.routeId === "string" && x.routeId ? x.routeId : null;
      if (x.trip && typeof x.trip.tripId === "string") {
        const date = typeof x.trip.startDate === "string" && /^\d{8}$/.test(x.trip.startDate) ? x.trip.startDate : null;
        trips.set(`${x.trip.tripId}|${date ?? ""}`, { trip: x.trip.tripId, date });
        const tr = route ?? (typeof x.trip.routeId === "string" ? fullRouteId(x.trip.routeId) : null);
        if (tr) routes.add(tr);
        continue;
      }
      if (typeof x.stopId === "string" && x.stopId) stops.set(`${x.stopId}|${route ?? ""}`, { stop: x.stopId, route });
      else if (route) routes.add(route);
    }
    for (const s of stops.values()) if (s.route) routes.delete(s.route);
    if (routes.size === 0 && stops.size === 0 && trips.size === 0) continue;
    const periods = [];
    for (const p of Array.isArray(a.activePeriod) ? a.activePeriod : []) {
      const start = epochMs(p?.start);
      const end = epochMs(p?.end);
      periods.push({ ...start !== void 0 ? { start } : {}, ...end !== void 0 ? { end } : {} });
    }
    const effectNo = typeof a.effect === "number" ? a.effect : -1;
    const causeNo = typeof a.cause === "number" ? a.cause : -1;
    alerts.push({
      id,
      effect: EFFECTS[effectNo] ?? "other",
      cause: CAUSES[causeNo] ?? null,
      header: translated(a.headerText),
      description: translated(a.descriptionText),
      url: translated(a.url) || null,
      periods,
      routes: [...routes],
      stops: [...stops.values()],
      trips: [...trips.values()]
    });
  }
  return { at: ts !== void 0 ? new Date(ts).toISOString() : "", alerts };
}
function alertRoutes(a) {
  const out = new Set(a.routes);
  for (const s of a.stops) if (s.route) out.add(s.route);
  return out;
}
function alertsForRoutes(feed, routeIds) {
  const wanted = new Set(routeIds);
  return { at: feed.at, alerts: feed.alerts.filter((a) => [...alertRoutes(a)].some((r) => wanted.has(r))) };
}
function parseRoutesQuery(q) {
  if (!q) return null;
  const ids = [...new Set(q.split(",").map((s) => s.trim()))];
  if (ids.length === 0 || ids.length > 12 || !ids.every((r) => /^gr:tec:[A-Z][0-9A-Z]{4}-[0-9]{3,6}$/.test(r))) return null;
  return ids;
}
var OLD_LINE_NOTICE_MS = 90 * 24 * 36e5;

// ../core/src/turnaround.ts
var TURNAROUND_SPOTS = Object.freeze({
  "PRAYON Fours \xE0 Chaux": "fais demi-tour au niveau de la carri\xE8re",
  "PRAYON La Brouck \xE9glise": "fais demi-tour au carrefour de la rue de la Vesdre",
  "FRAIPONT Ecole d'Havegn\xE9e": "fais le tour du rond-point devant l'\xE9cole d'Havegn\xE9e"
});

// ../core/src/eveTalk.ts
var QUIET_BEFORE_CHAT_S = { discrete: null, normale: 15 * 60, bavarde: 7 * 60 };

// ../core/src/busProfile.ts
var BUS_DIMENSIONS = {
  /** Metres, with roof equipment. */
  height: 3.4,
  /** Metres, without mirrors (the legal maximum in Belgium is 2.55 m). */
  width: 2.55,
  /** Metres. */
  length: 12.2,
  /** Tonnes, laden. */
  weight: 19.5
};
var BUS_COSTING_OPTIONS = { bus: { ...BUS_DIMENSIONS } };

// src/alerts.ts
var BMC_ALERT_URL = "https://api-management-opendata-production.azure-api.net/api/gtfs/feed/tec/rt/alert";
var ALERTS_CACHE_MS = 5 * 6e4;
function json(status, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers }
  });
}
function createAlertsHandler(deps) {
  let cached = null;
  function feed() {
    const now = deps.nowMs();
    if (cached && now - cached.at < ALERTS_CACHE_MS) return cached.feed;
    const pending = (async () => {
      const headers = deps.key ? { "bmc-partner-key": deps.key } : {};
      const res = await deps.fetch(BMC_ALERT_URL, { headers, signal: AbortSignal.timeout(12e3) });
      if (!res.ok) throw new Error(`upstream ${res.status}`);
      return parseGtfsRtAlerts(await res.json());
    })();
    cached = { at: now, feed: pending };
    pending.catch(() => {
      if (cached?.feed === pending) cached = null;
    });
    return pending;
  }
  return async (request) => {
    if (request.method !== "GET") return json(405, { error: "method" }, { allow: "GET" });
    const url = new URL(request.url);
    const routes = parseRoutesQuery(url.searchParams.get("routes"));
    if (!routes) return json(400, { error: "routes" });
    const client = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
    const wait = deps.rateLimit(client, deps.nowMs());
    if (wait > 0) return json(429, { error: "rate" }, { "retry-after": String(wait) });
    try {
      const f = alertsForRoutes(await feed(), routes);
      return json(
        200,
        { ...f, source: "TEC via Belgian Mobility Company, CC BY 4.0" },
        { "cache-control": "public, max-age=60, s-maxage=180, stale-while-revalidate=300" }
      );
    } catch (e) {
      deps.log(`alerts: ${e instanceof Error ? e.message : "error"}`);
      return json(502, { error: "upstream" });
    }
  };
}

// src/vercelAlerts.ts
var rateLimit = createRateLimiter({ limit: 20, windowMs: 6e4, maxClients: 5e3 });
var handle = createAlertsHandler({
  key: process.env.BMC_API_KEY,
  fetch: (url, init) => fetch(url, init),
  nowMs: () => Date.now(),
  rateLimit,
  log: (line) => console.log(line)
});
var vercelAlerts_default = {
  fetch(request) {
    return handle(request);
  }
};
export {
  vercelAlerts_default as default
};
