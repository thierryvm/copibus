import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { wasmAllowed } from "./ocr.ts";

type Header = { key: string; value: string };
const config = JSON.parse(readFileSync(new URL("../../../vercel.json", import.meta.url), "utf8")) as {
  headers: { source: string; headers: Header[] }[];
};
const csp = config.headers.find((h) => h.source === "/(.*)")?.headers.find((h) => h.key === "Content-Security-Policy")?.value ?? "";
const directive = (name: string) =>
  csp
    .split(";")
    .map((d) => d.trim().split(/\s+/))
    .find(([n]) => n === name)
    ?.slice(1) ?? [];

describe("Content-Security-Policy of the app", () => {
  // Without it the Tesseract worker cannot compile its core and never answers:
  // "Lecture impossible, le moteur de lecture n'a pas démarré" (iPhone, 2026-12-19).
  it("lets the OCR engine compile WebAssembly", () => {
    expect(directive("script-src")).toContain("'wasm-unsafe-eval'");
  });
  it("keeps eval itself forbidden", () => {
    expect(directive("script-src")).not.toContain("'unsafe-eval'");
  });
  it("lets the OCR worker load from the app", () => {
    expect(directive("worker-src")).toContain("'self'");
  });
});

describe("wasmAllowed", () => {
  it("is true where WebAssembly compiles", () => {
    expect(wasmAllowed()).toBe(true);
  });
  it("is false where the page policy refuses compiling", () => {
    const refusing = {
      Module: function Module() {
        throw new WebAssembly.CompileError("refused by CSP");
      },
    } as unknown as typeof WebAssembly;
    expect(wasmAllowed(refusing)).toBe(false);
  });
});
