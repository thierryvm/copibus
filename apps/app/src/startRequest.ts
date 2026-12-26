/** The welcome ends on the drive itself: it leaves this request, the day screen takes it once its sheet is ready. */
export type StartMode = "road" | "sim";

/** An old request must never open a drive by surprise. */
const VALID_MS = 15_000;
let request: { mode: StartMode; at: number } | null = null;

export function requestStart(mode: StartMode, now = Date.now()): void {
  request = { mode, at: now };
}

export function takeStart(now = Date.now()): StartMode | null {
  const asked = request;
  request = null;
  return asked && now - asked.at <= VALID_MS ? asked.mode : null;
}
