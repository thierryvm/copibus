import { describe, expect, it } from "vitest";
import { createUpdateWatcher, type UpdateWatchEnv } from "./updateWatch.ts";

function fakeEnv() {
  const visibility = new Set<() => void>();
  const timers = new Set<() => void>();
  const state = { visible: true, online: true };
  const env: UpdateWatchEnv = {
    isVisible: () => state.visible,
    isOnline: () => state.online,
    onVisibilityChange(listener) {
      visibility.add(listener);
      return () => visibility.delete(listener);
    },
    every(_ms, listener) {
      timers.add(listener);
      return () => timers.delete(listener);
    },
  };
  return { env, visibility, timers, state };
}

function fakeRegistration() {
  const reg = {
    calls: 0,
    update(): Promise<void> {
      reg.calls += 1;
      return Promise.resolve();
    },
  };
  return reg;
}

describe("update watch", () => {
  it("checks for a new version on resume and on the hourly timer", () => {
    const { env, visibility, timers } = fakeEnv();
    const reg = fakeRegistration();
    createUpdateWatcher(env).watch(reg);
    for (const l of visibility) l();
    for (const l of timers) l();
    expect(reg.calls).toBe(2);
  });

  it("skips the check while hidden or offline", () => {
    const { env, visibility, state } = fakeEnv();
    const reg = fakeRegistration();
    createUpdateWatcher(env).watch(reg);
    state.visible = false;
    for (const l of visibility) l();
    state.visible = true;
    state.online = false;
    for (const l of visibility) l();
    expect(reg.calls).toBe(0);
  });

  it("keeps a single listener and timer when the registration fires again", () => {
    const { env, visibility, timers } = fakeEnv();
    const watcher = createUpdateWatcher(env);
    const first = fakeRegistration();
    const second = fakeRegistration();
    watcher.watch(first);
    watcher.watch(second);
    expect(visibility.size).toBe(1);
    expect(timers.size).toBe(1);
    for (const l of visibility) l();
    expect(first.calls).toBe(0);
    expect(second.calls).toBe(1);
  });

  it("ignores a repeated callback for the registration already watched", () => {
    const { env, visibility, timers } = fakeEnv();
    const watcher = createUpdateWatcher(env);
    const reg = fakeRegistration();
    watcher.watch(reg);
    const [listener] = [...visibility];
    watcher.watch(reg);
    expect([...visibility]).toEqual([listener]);
    expect(timers.size).toBe(1);
  });

  it("never lets a late callback from a replaced registration take over", () => {
    const { env, visibility } = fakeEnv();
    const watcher = createUpdateWatcher(env);
    const older = fakeRegistration();
    const newer = fakeRegistration();
    watcher.watch(older);
    watcher.watch(newer);
    watcher.watch(older);
    for (const l of visibility) l();
    expect(older.calls).toBe(0);
    expect(newer.calls).toBe(1);
  });

  it("removes everything on stop", () => {
    const { env, visibility, timers } = fakeEnv();
    const watcher = createUpdateWatcher(env);
    watcher.watch(fakeRegistration());
    watcher.stop();
    expect(visibility.size).toBe(0);
    expect(timers.size).toBe(0);
  });
});
