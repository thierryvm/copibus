import { afterEach, describe, expect, it, vi } from "vitest";
import { searchPlaces } from "./navApi.ts";

afterEach(() => vi.unstubAllGlobals());

describe("address search", () => {
  it("rounds the position on the phone and keeps everything out of the URL", async () => {
    const calls: { url: string; body: string }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push({ url, body: String(init.body) });
      return new Response(JSON.stringify({ places: [] }));
    });
    await searchPlaces("rue haftay", [50.51034, 5.71162]);
    expect(calls).toEqual([{ url: "/api/nav", body: new URLSearchParams({ q: "rue haftay", near: "50.51,5.71" }).toString() }]);
  });
});
