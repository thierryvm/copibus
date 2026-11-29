// iPhone bench for Copibus phase 0 (chantier E).
// Each test records a short result. The report never contains an exact position:
// only accuracy, counts, durations and yes/no answers.
"use strict";

const results = {};
const standalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
document.getElementById("mode").textContent = standalone
  ? "Mode : app installée (écran d'accueil)"
  : "Mode : Safari. Installe la page sur l'écran d'accueil pour le test complet.";

function setResult(id, ok, text) {
  results[id] = { ok, text, at: new Date().toLocaleTimeString("fr-BE") };
  const el = document.getElementById("st-" + id);
  el.textContent = ok === null ? "en cours" : (ok ? "OK" : "Échec");
  el.className = "st " + (ok === null ? "" : ok ? "ok" : "ko");
  document.getElementById("out-" + id).textContent = text;
  renderReport();
}

const TESTS = [
  { id: "gps", title: "1. GPS", help: "Suit la position 30 min, écran allumé. Rien n'est enregistré sauf la précision.",
    buttons: [["Démarrer", startGps], ["Arrêter", stopGps, true]] },
  { id: "wake", title: "2. Écran allumé", help: "Garde l'écran allumé. Va sur une autre app puis reviens : le verrou doit revenir seul.",
    buttons: [["Activer", startWake]] },
  { id: "voice", title: "3. Voix française", help: "Liste les voix françaises et lit une phrase. Vérifie si la bouche peut suivre les mots.",
    buttons: [["Lire une phrase", speak]] },
  { id: "sound", title: "4. Son", help: "Joue un bip. Refais-le avec le bouton silence activé, puis avec le Bluetooth.",
    buttons: [["Jouer un bip", beep]] },
  { id: "storage", title: "5. Carte hors ligne", help: "Écrit 14 Mo dans le stockage de l'app (taille de la carte du corridor), puis les relit. Refais « Relire » en mode avion.",
    buttons: [["Écrire 14 Mo", writeStorage], ["Relire", readStorage, true]] },
  { id: "push", title: "6. Notifications", help: "Seulement dans l'app installée. Autorise, teste une notif locale, abonne-toi puis partage l'abonnement (enregistre-le dans iCloud Drive). Après l'envoi depuis le PC, « Dernière reçue » donne le délai.",
    buttons: [["Autoriser", askNotif], ["Notif locale", localNotif, true], ["S'abonner", subscribePush], ["Partager l'abonnement", shareSub, true], ["Dernière reçue", lastPush, true]] },
];

const taps = {};
function restoreStatus(id) {
  const r = results[id], el = document.getElementById("st-" + id);
  el.textContent = !r ? "—" : r.ok === null ? "en cours" : r.ok ? "OK" : "Échec";
  el.className = "st " + (!r || r.ok === null ? "" : r.ok ? "ok" : "ko");
}

const root = document.getElementById("tests");
for (const t of TESTS) {
  const card = document.createElement("div");
  card.className = "t";
  card.innerHTML = `<h2><span>${t.title}</span><span class="st" id="st-${t.id}">—</span></h2><p>${t.help}</p>`;
  for (const [label, fn, sec] of t.buttons) {
    const b = document.createElement("button");
    b.textContent = label;
    if (sec) b.className = "sec";
    // fn() is called synchronously inside the tap: iOS only unlocks speech and audio
    // from code that runs in the gesture itself. The button stays disabled while the
    // action runs, so a second tap cannot start it twice, and the status shows at once
    // that the tap was received.
    b.addEventListener("click", () => {
      if (b.disabled) return;
      taps[t.id] = (taps[t.id] || 0) + 1;
      b.disabled = true;
      const st = document.getElementById("st-" + t.id);
      const before = results[t.id];
      st.textContent = "…"; st.className = "st";
      let run;
      try { run = Promise.resolve(fn()); } catch (e) { run = Promise.reject(e); }
      run.catch((e) => setResult(t.id, false, String(e && e.message || e)))
        .finally(() => {
          b.disabled = false;
          if (results[t.id] === before) restoreStatus(t.id);
          renderReport();
        });
    });
    card.appendChild(b);
  }
  const pre = document.createElement("pre");
  pre.id = "out-" + t.id;
  card.appendChild(pre);
  root.appendChild(card);
}

// --- 1. GPS -----------------------------------------------------------------
let gpsWatch = null, gps = null;
async function startGps() {
  if (!("geolocation" in navigator)) return setResult("gps", false, "Pas de géolocalisation.");
  if (gpsWatch !== null) return setResult("gps", null, "déjà en cours. " + (results.gps ? results.gps.text : ""));
  gps = { start: Date.now(), fixes: 0, best: Infinity, worst: 0, sumAcc: 0, maxGap: 0, last: Date.now(), errors: 0,
    lastError: null, bigGaps: 0, bigGapsHidden: 0, maxGapVisible: 0, hiddenMs: 0, hiddenSince: null, hiddenInGap: false };
  if (document.visibilityState === "hidden") gps.hiddenSince = Date.now();
  gpsWatch = navigator.geolocation.watchPosition((p) => {
    const now = Date.now();
    recordGap(now - gps.last);
    gps.last = now;
    gps.hiddenInGap = document.visibilityState === "hidden";
    gps.fixes++;
    const a = p.coords.accuracy;
    gps.best = Math.min(gps.best, a); gps.worst = Math.max(gps.worst, a); gps.sumAcc += a;
    showGps(null);
  }, (e) => { gps.errors++; gps.lastError = e.message; showGps(null, e.message); },
  { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
  showGps(null);
}
// A gap counts as "hidden" when the screen was locked or the app left at some point
// during it: iOS suspends geolocation for web apps then, so those gaps are expected.
function recordGap(gap) {
  gps.maxGap = Math.max(gps.maxGap, gap);
  if (gps.hiddenInGap) {
    if (gap >= 30000) gps.bigGapsHidden++;
  } else {
    gps.maxGapVisible = Math.max(gps.maxGapVisible, gap);
    if (gap >= 30000) gps.bigGaps++;
  }
}
document.addEventListener("visibilitychange", () => {
  if (!gps || gpsWatch === null) return;
  if (document.visibilityState === "hidden") {
    gps.hiddenSince = Date.now();
    gps.hiddenInGap = true;
  } else if (gps.hiddenSince !== null) {
    gps.hiddenMs += Date.now() - gps.hiddenSince;
    gps.hiddenSince = null;
  }
});
function showGps(ok, err) {
  const now = Date.now();
  const min = ((now - gps.start) / 60000).toFixed(1);
  const hidden = gps.hiddenMs + (gps.hiddenSince !== null ? now - gps.hiddenSince : 0);
  const avg = gps.fixes ? Math.round(gps.sumAcc / gps.fixes) : "-";
  const text = `durée ${min} min, ${gps.fixes} positions, précision moy. ${avg} m (meilleure ${Math.round(gps.best)} m, pire ${Math.round(gps.worst)} m), `
    + `plus long trou ${Math.round(gps.maxGap / 1000)} s (écran visible : ${Math.round(gps.maxGapVisible / 1000)} s), `
    + `trous de 30 s ou plus : ${gps.bigGaps} écran visible, ${gps.bigGapsHidden} écran caché, `
    + `temps écran caché ${Math.round(hidden / 1000)} s, erreurs ${gps.errors}${err ? " (" + err + ")" : ""}`;
  setResult("gps", ok, text);
}
async function stopGps() {
  if (gpsWatch === null) return setResult("gps", results.gps ? results.gps.ok : null, "pas démarré. Appuie d'abord sur « Démarrer ».");
  navigator.geolocation.clearWatch(gpsWatch);
  gpsWatch = null;
  const now = Date.now();
  // The time since the last fix is a gap too: a watch that went silent must fail.
  if (gps.fixes > 0) recordGap(now - gps.last);
  if (gps.hiddenSince !== null) { gps.hiddenMs += now - gps.hiddenSince; gps.hiddenSince = null; }
  const min = (now - gps.start) / 60000;
  // Only gaps while the screen was visible decide: hidden gaps are an iOS limit, shown apart.
  const ok = gps.fixes > 0 && gps.maxGapVisible < 30000 && min >= 1;
  const why = ok ? null
    : gps.fixes === 0 ? "aucune position" + (gps.lastError ? ", dernière erreur : " + gps.lastError : "")
    : min < 1 ? "moins d'une minute"
    : "un trou de plus de 30 s écran visible (normal à l'intérieur, à refaire dehors)";
  showGps(ok, why);
}

// --- 2. Wake Lock --------------------------------------------------------------
let wakeLock = null, wakeWanted = false, wakeReacquired = 0, wakeReleased = 0;
async function acquireWake() {
  wakeLock = await navigator.wakeLock.request("screen");
  wakeLock.addEventListener("release", () => { wakeReleased++; showWake(); });
}
async function startWake() {
  if (!("wakeLock" in navigator)) return setResult("wake", false, "Wake Lock absent.");
  wakeWanted = true;
  await acquireWake();
  showWake();
}
function showWake() {
  const active = wakeLock && !wakeLock.released;
  setResult("wake", active, `verrou ${active ? "actif" : "relâché"}, relâché ${wakeReleased} fois, repris ${wakeReacquired} fois`);
}
document.addEventListener("visibilitychange", async () => {
  if (document.visibilityState === "visible" && wakeWanted && (!wakeLock || wakeLock.released)) {
    try { await acquireWake(); wakeReacquired++; } catch (e) { /* reported below */ }
    showWake();
  }
});

// --- 3. Voices and boundary events -------------------------------------------
function frVoices() {
  return speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith("fr"));
}
let speakRun = 0;
async function speak() {
  if (!("speechSynthesis" in window)) return setResult("voice", false, "Synthèse vocale absente.");
  // Each run takes a token; cancel() below ends an older run's current sentence, and the
  // token check stops that older loop from speaking its next sentences over this one.
  const run = ++speakRun;
  // Speak a silent utterance before any await, while still inside the tap: without it
  // iOS may refuse the real sentences, which start after the voices have loaded.
  speechSynthesis.cancel();
  const unlock = new SpeechSynthesisUtterance(" ");
  unlock.volume = 0;
  speechSynthesis.speak(unlock);
  let voices = frVoices();
  if (!voices.length) {
    await new Promise((r) => { speechSynthesis.onvoiceschanged = r; setTimeout(r, 1500); });
    voices = frVoices();
  }
  if (run !== speakRun) return;
  // Fixed sample sentence, announced as an example: it carries no real stop or quay data.
  // Short separate sentences, a slower rate and the letter spelled as a word keep the
  // voice from rushing through it.
  const parts = ["Exemple de test.", "Prochain arrêt : Guillemins.", "Quai, D, comme Denise.", "Départ dans trois minutes."];
  // Belgian voice first, then France (closer to Belgian French than the Canadian voices).
  const voice = voices.find((v) => v.lang === "fr-BE") || voices.find((v) => v.lang === "fr-FR")
    || voices[0] || null;
  let boundaries = 0;
  const t0 = performance.now();
  for (const text of parts) {
    if (run !== speakRun) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "fr-BE"; u.voice = voice; u.rate = 0.9;
    u.onboundary = () => { if (boundaries >= 0) boundaries++; };
    await new Promise((resolve) => {
      u.onend = resolve; u.onerror = (e) => { boundaries = -1; resolve(e); };
      speechSynthesis.speak(u);
    });
    await new Promise((r) => setTimeout(r, 350));
  }
  if (run !== speakRun) return;
  const ms = Math.round(performance.now() - t0);
  const names = voices.map((v) => `${v.name} (${v.lang})`).join(", ") || "aucune";
  setResult("voice", voices.length > 0 && boundaries > 0,
    `${voices.length} voix FR : ${names}. Voix utilisée : ${voice ? voice.name : "défaut"}. Événements « mot » : ${boundaries}. Durée ${ms} ms.`);
}

// --- 4. Sound unlock -------------------------------------------------------------
let audioCtx = null, beeps = 0;
async function beep() {
  audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state !== "running") await audioCtx.resume();
  const o = audioCtx.createOscillator(), g = audioCtx.createGain();
  o.frequency.value = 880; g.gain.value = 0.3;
  o.connect(g).connect(audioCtx.destination);
  o.start(); o.stop(audioCtx.currentTime + 0.4);
  beeps++;
  setResult("sound", audioCtx.state === "running",
    `contexte audio ${audioCtx.state}, ${beeps} bip(s). Note à la main si tu l'as entendu (silence, Bluetooth).`);
}

// --- 5. OPFS storage ----------------------------------------------------------------
const SIZE = 14 * 1024 * 1024;
let storageInfo = "";
async function opfsFile(create) {
  const dir = await navigator.storage.getDirectory();
  return dir.getFileHandle("corridor-test.bin", { create });
}
async function writeStorage() {
  if (!navigator.storage || !navigator.storage.getDirectory) return setResult("storage", false, "OPFS absent.");
  const persisted = navigator.storage.persist ? await navigator.storage.persist() : false;
  const data = new Uint8Array(SIZE);
  for (let i = 0; i < SIZE; i++) data[i] = i % 251; // every byte, so the read can check them all
  const t0 = performance.now();
  const h = await opfsFile(true);
  const w = await h.createWritable();
  await w.write(data); await w.close();
  const ms = Math.round(performance.now() - t0);
  const est = navigator.storage.estimate ? await navigator.storage.estimate() : {};
  const quota = est.quota ? Math.round(est.quota / 1048576) + " Mo" : "inconnu";
  storageInfo = `Stockage persistant : ${persisted ? "oui" : "non"}. Quota : ${quota}.`;
  setResult("storage", true, `14 Mo écrits en ${ms} ms. ${storageInfo}`);
}
// Re-read the persistence state and quota so the "Relire" result keeps them, also after
// the app was reopened (storageInfo is then empty). A failing API is reported, not thrown:
// it must not hide a successful read.
async function persistInfo() {
  let persisted = "non";
  try { persisted = navigator.storage.persisted ? ((await navigator.storage.persisted()) ? "oui" : "non") : "non"; }
  catch { persisted = "indisponible"; }
  let quota = "inconnu";
  try {
    const est = navigator.storage.estimate ? await navigator.storage.estimate() : {};
    if (est.quota) quota = Math.round(est.quota / 1048576) + " Mo";
  } catch { quota = "indisponible"; }
  return `Stockage persistant : ${persisted}. Quota : ${quota}.`;
}
async function readStorage() {
  const t0 = performance.now();
  const f = await (await opfsFile(false)).getFile();
  const buf = new Uint8Array(await f.arrayBuffer());
  let ok = buf.length === SIZE;
  for (let i = 0; ok && i < SIZE; i++) ok = buf[i] === i % 251;
  const ms = Math.round(performance.now() - t0);
  // Read storageInfo only after the await: a write that finished meanwhile wins.
  const fallback = storageInfo ? "" : await persistInfo();
  const info = storageInfo || fallback;
  setResult("storage", ok, `relu ${Math.round(f.size / 1048576)} Mo en ${ms} ms, contenu ${ok ? "intact" : "abîmé"}, en ligne : ${navigator.onLine ? "oui" : "non"}. ${info}`);
}

// --- 6. Notifications -----------------------------------------------------------
// Public VAPID key of the PC sender (spikes/push-sender). Public by design: the
// private half stays in the DevContext vault and never reaches this repository.
const VAPID_PUBLIC_KEY = "BOAkOX6HBiSBXZC1tspFaIFgvL2aMU5VApA4g7k25Axt07GwfFJ9DNUA15oM5QMWw7qbyd6s6fWiBToG0P7gLrg";
let pushSub = null;

function b64urlToBytes(s) {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

function askNotif() {
  if (!("Notification" in window)) {
    setResult("push", false, "Notifications absentes. Sur iPhone, elles n'existent que dans l'app installée (écran d'accueil).");
    return;
  }
  // requestPermission() must start inside the tap, so it is the first call here.
  return Notification.requestPermission().then((p) => setResult("push", p === "granted", `autorisation : ${p}`));
}

async function localNotif() {
  const reg = await swReady();
  await reg.showNotification("Copibus banc", { body: "Notification locale de test.", tag: "bench-local" });
  setResult("push", true, "notification locale affichée (vérifie qu'elle est apparue)");
}

async function subscribePush() {
  if (!VAPID_PUBLIC_KEY) throw new Error("clé publique VAPID pas encore configurée dans le banc");
  const reg = await swReady();
  if (!reg.pushManager) throw new Error("Push absent (ouvre l'app installée, pas Safari)");
  pushSub = await reg.pushManager.getSubscription() ||
    await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64urlToBytes(VAPID_PUBLIC_KEY) });
  // Only the push service host is shown: the full endpoint is a capability, not for the report.
  setResult("push", true, `abonné via ${new URL(pushSub.endpoint).host}. Appuie sur « Partager l'abonnement ».`);
}

async function shareSub() {
  const reg = await swReady();
  const sub = pushSub || (reg.pushManager && await reg.pushManager.getSubscription());
  if (!sub) throw new Error("pas encore abonné");
  const json = JSON.stringify(sub);
  const file = new File([json], "copibus-abonnement.json", { type: "application/json" });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    await navigator.share({ files: [file] });
    setResult("push", true, "abonnement partagé (fichier). Enregistre-le dans iCloud Drive.");
  } else {
    await navigator.clipboard.writeText(json);
    setResult("push", true, "abonnement copié dans le presse-papiers.");
  }
}

async function lastPush() {
  const c = await caches.open(PUSH_LOG);
  const r = await c.match(PUSH_LOG_KEY);
  if (!r) { setResult("push", false, "aucune notification push reçue pour l'instant"); return; }
  const log = await r.json();
  const items = Array.isArray(log.items) ? log.items : [];
  // sentAt comes from the PC clock and receivedAt from the iPhone clock, so the
  // delay is only as good as both clocks (both normally set by the network).
  const lines = items.map((it) => {
    const d = it.sentAt ? Math.round((it.receivedAt - it.sentAt) / 1000) : null;
    const delay = d === null ? "" : d < 0 ? ", horloges décalées" : `, délai ≈ ${d} s`;
    return `envoyée ${fmtTime(it.sentAt)}, reçue ${fmtTime(it.receivedAt)}${delay}${it.label ? ` (${it.label})` : ""}`;
  });
  setResult("push", true, `${log.count} reçue(s). ${lines.length ? "Dernières : " + lines.join(" ; ") : ""}`);
}
function fmtTime(t) { return t ? new Date(t).toLocaleTimeString("fr-BE") : "?"; }
// Same names as in sw.js, which writes the log when a push arrives.
const PUSH_LOG = "pushlog-v1", PUSH_LOG_KEY = "push-log-v2.json";

// navigator.serviceWorker.ready never settles if the worker failed to install,
// so the push buttons give up after 10 s with a visible error.
let swRegistration = null;
function swReady() {
  if (!("serviceWorker" in navigator)) return Promise.reject(new Error("service worker absent"));
  return Promise.race([
    swRegistration ? swRegistration.then(() => navigator.serviceWorker.ready) : navigator.serviceWorker.ready,
    new Promise((_, rej) => setTimeout(() => rej(new Error("service worker pas prêt après 10 s (recharge l'app)")), 10_000)),
  ]);
}

// --- Report --------------------------------------------------------------------------
function renderReport() {
  const lines = [
    "Rapport banc iPhone (Copibus)",
    `date ${new Date().toLocaleString("fr-BE")}`,
    `mode ${standalone ? "installée" : "Safari"}, en ligne ${navigator.onLine ? "oui" : "non"}`,
    `appareil ${navigator.userAgent.match(/OS [\d_]+/)?.[0]?.replace(/_/g, ".") || navigator.platform}`,
  ];
  lines.push("appuis " + (TESTS.map((t) => `${t.id} ${taps[t.id] || 0}`).join(", ")));
  for (const t of TESTS) {
    const r = results[t.id];
    lines.push(`${t.title} : ${r ? (r.ok === null ? "en cours" : r.ok ? "OK" : "ÉCHEC") + " (" + r.at + ") " + r.text : "pas fait"}`);
  }
  document.getElementById("report").textContent = lines.join("\n");
}
document.getElementById("copy").addEventListener("click", async () => {
  renderReport();
  try { await navigator.clipboard.writeText(document.getElementById("report").textContent); alert("Rapport copié."); }
  catch { alert("Copie impossible : fais un appui long sur le texte."); }
});
renderReport();

if ("serviceWorker" in navigator) {
  swRegistration = navigator.serviceWorker.register("sw.js");
  swRegistration.catch(() => {});
}
