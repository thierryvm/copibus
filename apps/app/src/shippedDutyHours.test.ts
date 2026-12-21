import { describe, expect, it } from "vitest";
import { durationMinutes, parseDutyFile } from "@copibus/core";
import shipped from "../public/data/duties.json";

/**
 * The shipped TTE and TD, worked out again from the sheet's own times. The
 * rule fits every sheet and every « Synthèse » seen so far (2026-12-21):
 *  - TTE = the pieces of duty, minus what goes over 15 minutes in each wait;
 *  - TD = TTE + the parking premium: the next 15 minutes of each wait in full,
 *    then half of the rest.
 * It checks our copy of the figures; the app itself never computes a TTE.
 */
const versions = parseDutyFile(shipped);

/** Waits away from the depot (arrival → next departure), read on the sheets and in Mon planning. */
const WAITS: Record<string, string[]> = {
  "201-NSA": ["07:40-07:47", "12:53-13:20", "14:07-15:05", "15:53-16:25"],
  "201-NS3": ["07:40-07:47"],
  "201-NT6": ["07:28-07:50", "08:54-10:16", "11:25-11:50", "12:55-13:22", "14:30-15:00", "15:41-16:27", "17:10-17:40"],
  "201-NT7": ["09:20-09:40", "10:33-10:38", "11:40-12:00", "12:40-13:09", "13:50-14:13", "19:08-19:30"],
  "201-NV0": ["06:42-07:12", "12:53-13:20", "14:03-14:07", "16:52-17:18", "18:16-18:32"],
  "202-NSA": ["07:24-07:36", "08:09-08:25", "09:16-09:24", "10:16-10:25"],
  "202-NT6": ["09:15-09:18", "12:50-13:20", "14:01-15:07", "15:50-16:20", "17:16-17:35", "18:31-19:00"],
  "202-NV0": ["07:16-07:45", "14:07-15:00", "16:05-16:31", "17:42-18:09"],
  "203-NSA": ["07:21-07:43", "14:26-15:00", "15:46-16:19"],
  "203-NS3": ["07:21-07:43", "12:49-13:10", "14:26-15:00", "16:03-16:17", "16:52-17:09"],
  "203-NV0": ["13:21-13:43", "14:15-14:20", "14:51-15:02", "15:34-15:39", "16:28-17:13", "18:21-19:09"],
  "204-NSA": ["07:34-07:45", "08:58-10:29", "11:40-12:10", "16:23-16:32"],
  "205-NSA": ["16:09-16:10", "16:36-16:40", "17:07-17:32", "18:43-18:50"],
  "205-NS3": ["12:05-12:10"],
  "206-NSD": ["16:29-16:39"],
  "207-NSA": ["16:20-16:49", "17:10-17:17", "17:46-17:50", "18:41-18:50"],
};

function minutes(text: string | undefined): number {
  const m = durationMinutes(text);
  if (m === null) throw new Error(`unreadable time ${text ?? "(none)"}`);
  return m;
}

describe("hours of the shipped versions", () => {
  for (const v of versions) {
    it(`${v.id}: TTE and TD match its times`, () => {
      const waits = WAITS[v.id.split("-").slice(0, 2).join("-")];
      if (!waits) throw new Error(`no waits listed for ${v.id}`);
      let work = minutes(v.entries.at(-1)?.start) - minutes(v.entries[0]?.start);
      v.entries.forEach((e, i) => {
        if (e.kind === "break") work -= minutes(v.entries[i + 1]?.start) - minutes(e.start);
      });
      let premium = 0;
      for (const w of waits) {
        const [from, to] = w.split("-");
        const over = Math.max(0, minutes(to) - minutes(from) - 15);
        work -= over;
        premium += Math.min(over, 15) + Math.max(0, over - 15) / 2;
      }
      expect(minutes(v.workTime)).toBe(work);
      // Keolis rounds half minutes one way or the other.
      expect(Math.abs(minutes(v.dutyTime) - work - premium)).toBeLessThan(1);
    });

    it(`${v.id}: every break ends with ten minutes at the depot before driving`, () => {
      v.entries.forEach((e, i) => {
        if (e.kind !== "break") return;
        const [back, out] = [v.entries[i + 1], v.entries[i + 2]];
        expect(back?.kind).toBe("other");
        expect(minutes(out?.start) - minutes(back?.start)).toBe(10);
      });
    });
  }
});
