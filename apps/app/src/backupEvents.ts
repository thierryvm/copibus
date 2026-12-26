/** Sent to the page when what the driver has to do about the backup changed. */
export const BACKUP_CARE_EVENT = "copibus:backup-care";

export function announceCare(): void {
  window.dispatchEvent(new Event(BACKUP_CARE_EVENT));
}

export const isDriving = (): boolean => document.querySelector(".drive") !== null;

/** Values brought by another device that the open screens have not been told about yet. */
let untold = false;

/**
 * Tells the open screens to read the storage again after a round brought something from another device.
 * Never while the driving screen is open: a service changed elsewhere must not close the guidance. It
 * is then said at the first round after the drive.
 */
export function announcePulled(pulled: number, driving = isDriving): void {
  untold ||= pulled > 0;
  if (!untold || driving()) return;
  untold = false;
  // No key: the whole storage may have changed. The browser itself only tells the other tabs.
  window.dispatchEvent(new StorageEvent("storage", { key: null }));
}
