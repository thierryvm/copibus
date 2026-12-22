import { expect, it } from "vitest";
import { isBackedUp } from "./backupSnapshot.ts";
import * as settings from "./settings.ts";

it("every setting kept on the phone is in the account backup (Ève's volume was missed)", () => {
  const keys = Object.entries(settings).flatMap(([name, v]) => (name.endsWith("_KEY") && typeof v === "string" ? [v] : []));
  expect(keys).toContain("copibus.voice.loudness");
  expect(keys.filter((k) => !isBackedUp(k))).toEqual([]);
});
