// What a driver does with Copibus, from the first opening to the end of a course.
// Every journey starts on an empty phone, with demonstration data only.
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { lengthOf, nextRun } from "./course.mjs";
import { CLOCK_KEY } from "./server.mjs";

/** Weekday service used throughout; its last course (Louveigné to Aywaille) takes 19 minutes. */
const VERSION = "203-NSA";
const COURSE = "362-1142";
/** 43 km/h: a little ahead of the timetable, stops not marked. */
const BUS_MS = 12;
const CRASH = "Erreur d'affichage";

const drive = () => {
  const text = (s) => document.querySelector(s)?.innerText.trim() ?? null;
  return {
    open: document.querySelector(".drive") !== null,
    label: text(".drive-label"),
    stop: text(".drive-stop"),
    distance: text(".drive-dist"),
    clock: text(".drive-head .clock, .drive .clock"),
    warning: [...document.querySelectorAll(".drive-off")].map((e) => e.innerText.trim()).join(" / ") || null,
    voiceOff: document.querySelector(".drive-voice-back") !== null,
    map: document.querySelector(".drive-map canvas") !== null && document.querySelector(".drive-map-cover") === null,
  };
};
const spoken = () => (window.__said ?? []).map((l) => ({ ...l }));

/** Empties the app's storage, then opens it at `seconds` after midnight of the run's day, or now. */
async function openApp({ page, server }, { run, seconds, service, hash = "" } = {}) {
  await page.go(`${server.url}/e2e/blank`);
  await page.run(
    (key, shift, ymd, number) => {
      localStorage.clear();
      if (shift !== null) localStorage.setItem(key, String(shift));
      if (number !== null) {
        localStorage.setItem("copibus.newDevice.dismissed", "1");
        localStorage.setItem(`copibus.service.${ymd}`, number);
      }
    },
    CLOCK_KEY,
    run ? run.clockShift(seconds) : null,
    run?.ymd ?? null,
    service ?? null,
  );
  await page.go(`${server.url}/${hash}`);
}

async function noCrash(page, where) {
  assert.ok(!(await page.text()).includes(CRASH), `${where}: "${CRASH}" is on screen`);
}

async function firstOpening(ctx) {
  const { page, shoot } = ctx;
  const run = nextRun(VERSION, COURSE);
  await openApp(ctx, { run, seconds: 9 * 3600 });
  await page.see("Choisis ton dépôt");
  await shoot("accueil");
  await page.tap("Place du Village");
  await page.see("Ton service d'aujourd'hui");
  await page.tap(run.service);
  await page.see("C'est prêt");
  await page.tap("Voir d'abord ma journée");
  await page.see("Vérifié TEC");
  await page.see("Ma journée, étape par étape");
  await shoot("aujourd-hui");
}

async function everyScreen(ctx) {
  const { page, shoot } = ctx;
  const run = nextRun(VERSION, COURSE);
  await openApp(ctx, { run, seconds: 9 * 3600, service: run.service });
  await page.see("Vérifié TEC");
  for (const [tab, name] of [["Semaine", "semaine"], ["Scanner", "scanner"], ["Moi", "moi"]]) {
    await page.tap(tab);
    await page.until(`tab ${tab} lit`, (t) => document.querySelector(".tab[aria-current=page]")?.innerText.includes(t), [tab]);
    await sleep(1500);
    await noCrash(page, tab);
    const overflow = await page.run(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 0, `${tab} is ${overflow} px wider than the screen`);
    await shoot(name);
  }
  for (const id of ["lines", "course", "gps", "privacy"]) {
    await page.run((h) => void (location.hash = h), `#/${id}`);
    await sleep(1200);
    await noCrash(page, id);
    const overflow = await page.run(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 0, `${id} is ${overflow} px wider than the screen`);
  }
}

async function simulation(ctx) {
  const { page, shoot } = ctx;
  await openApp(ctx, { run: nextRun(VERSION, COURSE), seconds: 9 * 3600, service: "203", hash: `#/discover?v=${VERSION}` });
  await page.tap("Visionner le parcours");
  await page.until("map drawn", () => document.querySelector(".drive-map canvas") && !document.querySelector(".drive-map-cover"), [], 40_000);
  await page.tap("Suivant");
  await page.tap("Suivant");
  await page.until("a course under way", () => /arrêt|terminus/i.test(document.querySelector(".drive-label")?.innerText ?? ""));
  await page.tap("Vitesse");
  const first = (await page.run(drive)).stop;
  await page.until("the next stop changes", (s) => document.querySelector(".drive-stop")?.innerText.trim() !== s, [first], 60_000);
  await shoot("simulation");
  assert.ok((await page.run(spoken)).some((l) => l.text.includes("Simulation du service 203")), "Ève did not announce the simulation");
  await page.tap("Pause");
  await page.see("Simulation en pause");
  await page.tap("Arrêter");
  await page.until("drive closed", () => !document.querySelector(".drive"));
}

/** A whole course with the phone's own GPS: departure, every stop, a call in the middle, a reload, the terminus. */
async function drivenCourse(ctx) {
  const { page, phone, shoot, log } = ctx;
  const run = nextRun(VERSION, COURSE);
  const names = run.stops.map((s) => s.name);
  phone.placeAt(run.line[0]);
  await openApp(ctx, { run, seconds: run.departure - 60, service: run.service });
  await page.see("Vérifié TEC");
  await page.tap("C'est parti");
  await ctx.acceptLocation();
  await page.until("position received at the first stop", (n) => document.querySelector(".drive-stop")?.innerText.includes(n), [names[0]], 40_000);
  assert.equal((await page.run(drive)).warning, null, "parked at the first stop, yet a warning is shown");
  await shoot("depart");
  // The previous course of the sheet ends at this very stop: the bus waits for its own departure.
  await page.until("departure time", (at) => new Date().getHours() * 3600 + new Date().getMinutes() * 60 + new Date().getSeconds() >= at, [run.departure + 5], 90_000);

  phone.driveAlong(run.line, BUS_MS);
  const started = Date.now();
  const whole = (lengthOf(run.line) / BUS_MS) * 1000;
  const seen = [];
  const said = new Map();
  const problems = [];
  let away = false;
  let reloaded = false;
  let blindUntil = 0;
  const hear = async () => (await page.run(spoken)).forEach((l) => said.set(l.text, l));
  while (Date.now() - started < whole + 30_000) {
    const done = (Date.now() - started) / whole;
    if (!away && done > 0.35) {
      away = true;
      await hear();
      phone.openSettings();
      await sleep(15_000);
      phone.openSafari();
      blindUntil = Date.now() + 10_000;
      await shoot("retour-dans-l-app");
    }
    if (!reloaded && done > 0.65) {
      reloaded = true;
      await hear();
      await page.reload();
      await page.until("the drive comes back alone after a reload", () => document.querySelector(".drive .drive-stop"), [], 30_000);
      await ctx.acceptLocation();
      if ((await page.run(drive)).voiceOff) await page.tap("Remettre la voix", 5_000).catch(() => problems.push("voice button not found after the reload"));
      blindUntil = Date.now() + 15_000;
    }
    const now = await page.run(drive);
    if (!now.open) {
      problems.push(`driving screen closed at ${Math.round(done * 100)} %`);
      break;
    }
    if (Date.now() > blindUntil) {
      if (now.warning) problems.push(`${Math.round(done * 100)} %: ${now.warning}`);
      const at = names.findIndex((n) => now.stop?.includes(n));
      const last = seen.at(-1);
      if (at >= 0 && at !== last) {
        if (last !== undefined && at < last) problems.push(`next stop went back from ${names[last]} to ${names[at]}`);
        seen.push(at);
        log(`${now.clock ?? ""} ${now.label ?? ""}: ${now.stop} ${now.distance ?? ""}`);
        if (at === 6) await shoot("en-route");
      }
    }
    if (seen.includes(names.length - 1) && Date.now() - started > whole + 10_000) break;
    await sleep(1500);
  }
  await hear();
  await shoot("terminus");
  const lines = [...said.values()];
  log(`Ève: ${lines.map((l) => `${l.ended ? "" : l.started ? "(coupée) " : "(jamais dite) "}${l.text}`).join(" | ")}`);
  const missed = names.filter((_, i) => i > 0 && !seen.includes(i));
  assert.deepEqual(problems, []);
  assert.ok(missed.length <= 3, `next stops never shown: ${missed.join(", ")}`);
  assert.ok(seen.includes(names.length - 1), "the terminus was never the next stop");
  assert.ok(lines.some((l) => /terminus/i.test(l.text)), "Ève never announced the terminus");
  assert.ok(lines.some((l) => /à (droite|gauche)|rond-point/i.test(l.text)), "Ève never announced a turn");
}

async function deadZone(ctx) {
  const { page, server, shoot } = ctx;
  const run = nextRun(VERSION, COURSE);
  await openApp(ctx, { run, seconds: 9 * 3600, service: run.service });
  await page.see("Vérifié TEC");
  await page.until("service worker in charge", () => navigator.serviceWorker?.controller !== null && navigator.serviceWorker.controller !== undefined, [], 60_000);
  await page.reload();
  await page.see("Vérifié TEC");
  server.setOffline(true);
  try {
    await page.reload();
    await page.see("Vérifié TEC", 30_000);
    await page.see("Ma journée, étape par étape");
    await shoot("sans-reseau");
  } finally {
    server.setOffline(false);
  }
}

export const JOURNEYS = [
  { id: "accueil", title: "Première ouverture : dépôt, service, journée vérifiée", play: firstOpening },
  { id: "ecrans", title: "Tous les écrans s'ouvrent et tiennent dans la largeur", play: everyScreen },
  { id: "simulation", title: "Visionner un service en simulation", play: simulation },
  { id: "sans-reseau", title: "Rouvrir l'app dans une zone sans réseau", play: deadZone },
  { id: "conduite", title: `Rouler la course ${COURSE} au GPS, avec un appel et une relance en route`, play: drivenCourse },
];
