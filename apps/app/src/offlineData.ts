import { DAY_DATA_FILES, linePackageUrls } from "./prefetch.ts";

/** The service worker's cache of timetables and services (same name in vite.config.ts). */
export const DATA_CACHE = "app-data";

/** What keeping the data needs from the browser, so tests can stand in for it. */
export interface OfflineDataEnv {
  /** True when a service worker already serves this page: it keeps what it serves by itself. */
  readonly controlled: () => boolean;
  /** Resolves once a service worker is installed (never, when there is none). */
  readonly ready: () => Promise<unknown>;
  readonly cache: () => Promise<Pick<Cache, "match" | "add" | "put">>;
  readonly fetch: (url: string) => Promise<Response>;
}

/**
 * The first visit after an install (or after an update that had to reset the app) is not served by
 * the service worker yet, so nothing kept the services: had the phone closed the app in a dead zone
 * that day, it reopened without them and the drive could not go on. Fills the cache once, about 1 MB.
 */
export async function keepDataOffline(env: OfflineDataEnv): Promise<void> {
  if (env.controlled()) return;
  await env.ready();
  const cache = await env.cache();
  const keep = async (url: string): Promise<void> => {
    if (!(await cache.match(url))) await cache.add(url);
  };
  const index = await env.fetch("/data/index.json");
  if (!index.ok) return;
  await cache.put("/data/index.json", index.clone());
  const urls = [...DAY_DATA_FILES, ...linePackageUrls(await index.json())];
  // One missing file must not cost the others.
  await Promise.allSettled(urls.map(keep));
}

export function browserOfflineData(): Promise<void> {
  const worker = navigator.serviceWorker as ServiceWorkerContainer | undefined;
  if (!worker || !("caches" in window)) return Promise.resolve();
  return keepDataOffline({
    controlled: () => worker.controller !== null,
    ready: () => worker.ready,
    cache: () => caches.open(DATA_CACHE),
    fetch: (url) => fetch(url),
  });
}
