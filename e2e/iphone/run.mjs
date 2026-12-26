// Plays every journey in the real Safari of a simulated iPhone, then writes the report.
//   node e2e/iphone/run.mjs              all journeys
//   node e2e/iphone/run.mjs conduite     only the ones named
import { appendFileSync, mkdirSync } from "node:fs";
import { JOURNEYS } from "./lib/journeys.mjs";
import { startServer } from "./lib/server.mjs";
import { bootIphone, startSafariDriver } from "./lib/simulator.mjs";
import { openSafari } from "./lib/webdriver.mjs";

const OUT = "e2e-out";
const wanted = process.argv.slice(2);
const unknown = wanted.filter((id) => !JOURNEYS.some((j) => j.id === id));
if (unknown.length > 0) throw new Error(`Unknown journey: ${unknown.join(", ")}`);

mkdirSync(OUT, { recursive: true });
const server = await startServer();
const phone = bootIphone();
phone.allowLocation();
const driver = await startSafariDriver();
const page = await openSafari({ port: driver.port, udid: phone.udid });
console.log(`${phone.label}, Safari ${page.capabilities.browserVersion}`);

const results = [];
for (const journey of JOURNEYS.filter((j) => wanted.length === 0 || wanted.includes(j.id))) {
  const start = Date.now();
  const shoot = (name) => page.screenshot(`${OUT}/${journey.id}-${name}.png`).catch((e) => console.log(`  screenshot ${name}: ${e.message}`));
  let error = null;
  console.log(`▶ ${journey.title}`);
  try {
    await journey.play({ page, phone, server, shoot, log: (line) => console.log(`  ${line}`), acceptLocation: () => phone.acceptLocation() });
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
    phone.screenshot(`${OUT}/${journey.id}-ECHEC.png`);
  }
  phone.stopDriving();
  const seconds = Math.round((Date.now() - start) / 1000);
  results.push({ ...journey, error, seconds });
  console.log(error ? `✗ ${error}` : `✓ ${seconds} s`);
}

await page.close().catch(() => undefined);
driver.stop();
await server.close();

if (process.env.GITHUB_STEP_SUMMARY) {
  const rows = results.map((r) => `| ${r.error ? "❌" : "✅"} | ${r.title} | ${r.seconds} s | ${(r.error ?? "").replace(/\s+/g, " ").replaceAll("|", "\\|")} |`);
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## ${phone.label}\n\n| | Parcours | Durée | Problème |\n|---|---|---|---|\n${rows.join("\n")}\n`);
}
process.exit(results.some((r) => r.error) ? 1 : 0);
