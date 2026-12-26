// Serves the real build (apps/app/dist) to the simulated iPhone, with the headers of production.
// Two things differ from production, both on purpose:
// - one inline script (allowed by its hash) shifts the page's clock, so a drive can start at the right
//   minute of the day, and notes what Ève is asked to say;
// - /api/* answers 503: a test never calls the live services, and carries no key.
import { createReadStream, readFileSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const dist = join(root, "apps/app/dist");
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
};
/** HTTPS only: this server is plain http on localhost. */
const NOT_LOCAL = new Set(["Strict-Transport-Security"]);

export const CLOCK_KEY = "e2e.clockShiftMs";
/** Every sentence handed to the phone's voice, and when it really started and ended. */
const HOOK = `(() => {
  const said = [];
  window.__said = said;
  const speak = SpeechSynthesis.prototype.speak;
  SpeechSynthesis.prototype.speak = function (u) {
    if (u.text) {
      const line = { text: u.text, started: false, ended: false };
      said.push(line);
      u.addEventListener("start", () => { line.started = true; });
      u.addEventListener("end", () => { line.ended = true; });
    }
    return speak.call(this, u);
  };
  const shift = Number(localStorage.getItem(${JSON.stringify(CLOCK_KEY)}) ?? 0);
  if (!shift) return;
  const Real = Date;
  const now = () => Real.now() + shift;
  window.Date = new Proxy(Real, {
    construct: (T, args, self) => Reflect.construct(T, args.length ? args : [now()], self === window.Date ? T : self),
    apply: () => new Real(now()).toString(),
    get: (T, key) => (key === "now" ? now : Reflect.get(T, key)),
  });
})();`;
const HOOK_HASH = `'sha256-${createHash("sha256").update(HOOK).digest("base64")}'`;

function productionHeaders(path) {
  const { headers } = JSON.parse(readFileSync(join(root, "vercel.json"), "utf8"));
  const out = {};
  for (const rule of headers) {
    if (!new RegExp(`^${rule.source}$`).test(path)) continue;
    for (const h of rule.headers) if (!NOT_LOCAL.has(h.key)) out[h.key] = h.key === "Content-Security-Policy" ? h.value.replace("script-src ", `script-src ${HOOK_HASH} `) : h.value;
  }
  return out;
}

export async function startServer(port = 4173) {
  let cut = false;
  const server = createServer((req, res) => {
    if (cut) return void req.socket.destroy();
    const path = decodeURIComponent(new URL(req.url ?? "/", "http://localhost").pathname);
    for (const [k, v] of Object.entries(productionHeaders(path))) res.setHeader(k, v);
    const send = (status, type, body) => {
      res.writeHead(status, { "Content-Type": type });
      res.end(body);
    };
    if (path === "/e2e/blank") return send(200, TYPES[".html"], "<!doctype html><title>e2e</title>");
    if (path.startsWith("/api/")) return send(503, TYPES[".json"], '{"error":"e2e"}');
    if (path === "/" || path === "/index.html") {
      const html = readFileSync(join(dist, "index.html"), "utf8").replace(/<head>/i, () => `<head><script>${HOOK}</script>`);
      return send(200, TYPES[".html"], html);
    }
    const file = normalize(join(dist, path));
    if (!file.startsWith(dist + sep) || !statSync(file, { throwIfNoEntry: false })?.isFile()) return send(404, "text/plain", "not found");
    res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream" });
    createReadStream(file).pipe(res);
  });
  await new Promise((resolve, reject) => server.once("error", reject).listen(port, "127.0.0.1", resolve));
  return {
    url: `http://localhost:${port}`,
    /** Dead zone: every request to the app's own server is dropped. */
    setOffline(on) {
      cut = on;
      if (on) server.closeAllConnections();
    },
    close: () => (server.closeAllConnections(), new Promise((done) => server.close(done))),
  };
}
