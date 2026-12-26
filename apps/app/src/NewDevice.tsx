import { BACKUP_CARE } from "./backupCareText.ts";
import { useBackupCare } from "./useBackupCare.ts";

/**
 * On top of the day screens of a device just signed in (test of 2026-12-26: on his PC the driver found an
 * empty app and nothing told him where his data was): « Retrouver ». Before that, see Welcome.tsx.
 */
export function NewDevice() {
  const care = useBackupCare();
  if (care === "restore")
    return (
      <a className="card me-link new-device" href="#/account">
        <span className="toggle-label">{BACKUP_CARE.restore.title}</span>
        <span className="toggle-help">{BACKUP_CARE.restore.help}</span>
      </a>
    );
  return null;
}
