import { afterEach, expect, it, vi } from "vitest";
import { AUTH_STORAGE_KEY } from "./authClient.ts";
import { hardReload } from "./browserUpdate.ts";

afterEach(() => vi.unstubAllGlobals());

it("the strongest update resets the app's caches, never the sign-in", async () => {
  const local = new Map([[AUTH_STORAGE_KEY, "session"]]);
  const storage = (m: Map<string, string>) => ({
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
  });
  const dropped: string[] = [];
  const reload = vi.fn();
  const localStorage = storage(local);
  vi.stubGlobal("localStorage", localStorage);
  vi.stubGlobal("window", { localStorage, sessionStorage: storage(new Map()), location: { reload } });
  vi.stubGlobal("navigator", { serviceWorker: { getRegistrations: () => Promise.resolve([{ unregister: () => Promise.resolve(true) }]) } });
  vi.stubGlobal("caches", { keys: () => Promise.resolve(["app-v1", "ocr-v1"]), delete: (k: string) => Promise.resolve(dropped.push(k) > 0) });

  await hardReload();

  expect(reload).toHaveBeenCalledOnce();
  expect(dropped).toEqual(["app-v1"]);
  expect([...local]).toEqual([[AUTH_STORAGE_KEY, "session"]]);
});
