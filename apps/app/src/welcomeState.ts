import { accountsEnabled, hasStoredSession } from "./authClient.ts";
import { readStorage, writeStorage } from "./data.ts";
import { isUnused } from "./deviceData.ts";

/** Named after the card this welcome replaces: whoever closed it is not welcomed again. */
const DONE_KEY = "copibus.newDevice.dismissed";

/** True on a phone where nobody has put anything yet: a driver who already uses Copibus never sees the welcome. */
export function needsWelcome(): boolean {
  // Storage blocked (private mode): the welcome would come back at every opening.
  try {
    return readStorage(DONE_KEY) === null && !hasStoredSession() && isUnused(window.localStorage);
  } catch {
    return false;
  }
}

export function welcomeDone(): void {
  writeStorage(DONE_KEY, "1");
}

/** Signed in from the welcome itself: his data is on its way, nothing left to ask. */
export const signedIn = hasStoredSession;

export const canSignIn = accountsEnabled;
