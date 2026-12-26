import { describe, expect, it } from "vitest";
import { MEL_BANDS, fbank, frameCount } from "./earsFbank.ts";
import { joinPieces, readTokens } from "./earsModel.ts";
import { evenOut } from "./mic.ts";
import { TICK_MS, speechEnd, type Listening } from "./speechEnd.ts";

const tone = (hz: number, seconds: number) => Float32Array.from({ length: 16_000 * seconds }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / 16_000));

describe("fbank", () => {
  it("makes one row of 80 bands every 10 ms", () => {
    expect(frameCount(16_000)).toBe(100);
    expect(fbank(tone(440, 1))).toHaveLength(100 * MEL_BANDS);
    expect(fbank(new Float32Array(0))).toHaveLength(0);
  });

  it("puts a higher tone in a higher band, and silence at the floor", () => {
    const loudest = (hz: number) => {
      const row = fbank(tone(hz, 1)).slice(50 * MEL_BANDS, 51 * MEL_BANDS);
      return row.indexOf(Math.max(...row));
    };
    expect(loudest(300)).toBeLessThan(loudest(1000));
    expect(loudest(1000)).toBeLessThan(loudest(4000));
    expect(fbank(new Float32Array(1600))[0]).toBeCloseTo(Math.log(1.1920929e-7), 4);
  });
});

describe("word pieces", () => {
  it("become a sentence", () => {
    const pieces = readTokens("<blk> 0\n<unk> 1\n▁où 2\n▁est 3\n▁ma 4\n▁pau 5\nse 6\n");
    expect(joinPieces([2, 3, 1, 4, 5, 6], pieces)).toBe("où est ma pause");
  });
});

describe("speechEnd", () => {
  const run = (levels: readonly (readonly [level: number, ms: number])[]): [Listening, number] => {
    const next = speechEnd();
    let ms = 0;
    for (const [level, length] of levels) {
      for (let t = 0; t < length; t += TICK_MS) {
        ms += TICK_MS;
        const state = next(level);
        if (state !== "listening") return [state, ms];
      }
    }
    return ["listening", ms];
  };

  it("stops after the question, not at a short breath", () => {
    expect(run([[0.002, 500], [0.1, 800], [0.002, 600], [0.1, 700], [0.002, 3000]])).toEqual(["done", 3800]);
  });
  it("hears the voice over a bus engine", () => {
    expect(run([[0.03, 500], [0.15, 1500], [0.03, 3000]])).toEqual(["done", 3200]);
  });
  it("gives up when nobody talks, and ignores a knock", () => {
    expect(run([[0.002, 1000], [0.2, 50], [0.002, 9000]])).toEqual(["nothing", 6000]);
  });
  it("never records without end", () => {
    expect(run([[0.002, 200], [0.1, 60_000]])).toEqual(["done", 12_000]);
  });
});

describe("evenOut", () => {
  it("lifts a quiet voice and leaves silence alone", () => {
    expect(Math.max(...evenOut(Float32Array.from([0, 0.07, -0.05])))).toBeCloseTo(0.7);
    expect([...evenOut(new Float32Array(3))]).toEqual([0, 0, 0]);
  });
});
