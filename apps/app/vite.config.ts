import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

import pkg from "./package.json" with { type: "json" };
import { deployedPolicy, ocrBase } from "./ocrBase.ts";
import { earsBase, earsFiles, ensureEarsModel } from "./earsAssets.ts";
import { ensureVoiceModels, phonemizerModule, voiceBase, voiceFiles } from "./voiceAssets.ts";

const require = createRequire(import.meta.url);
const pkgDir = (name: string) => dirname(require.resolve(`${name}/package.json`));
// tesseract.js-core is a dependency of tesseract.js, not of the app: resolve it from there (pnpm isolates packages).
const corePkgDir = () => dirname(createRequire(join(pkgDir("tesseract.js"), "package.json")).resolve("tesseract.js-core/package.json"));

/**
 * The on-device OCR files, served by the app itself at /ocr/ (ADR 0011: a
 * pinned model, never a third-party CDN): the tesseract.js worker, the three
 * LSTM-only builds of its core (the worker picks one for the phone) and the
 * French model. Copied from node_modules, so nothing binary sits in git.
 */
/** Versioned folder: a new tesseract.js or a new page policy gets new URLs, so the CacheFirst rule below never serves stale files (see ocrBase.ts). */
const OCR_BASE = ocrBase(
  (JSON.parse(readFileSync(join(pkgDir("tesseract.js"), "package.json"), "utf8")) as { version: string }).version,
  deployedPolicy(readFileSync(new URL("../../vercel.json", import.meta.url), "utf8")),
);

function ocrFiles(): Record<string, string> {
  const core = corePkgDir();
  const files: Record<string, string> = {
    "worker.min.js": join(pkgDir("tesseract.js"), "dist", "worker.min.js"),
    "core/tesseract-core-lstm.wasm.js": join(core, "tesseract-core-lstm.wasm.js"),
    "core/tesseract-core-simd-lstm.wasm.js": join(core, "tesseract-core-simd-lstm.wasm.js"),
    "core/tesseract-core-relaxedsimd-lstm.wasm.js": join(core, "tesseract-core-relaxedsimd-lstm.wasm.js"),
    "lang/fra.traineddata.gz": join(pkgDir("@tesseract.js-data/fra"), "4.0.0_best_int", "fra.traineddata.gz"),
  };
  return Object.fromEntries(Object.entries(files).map(([name, file]) => [`${OCR_BASE}/${name}`, file]));
}

function ocrAssets(): Plugin {
  return {
    name: "copibus-ocr-assets",
    configureServer(server) {
      const files = ocrFiles();
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? "").split("?")[0]?.replace(/^\//, "") ?? "";
        const file = files[path];
        if (!file) return next();
        res.setHeader("Content-Type", path.endsWith(".js") ? "text/javascript" : "application/octet-stream");
        res.end(readFileSync(file));
      });
    },
    generateBundle() {
      for (const [fileName, file] of Object.entries(ocrFiles())) {
        this.emitFile({ type: "asset", fileName, source: readFileSync(file) });
      }
    },
  };
}

const VOICE_BASE = voiceBase();
const EARS_BASE = earsBase();
const PHONEMIZER_ID = "virtual:piper-phonemize";

/** The espeak-ng phonemizer as an ES module, bundled into the Piper worker. */
function phonemizerSource(): Plugin {
  return {
    name: "copibus-piper-phonemize",
    resolveId: (id) => (id === PHONEMIZER_ID ? `\0${PHONEMIZER_ID}` : null),
    load: (id) => (id === `\0${PHONEMIZER_ID}` ? phonemizerModule() : null),
  };
}

/**
 * Piper's binaries (engine and French models) at /voix/<version>/ and Ève's
 * speech recogniser at /oreille/<version>/: downloaded on the phone only when
 * the driver asks for them (see piperVoice.ts and ears.ts).
 * The models are fetched at build time, pinned by checksum (voiceAssets.ts).
 */
function voiceAssets(): Plugin {
  return {
    name: "copibus-voice-assets",
    configureServer(server) {
      let files: Record<string, Uint8Array> | null = null;
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? "").split("?")[0]?.replace(/^\//, "") ?? "";
        if (!path.startsWith(`${VOICE_BASE}/`) && !path.startsWith(`${EARS_BASE}/`)) return next();
        Promise.all([ensureVoiceModels(), ensureEarsModel()])
          .then(() => {
            files ??= { ...voiceFiles(), ...earsFiles() };
            const body = files[path];
            if (!body) return next();
            res.setHeader("Content-Type", path.endsWith(".json") ? "application/json" : path.endsWith(".txt") ? "text/plain; charset=utf-8" : "application/octet-stream");
            res.end(body);
          })
          .catch(next);
      });
    },
    async generateBundle() {
      await ensureVoiceModels((line) => this.info(line));
      await ensureEarsModel((line) => this.info(line));
      for (const [fileName, source] of Object.entries({ ...voiceFiles(), ...earsFiles() })) {
        this.emitFile({ type: "asset", fileName, source });
      }
    },
  };
}

/** An id that changes with every build: the commit on Vercel, the build time elsewhere. */
const BUILD_ID = process.env.VERCEL_GIT_COMMIT_SHA ?? `dev-${Date.now()}`;

/** "21/12 14:05 · 1c51e7e": when this build was made (Brussels time) and its commit, readable in Moi. */
const BUILD_LABEL = `${new Intl.DateTimeFormat("fr-BE", { timeZone: "Europe/Brussels", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date()).replace(",", "")} · ${BUILD_ID.startsWith("dev-") ? "local" : BUILD_ID.slice(0, 7)}`;

/** /build.json: lets an installed app ask "am I the latest build?" without trusting its service worker. */
function buildInfo(): Plugin {
  return {
    name: "copibus-build-info",
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "build.json", source: JSON.stringify({ id: BUILD_ID }) });
    },
  };
}

export default defineConfig({
  define: { __BUILD_ID__: JSON.stringify(BUILD_ID), __BUILD_LABEL__: JSON.stringify(BUILD_LABEL), __APP_VERSION__: JSON.stringify(pkg.version), __OCR_BASE__: JSON.stringify(`/${OCR_BASE}`), __VOICE_BASE__: JSON.stringify(VOICE_BASE), __EARS_BASE__: JSON.stringify(EARS_BASE) },
  worker: { format: "es", plugins: () => [phonemizerSource()] },
  plugins: [
    react(),
    ocrAssets(),
    phonemizerSource(),
    voiceAssets(),
    buildInfo(),
    VitePWA({
      registerType: "prompt",
      injectRegister: false,
      includeAssets: ["favicon.svg", "apple-touch-icon.png"],
      manifest: {
        name: "Copibus",
        short_name: "Copibus",
        description: "Copilote pour chauffeurs de bus. Application indépendante, non affiliée au TEC ni à Keolis.",
        lang: "fr-BE",
        start_url: "/",
        scope: "/",
        display: "standalone",
        orientation: "portrait",
        background_color: "#05070d",
        theme_color: "#05070d",
        icons: [
          { src: "pwa-192x192.png", sizes: "192x192", type: "image/png" },
          { src: "pwa-512x512.png", sizes: "512x512", type: "image/png" },
          { src: "maskable-icon-512x512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,mjs,css,html,svg,png,jpg,webp,webmanifest,json,woff2}"],
        // The OCR files (12 MB) are fetched only when the scanner is used, then cached below.
        // The timetable data is not precached either: a precached copy outlived a data fix
        // (empty run to Remouchamps, 2026-12-13), so it goes through the network-first rule below.
        // Piper's engine and voices (about 80 MB a voice) are downloaded only by drivers who want them.
        globIgnores: ["ocr/**", "data/**", "voix/**", "oreille/**", "build.json"],
        // The map library is large; precache it so driving mode opens without network.
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        runtimeCaching: [
          {
            // Timetables, duties, empty runs, turn calls: the fresh file when online,
            // the last one seen when the network is down or too slow.
            urlPattern: ({ url }) => url.origin === self.location.origin && url.pathname.startsWith("/data/"),
            handler: "NetworkFirst",
            options: {
              cacheName: "app-data",
              networkTimeoutSeconds: 4,
              expiration: { maxEntries: 60, purgeOnQuotaError: true },
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            // OCR engine and French model: pinned with the app version, kept once downloaded.
            urlPattern: ({ url }) => url.pathname.startsWith("/ocr/"),
            handler: "CacheFirst",
            options: { cacheName: "ocr", expiration: { maxEntries: 10 }, cacheableResponse: { statuses: [200] } },
          },
          {
            // Map tiles: keep the ones already seen so a known route still shows in a dead zone.
            urlPattern: ({ url }) => url.origin === "https://tiles.openfreemap.org" && url.pathname.endsWith(".pbf"),
            handler: "CacheFirst",
            options: {
              cacheName: "map-tiles",
              expiration: { maxEntries: 1500, maxAgeSeconds: 30 * 24 * 60 * 60, purgeOnQuotaError: true },
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            // Style, fonts and sprites: small, change rarely.
            urlPattern: ({ url }) => url.origin === "https://tiles.openfreemap.org",
            handler: "StaleWhileRevalidate",
            options: {
              cacheName: "map-style",
              expiration: { maxEntries: 300, maxAgeSeconds: 30 * 24 * 60 * 60, purgeOnQuotaError: true },
              cacheableResponse: { statuses: [200] },
            },
          },
        ],
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/api\//, /^\/data\//, /^\/voix\//],
        cleanupOutdatedCaches: true,
      },
    }),
  ],
});
