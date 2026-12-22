import { useSyncExternalStore } from "react";

/** Whether a newer version is known to exist, shared by the banner, the Moi tab badge and the update card. */
let ready = false;
const listeners = new Set<() => void>();

export function setUpdateReady(next: boolean): void {
  if (next === ready) return;
  ready = next;
  for (const listener of listeners) listener();
}

export function isUpdateReady(): boolean {
  return ready;
}

export function subscribeUpdateReady(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function useUpdateReady(): boolean {
  return useSyncExternalStore(subscribeUpdateReady, isUpdateReady);
}

/** The build that was running when an update was applied: kept across the reload, to confirm the change. */
const FROM_KEY = "copibus.updatedFrom";
type SessionStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function markUpdating(store: SessionStore, runningId: string): void {
  try {
    store.setItem(FROM_KEY, runningId);
  } catch {
    // Without storage only the confirmation is lost.
  }
}

/** True once, on the first start of a new build after an update; a reload on the same build confirms nothing. */
export function takeUpdated(store: SessionStore, runningId: string): boolean {
  try {
    const from = store.getItem(FROM_KEY);
    if (from !== null) store.removeItem(FROM_KEY);
    return from !== null && from !== runningId;
  } catch {
    return false;
  }
}
