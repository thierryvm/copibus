import { execSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { startServer } from "./lib/server.mjs";
import { bootIphone, startSafariDriver } from "./lib/simulator.mjs";
import { openSafari } from "./lib/webdriver.mjs";
mkdirSync("e2e-out", { recursive: true });
const sh = (c) => { try { return execSync(c, { encoding: "utf8", stdio: "pipe", timeout: 60000, maxBuffer: 1e8 }); } catch (e) { return `ERR ${e.message} ${e.stdout}`; } };
const step = async (n, f) => { const t = Date.now(); try { console.log("##", n, JSON.stringify(await f())?.slice(0, 1500), `${Date.now() - t}ms`); } catch (e) { console.log("## FAIL", n, e.message.slice(0, 800)); } };
const server = await startServer();
const phone = bootIphone();
console.log(phone.label);
phone.allowLocation(); phone.placeAt([50.5345, 5.7336]);
const driver = await startSafariDriver();
let page;
await step("session", async () => { page = await openSafari({ port: driver.port, udid: phone.udid }); return page.capabilities; });
await step("go", () => page.go(server.url));
await step("text", async () => { await sleep(4000); return page.text(); });
await step("shot", () => page.screenshot("e2e-out/wd.png"));
await step("geo ask", () => page.run(() => { window.g = "none"; navigator.geolocation.watchPosition((p) => { window.g = [p.coords.latitude, p.coords.longitude, p.coords.accuracy, p.coords.speed, p.coords.heading, p.timestamp - Date.now()].join(); window.n = (window.n ?? 0) + 1; }, (e) => { window.g = "ERR " + e.code + e.message; }, { enableHighAccuracy: true }); return isSecureContext; }));
await sleep(5000);
phone.screenshot("e2e-out/prompt.png");
await step("geo 5s", () => page.run(() => window.g));
sh("open -a Simulator"); await sleep(6000); sh("screencapture -x e2e-out/desktop.png");
console.log(sh(`osascript -e 'tell application "System Events" to tell process "Simulator" to get {role, name, description} of entire contents of window 1' | tr ',' '\n' | head -200`));
console.log("click", sh(`osascript -e 'tell application "System Events" to tell process "Simulator"
repeat with e in (entire contents of window 1)
try
if (role of e is "AXButton") and ((description of e is "Allow") or (name of e is "Allow")) then
click e
return "clicked"
end if
end try
end repeat
return "no button"
end tell'`));
await sleep(3000); phone.screenshot("e2e-out/after-click.png");
await step("geo after click", () => page.run(() => window.g));
const dir = sh(`xcrun simctl get_app_container ${phone.udid} com.apple.mobilesafari data`).trim();
console.log(dir);
console.log(sh(`find "${dir}" ~/Library/Developer/CoreSimulator/Devices/${phone.udid}/data/Library/Safari ~/Library/Developer/CoreSimulator/Devices/${phone.udid}/data/Library/WebKit -iname '*pref*' -o -iname '*.db' -o -iname '*geoloc*' | head -60`));
for (const db of sh(`find ~/Library/Developer/CoreSimulator/Devices/${phone.udid}/data -iname 'PerSite*.db'`).trim().split("\n")) console.log(db, sh(`sqlite3 "${db}" .dump`));
console.log(sh(`xcrun simctl location ${phone.udid} help; xcrun simctl help location`));
console.log(sh(`osascript -e 'tell application "System Events" to get name of every process whose visible is true'`));
await step("voices", () => page.run(() => speechSynthesis.getVoices().filter((v) => v.lang.startsWith("fr")).map((v) => v.name + v.lang)));
await step("sw", () => page.run(() => navigator.serviceWorker?.controller?.state ?? "none"));
phone.driveAlong([[50.5345, 5.7336], [50.5445, 5.7336]], 12);
for (let i = 0; i < 5; i++) { await sleep(2000); await step("moving", () => page.run(() => `${window.g} n=${window.n}`)); }
await page?.close().catch(() => {});
driver.stop(); await server.close();
