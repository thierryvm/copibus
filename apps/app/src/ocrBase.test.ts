import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { deployedPolicy, ocrBase } from "../ocrBase.ts";

describe("ocrBase", () => {
  // A cached worker keeps the policy it was served with: a new policy must give new URLs (iPhone, 2026-12-19).
  it("changes with the page policy", () => {
    expect(ocrBase("7.0.0", "script-src 'self'")).not.toBe(ocrBase("7.0.0", "script-src 'self' 'wasm-unsafe-eval'"));
  });
  it("changes with the engine version and stays stable otherwise", () => {
    expect(ocrBase("7.0.0", "a")).not.toBe(ocrBase("7.0.1", "a"));
    expect(ocrBase("7.0.0", "a")).toBe(ocrBase("7.0.0", "a "));
    expect(ocrBase("7.0.0", "a")).toMatch(/^ocr\/7\.0\.0-[0-9a-f]{8}$/);
  });
  it("reads the policy vercel.json deploys", () => {
    expect(deployedPolicy(readFileSync(new URL("../../../vercel.json", import.meta.url), "utf8"))).toContain("'wasm-unsafe-eval'");
  });
});
