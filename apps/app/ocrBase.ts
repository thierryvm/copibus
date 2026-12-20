import { createHash } from "node:crypto";

/**
 * Folder the OCR engine files are served from. The service worker keeps these
 * files CacheFirst, and a cached worker script keeps the Content-Security-Policy
 * it was first served with: after 'wasm-unsafe-eval' was allowed (2026-12-19),
 * phones that had cached the engine still could not start it. So the folder
 * changes with the tesseract.js version AND with the page policy: a new policy
 * gives new URLs, fetched afresh with the new headers.
 */
export function ocrBase(tesseractVersion: string, contentSecurityPolicy: string): string {
  const policy = createHash("sha256").update(contentSecurityPolicy.trim()).digest("hex").slice(0, 8);
  return `ocr/${tesseractVersion}-${policy}`;
}

/** The Content-Security-Policy that vercel.json sends with every response. */
export function deployedPolicy(vercelJson: string): string {
  const config = JSON.parse(vercelJson) as { headers?: { source: string; headers: { key: string; value: string }[] }[] };
  const value = config.headers?.find((h) => h.source === "/(.*)")?.headers.find((h) => h.key === "Content-Security-Policy")?.value;
  if (!value) throw new Error("vercel.json has no Content-Security-Policy for /(.*)");
  return value;
}
