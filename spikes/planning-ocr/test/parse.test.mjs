// Tests on a synthetic planning: same layout and OCR noise as the real
// screenshots, but invented service, places, vehicle and course numbers.
import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanPlace, mergeScreens, parseScreen } from "../parse.mjs";

// Screen 1: no status bar, service code, place on the next line, "00/10"
// read for "00:10", the place wraps on two lines.
const SCREEN_1 = `MON PLANNING
J
V
30
LISTE DES TÂCHES
SYNTHÉSE
999 XX
05:00 © Villeneuve Dépôt
Type
Ligne
COM
T900Z
Durée
00/10
05:10 ©
Villeneuve.DBépôt
Type
Ligne
HLP
T900Z
Durée
00:05
Véhicule
900001
05:15 O0 Villeneuve.Place
Type
Ligne
COM
T900Z
Durée
00:30
[=
`;

// Screen 2: status bar, overlap on 05:15 with the fields that screen 1 cut
// off, a wrapped place, a short break.
const SCREEN_2 = `12:34
ul > C
MON PLANNING
05:15 e Villeneuve.Place
Type
Ligne
COM
T900Z
Durée
00:30
Véhicule
900001
Numéro de course
12-3
Obs : 5/3"
05:45 } Bourg.Bourg, Grand
Place Quai A
Coupure
7 mn
05:52 ô Bourg.Bourg, Grand
Place Quai A
Type Ligne
COM T900Z
Durée
00:20
[=
`;

// Screen 3: starts with an orphan fragment (its "00:20" must not become a
// start time), "Type"/"COM" on one line, a long break, the end of service
// and footer noise.
const SCREEN_3 = `12:35
lc
MON PLANNING
Type
Ligne
COM
T900Z
Durée
00:20
Véhicule
900001
Numéro de course
12-4
Obs : 6] *3*
06:12 QD
Villeneuve.DBépôt
Type
Ligne
COM
T900Z
Durée
00:05
06:17 Q
Coupure
5h 40 mn
11:57 O  Villeneuve.DBépôt
—
[=
à eu
`;

test("cleanPlace drops icon noise and fixes Dépôt", () => {
  assert.equal(cleanPlace("© Villeneuve.DBépôt"), "Villeneuve.Dépôt");
  assert.equal(cleanPlace("_ O0"), null);
  assert.equal(cleanPlace("} Bourg.Bourg, Grand"), "Bourg.Bourg, Grand");
  assert.equal(cleanPlace("Q"), null);
});

test("parseScreen reads the service code and the first entries", () => {
  const s = parseScreen(SCREEN_1);
  assert.equal(s.service, "999 XX");
  assert.deepEqual(
    s.entries.map((e) => [e.start, e.place, e.type, e.durationMin, e.vehicle]),
    [
      ["05:00", "Villeneuve Dépôt", "COM", 10, null],
      ["05:10", "Villeneuve.Dépôt", "HLP", 5, "900001"],
      ["05:15", "Villeneuve.Place", "COM", 30, null],
    ],
  );
});

test("parseScreen ignores the orphan fragment at the top", () => {
  const s = parseScreen(SCREEN_3);
  assert.deepEqual(
    s.entries.map((e) => e.start),
    ["06:12", "06:17", "11:57"],
  );
});

test("parseScreen reads a wrapped place and a break", () => {
  const s = parseScreen(SCREEN_2);
  const brk = s.entries.find((e) => e.start === "05:45");
  assert.equal(brk.place, "Bourg.Bourg, Grand Place Quai A");
  assert.equal(brk.kind, "break");
  assert.equal(brk.durationMin, 7);
  const next = s.entries.find((e) => e.start === "05:52");
  assert.equal(next.type, "COM");
  assert.equal(next.line, "T900Z");
});

test("mergeScreens rebuilds the whole day", () => {
  const day = mergeScreens([SCREEN_1, SCREEN_2, SCREEN_3].map(parseScreen));
  assert.equal(day.service, "999 XX");
  assert.deepEqual(day.checks, []);
  assert.deepEqual(
    day.tasks.map((t) => [t.start, t.place, t.kind, t.type, t.durationMin, t.vehicle, t.course, t.obs]),
    [
      ["05:00", "Villeneuve.Dépôt", "task", "COM", 10, null, null, null],
      ["05:10", "Villeneuve.Dépôt", "task", "HLP", 5, "900001", null, null],
      ["05:15", "Villeneuve.Place", "task", "COM", 30, "900001", "12-3", 5],
      ["05:45", "Bourg.Bourg, Grand Place Quai A", "break", null, 7, null, null, null],
      ["05:52", "Bourg.Bourg, Grand Place Quai A", "task", "COM", 20, null, null, null],
      ["06:12", "Villeneuve.Dépôt", "task", "COM", 5, null, null, null],
      ["06:17", null, "break", null, 340, null, null, null],
      ["11:57", "Villeneuve.Dépôt", "end", null, null, null, null, null],
    ],
  );
});

test("mergeScreens flags a misread duration", () => {
  // "00:10" misread as "00:16": 05:00 + 16 min does not reach 05:10.
  const bad = SCREEN_1.replace("00/10", "00:16");
  const day = mergeScreens([bad, SCREEN_2, SCREEN_3].map(parseScreen));
  assert.deepEqual(day.checks, ["05:00 + 16 min = 05:16, next entry at 05:10"]);
});

test("mergeScreens flags a missing screenshot", () => {
  const day = mergeScreens([SCREEN_1, SCREEN_3].map(parseScreen));
  assert.ok(day.checks.some((c) => c.startsWith("05:15 + 30 min")));
});

test("parseScreen skips a time with no place and no card after it", () => {
  // A cut-off "Durée" leaves its "00:19" alone right after the header.
  const cut = SCREEN_1.replace("SYNTHÉSE\n999 XX\n", "SYNTHÉSE\n999 XX\n00:19\nVéhicule\n900001\n");
  assert.deepEqual(parseScreen(cut).entries.map((e) => e.start), ["05:00", "05:10", "05:15"]);
  // Header missed by the OCR: the status bar clock must not become an entry.
  const noHeader = SCREEN_2.replace("MON PLANNING\n", "");
  assert.equal(parseScreen(noHeader).entries[0].start, "05:15");
});

test("mergeScreens counts past midnight like GTFS", () => {
  const late = `MON PLANNING
998 XX
23:50 © Villeneuve.Place
Type
Ligne
COM
T900Z
Durée
00:30
00:20 O Villeneuve.DBépôt
—
`;
  const day = mergeScreens([parseScreen(late)]);
  assert.deepEqual(day.tasks.map((t) => [t.start, t.kind]), [["23:50", "task"], ["24:20", "end"]]);
  assert.deepEqual(day.checks, []);
});
