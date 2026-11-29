// Sends one Web Push message to the iPhone bench (phase 0, check 11).
// Usage: node send.mjs <subscription.json> [HH:MM | +minutes] [label]
// The VAPID private key comes only from the COPIBUS_VAPID_PRIVATE environment
// variable (loaded from the DevContext vault); it is never printed or written.
import { readFileSync } from "node:fs";
import webpush from "web-push";

const VAPID_PUBLIC = process.env.COPIBUS_VAPID_PUBLIC;
const VAPID_PRIVATE = process.env.COPIBUS_VAPID_PRIVATE;
const SUBJECT = "https://github.com/thierryvm/copibus";

const [subPath, when, label = ""] = process.argv.slice(2);
if (!subPath) {
  console.error("usage: node send.mjs <subscription.json> [HH:MM | +minutes] [label]");
  process.exit(2);
}
if (!VAPID_PUBLIC || !VAPID_PRIVATE) {
  console.error("COPIBUS_VAPID_PUBLIC / COPIBUS_VAPID_PRIVATE not set");
  process.exit(2);
}

const sub = JSON.parse(readFileSync(subPath, "utf8"));
if (typeof sub.endpoint !== "string" || !sub.endpoint.startsWith("https://") || !sub.keys?.p256dh || !sub.keys?.auth) {
  console.error("not a push subscription file");
  process.exit(2);
}
// Only Apple's push service is expected (iPhone bench): refuse any other host.
if (!/(^|\.)push\.apple\.com$/.test(new URL(sub.endpoint).hostname)) {
  console.error("endpoint is not an Apple push service host");
  process.exit(2);
}

function delayMs(w) {
  if (!w) return 0;
  const rel = /^\+(\d{1,3})$/.exec(w);
  if (rel) return Number(rel[1]) * 60_000;
  const abs = /^(\d{1,2}):(\d{2})$/.exec(w);
  if (!abs) throw new Error("time must be HH:MM or +minutes");
  const t = new Date();
  t.setHours(Number(abs[1]), Number(abs[2]), 0, 0);
  if (t <= new Date()) t.setDate(t.getDate() + 1);
  return t - Date.now();
}

const wait = delayMs(when);
// Only the push service host is logged: the full endpoint is a capability.
const host = new URL(sub.endpoint).host;
console.log(`sending to ${host} in ${Math.round(wait / 1000)} s`);
await new Promise((r) => setTimeout(r, wait));

webpush.setVapidDetails(SUBJECT, VAPID_PUBLIC, VAPID_PRIVATE);
const payload = JSON.stringify({
  title: "Copibus banc",
  body: label ? `Test push : ${label}` : "Test push programmé.",
  label: label.slice(0, 40),
  sentAt: Date.now(),
});
try {
  const res = await webpush.sendNotification(sub, payload, { TTL: 600, urgency: "high" });
  console.log(`sent at ${new Date().toLocaleTimeString("fr-BE")}, push service answered ${res.statusCode}`);
} catch (e) {
  console.error(`push failed: ${e.statusCode ?? ""} ${e.body ?? e.message}`);
  process.exit(1);
}
