import type { BackupCare } from "./useBackupCare.ts";

/** What Moi and the day screens say about a backup that waits for the driver. */
export const BACKUP_CARE: Record<BackupCare, { title: string; help: string; short: string }> = {
  "sign-in": {
    title: "Reconnecte-toi à ton compte",
    help: "Cet appareil a été déconnecté : ta sauvegarde est en pause. Rien n'est perdu ici",
    short: "Déconnecté, sauvegarde en pause : touche ici",
  },
  restore: {
    title: "Tes données t'attendent",
    help: "Planning, services, heures et réglages sont dans ton compte. Touche ici, puis donne la phrase de ton coffre, une seule fois sur cet appareil",
    short: "Tes données t'attendent : touche ici",
  },
  mend: {
    title: "Ta sauvegarde a besoin de toi",
    help: "Touche ici pour la remettre en ordre",
    short: "Ta sauvegarde a besoin de toi : touche ici",
  },
};
