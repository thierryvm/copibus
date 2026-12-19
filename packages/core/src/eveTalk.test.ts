import { describe, expect, it } from "vitest";
import { chatLine, chatMoment, QUIET_BEFORE_CHAT_S, type ChatInput } from "./eveTalk.ts";

const quiet = QUIET_BEFORE_CHAT_S.normale ?? 0;
const calm: ChatInput = {
  presence: "normale",
  quietSec: quiet,
  sinceChatSec: quiet,
  step: "course",
  speaking: false,
  offRoute: false,
  approaching: false,
  connectionNear: false,
  turnAhead: false,
  lateMinutes: 0,
  minutesToDeparture: null,
};

describe("chatMoment", () => {
  it("chats after a long calm stretch", () => {
    expect(chatMoment(calm)).toBe("route");
  });

  it("never chats when discreet", () => {
    expect(chatMoment({ ...calm, presence: "discrete", quietSec: 99_999, sinceChatSec: 99_999 })).toBeNull();
  });

  it("chats sooner when talkative", () => {
    const t = QUIET_BEFORE_CHAT_S.bavarde ?? 0;
    expect(chatMoment({ ...calm, presence: "bavarde", quietSec: t, sinceChatSec: t })).toBe("route");
    expect(chatMoment({ ...calm, quietSec: t, sinceChatSec: t })).toBeNull();
  });

  it("keeps quiet near a stop, a turn, a connection, off route or while talking", () => {
    for (const k of ["approaching", "turnAhead", "connectionNear", "offRoute", "speaking"] as const) {
      expect(chatMoment({ ...calm, [k]: true })).toBeNull();
    }
  });

  it("waits for silence and spaces its lines", () => {
    expect(chatMoment({ ...calm, quietSec: quiet - 1 })).toBeNull();
    expect(chatMoment({ ...calm, sinceChatSec: quiet - 1 })).toBeNull();
  });

  it("comforts when late", () => {
    expect(chatMoment({ ...calm, lateMinutes: 4 })).toBe("retard");
  });

  it("chats in a long pause, never just before leaving", () => {
    const pause = { ...calm, step: "transfer" as const, quietSec: quiet / 2 };
    expect(chatMoment({ ...pause, minutesToDeparture: 12 })).toBe("pause");
    expect(chatMoment({ ...pause, minutesToDeparture: 4 })).toBeNull();
    expect(chatMoment({ ...pause, minutesToDeparture: null })).toBeNull();
  });

  it("never chats at the end of the day or before it starts", () => {
    expect(chatMoment({ ...calm, step: "end" })).toBeNull();
    expect(chatMoment({ ...calm, step: "before" })).toBeNull();
  });
});

describe("chatLine", () => {
  it("avoids lines said recently", () => {
    const first = chatLine("pause", new Set(), () => 0);
    expect(chatLine("pause", new Set([first]), () => 0)).not.toBe(first);
  });

  it("still answers when every line was said", () => {
    const all = new Set<string>();
    for (let i = 0; i < 50; i++) all.add(chatLine("retard", new Set(), () => (i % 10) / 10));
    expect(chatLine("retard", all, () => 0)).not.toBe("");
  });
});
