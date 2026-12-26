// The few W3C WebDriver calls the journeys need, sent to Apple's own safaridriver: no dependency.
import { writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const ELEMENT = "element-6066-11e4-a52e-4f735466cecf";

export async function openSafari({ port, udid }) {
  const base = `http://localhost:${port}`;
  const call = async (method, path, body, timeoutMs = 60_000) => {
    const res = await fetch(base + path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    }).catch((e) => {
      throw new Error(`${method} ${path}: no answer from Safari (${e.name})`);
    });
    const { value } = await res.json();
    if (!res.ok) throw new Error(`${method} ${path}: ${value?.error ?? res.status} ${value?.message ?? ""}`);
    return value;
  };
  // A phone that has just booted often needs a second try before its Safari answers.
  let session;
  for (let attempt = 1; !session; attempt++) {
    try {
      session = await call("POST", "/session", { capabilities: { alwaysMatch: { platformName: "iOS", "safari:useSimulator": true, "safari:deviceUDID": udid } } }, 180_000);
    } catch (e) {
      if (attempt === 3) throw e;
      console.log(`Safari session, attempt ${attempt}: ${e.message}`);
      await sleep(5000);
    }
  }
  const s = `/session/${session.sessionId}`;
  const run = (fn, ...args) => call("POST", `${s}/execute/sync`, { script: `return (${fn}).apply(null, arguments)`, args });

  const page = {
    capabilities: session.capabilities,
    run,
    go: (url) => call("POST", `${s}/url`, { url }),
    reload: () => call("POST", `${s}/refresh`, {}),
    close: () => call("DELETE", s),
    screenshot: async (file) => writeFileSync(file, Buffer.from(await call("GET", `${s}/screenshot`), "base64")),
    text: () => run(() => document.body.innerText),
    /** Polls `fn` in the page until it returns something truthy. */
    async until(what, fn, args = [], timeoutMs = 20_000) {
      const end = Date.now() + timeoutMs;
      for (;;) {
        const value = await run(fn, ...args);
        if (value) return value;
        if (Date.now() > end) throw new Error(`Not seen after ${timeoutMs / 1000} s: ${what}`);
        await sleep(250);
      }
    },
    see: (text, timeoutMs) => page.until(`« ${text} »`, (t) => document.body.innerText.toLowerCase().includes(t.toLowerCase()), [text], timeoutMs),
    /** A real touch on the first visible button or link whose name contains `name`. */
    async tap(name, timeoutMs) {
      const el = await page.until(
        `button « ${name} »`,
        (n) => {
          const wanted = n.toLowerCase();
          const all = [...document.querySelectorAll("button, a, summary, [role=menuitem]")];
          const hit = all.find((e) => e.getClientRects().length > 0 && !e.disabled && `${e.getAttribute("aria-label") ?? ""} ${e.innerText}`.toLowerCase().includes(wanted));
          hit?.scrollIntoView({ block: "center" });
          return hit ?? null;
        },
        [name],
        timeoutMs,
      );
      await call("POST", `${s}/element/${el[ELEMENT]}/click`, {});
    },
  };
  return page;
}
