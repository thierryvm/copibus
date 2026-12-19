import type { OcrEngineError } from "./ocr.ts";

/**
 * What the driver reads when the reading fails. Only a failure while reading a
 * picture can come from the photos: the other messages never mention them.
 */
export function failureMessage(
  failure: { engine?: OcrEngineError["reason"]; picture?: number; total?: number },
  mode: "week" | "planning" | "farde",
): string {
  const what = mode === "farde" ? "photo" : "capture";
  const several = (failure.total ?? 0) > 1;
  switch (failure.engine) {
    case "offline":
      return "Pas de réseau pour télécharger le moteur de lecture (environ 5 Mo, une seule fois). Connecte-toi, en wifi de préférence, puis relance.";
    case "slow":
      return "Le réseau est trop lent pour télécharger le moteur de lecture (environ 5 Mo, une seule fois). Réessaie en wifi ; ensuite, la lecture marche même sans réseau.";
    case "blocked":
      return "Ce téléphone a refusé de lancer le moteur de lecture : ça vient de Copibus, pas de tes photos. Ferme complètement Copibus et rouvre-le pour prendre la dernière version, puis relance.";
    case "start":
      return "Le moteur de lecture n'a pas démarré. Ferme complètement Copibus, rouvre-le et relance ; tes photos n'y sont pour rien.";
    case "read":
      return several
        ? `Le téléphone a calé pendant la lecture (${what} ${failure.picture ?? "?"} sur ${failure.total}), sans doute à court de mémoire. Ferme les autres apps et relance ; si ça recommence, lis les ${what}s par petits paquets.`
        : `Le téléphone a calé pendant la lecture, sans doute à court de mémoire. Ferme les autres apps et relance.`;
    default:
      if (mode === "farde") return "Copibus n'a trouvé aucune course sur cette photo. Reprends la page du tableau des courses, bien à plat, nette et en entier.";
      if (mode === "week")
        return "Je n'ai reconnu aucun jour. Vérifie que la capture montre bien la liste « Mon planning » (jours, numéros de service et heures), puis réessaie. Tu peux aussi saisir ta semaine à la main.";
      return "Copibus n'a trouvé aucune tâche. Ce sont bien des captures de « Mon planning » ouvert sur un jour (la liste des tâches), nettes et dans l'ordre ?";
  }
}
