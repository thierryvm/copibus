/**
 * The words of the guide in Moi. Keep it in step with the app: a change a driver
 * can see gets its line here, in the same pull request (Thierry, 13/12 and 22/12/2026).
 * Button names between « » are the ones on screen: Guide.test.ts checks that they exist.
 */
export interface GuideStep {
  /** Stable id: the "done" tick is remembered under it. */
  readonly id: string;
  readonly title: string;
  /** What to do, in plain words, one short paragraph per line. */
  readonly lines: readonly string[];
  /** Where to do it in the app. */
  readonly go?: { readonly href: string; readonly label: string };
}

export interface GuideGroup {
  readonly id: string;
  readonly title: string;
  /** Things to do once are numbered and can be ticked; the rest is looked up when needed. */
  readonly once: boolean;
  readonly steps: readonly GuideStep[];
}

const START: readonly GuideStep[] = [
  {
    id: "install",
    title: "Mettre Copibus sur l'écran d'accueil",
    lines: [
      "iPhone (Safari) : bouton Partager, puis « Sur l'écran d'accueil ».",
      "Android (Chrome) : menu ⋮ en haut à droite, puis « Installer l'application » ou « Ajouter à l'écran d'accueil ».",
      "Ouvre ensuite toujours Copibus depuis cette icône : c'est là que tes données sont gardées.",
    ],
  },
  {
    id: "depot",
    title: "Choisir ton dépôt",
    lines: ["Copibus te le demande à la première ouverture. Pour en changer : dans Moi, « Mon dépôt », « Je pars du dépôt de… »."],
    go: { href: "#/me?s=depot", label: "Choisir mon dépôt" },
  },
  {
    id: "planning",
    title: "Charger ton planning de la semaine",
    lines: [
      "Dans l'appli Keolis, ouvre « Mon planning » (la liste des jours) et fais une capture d'écran.",
      "Dans Scanner, onglet « Ma semaine », touche « Choisir mes captures ». Vérifie chaque jour, puis « C'est bon, enregistrer ».",
      "Pas de capture ? « Ou saisir ma semaine à la main », au même endroit.",
      "Refais-le dès que ton planning change : l'ancien reste dans l'historique.",
    ],
    go: { href: "#/scan", label: "Aller au Scanner" },
  },
  {
    id: "versions",
    title: "Vérifier que chaque service est connu",
    lines: [
      "Dans Semaine, chaque jour dit où il en est. « Prêt » : rien à faire. « Version manquante » : Copibus n'a pas encore la feuille de ce service pour ce type de jour.",
      "À minuit, Aujourd'hui et Semaine passent au nouveau jour. Si tu roules encore, ou si ton service finit après minuit, Copibus garde le jour de ton service.",
      "Copibus ne devine jamais une version : scanne la feuille (étape suivante) et suis le papier en attendant.",
    ],
    go: { href: "#/week", label: "Aller à Semaine" },
  },
  {
    id: "scanner",
    title: "Ajouter une feuille de service qui manque",
    lines: [
      "Dans Scanner, onglet « Feuille de farde », photographie la page du tableau des courses, bien à plat, puis « Choisir mes photos ».",
      "Copibus la lit sur ton téléphone et retrouve chaque course dans les horaires TEC.",
      "Le service est déjà connu mais ta lecture diffère ? Dans le doute, « Garder la version connue ». « C'est une mise à jour » seulement si ta feuille a vraiment changé.",
      "Ce qui diffère est en ambre. Touche « Corriger » sous la ligne, puis enregistre la version.",
    ],
    go: { href: "#/scan", label: "Aller au Scanner" },
  },
  {
    id: "voice",
    title: "Choisir la voix d'Ève et son volume",
    lines: [
      "Dans Moi, « Ève, la voix et l'écran » : choisis « Voix d'Ève ». Une voix naturelle se télécharge une seule fois, en wifi de préférence, et marche ensuite sans réseau.",
      "« Volume d'Ève » : Normal, Fort ou Très fort. Copibus garde ton choix. Il s'ajoute aux boutons de son du téléphone et n'agit pas sur la voix de base du téléphone.",
      "« Annoncer chaque arrêt » : sinon, Ève dit seulement les étapes, les virages et le terminus.",
    ],
    go: { href: "#/me?s=voix", label: "Régler la voix" },
  },
  {
    id: "backup",
    title: "Mettre tes réglages à l'abri",
    lines: [
      "Si tu supprimes l'app, le téléphone efface tout ce qu'elle garde. Pour tout retrouver : crée ton compte, puis ton coffre (Moi, « Mon coffre »), et touche « Activer la sauvegarde » dans « Mon compte ».",
      "Garde la phrase du coffre et le code de secours sur papier, chez toi : sans l'un des deux, personne ne peut rouvrir la sauvegarde.",
      "Sur un autre téléphone, un ordinateur ou après une réinstallation : connecte-toi, puis « Retrouver mes données » avec la phrase du coffre, une seule fois par appareil. Tes trajets GPS enregistrés reviennent aussi, pas tes dernières destinations.",
      "Ensuite, tes appareils se suivent : ce que tu changes sur l'un arrive sur l'autre en moins d'une minute si Copibus y est ouvert, sinon à son ouverture. Il faut du réseau, et rien ne bouge pendant la conduite.",
      "Sur l'ordinateur de quelqu'un d'autre, termine par « Se déconnecter et tout effacer ici » dans « Mon compte ».",
      "La sauvegarde part toute seule. « Sauvegarder maintenant » te répond avec l'heure : sauvegardé, ou déjà à jour s'il n'y a rien de nouveau.",
      "Changer le mot de passe déconnecte tes autres appareils : reconnecte-toi sur chacun, la sauvegarde repart toute seule. Une mise à jour, elle, ne te déconnecte pas.",
    ],
    go: { href: "#/account", label: "Ouvrir Mon compte" },
  },
];

const DRIVE: readonly GuideStep[] = [
  {
    id: "drive",
    title: "Lancer le guidage",
    lines: [
      "Dans Aujourd'hui, touche « C'est parti » : la prochaine étape en grand, la carte qui suit le bus, et Ève qui annonce virages, départs, correspondances et terminus.",
      "En haut : ta ligne, ta destination, ton avance ou ton retard. Le prochain virage s'affiche au-dessus de la carte.",
      "En bas : « Menu », « Suivant » et le son. Dans le menu, « Fermer le menu » ou le retour du téléphone te ramènent à la conduite. Pour quitter la conduite : la flèche en haut à gauche. L'écran reste allumé tout seul ; branche le téléphone.",
      "Si un gros bouton « Garder l'écran allumé » apparaît au-dessus de la carte, touche-le à l'arrêt : l'iPhone attend un toucher quand l'app s'est rouverte toute seule. Pour l'avoir aussi hors conduite : Moi, « Ève, la voix et l'écran », tout en bas.",
      "Règle et regarde à l'arrêt. En roulant, laisse parler Ève.",
    ],
    go: { href: "#/today", label: "Aller à Aujourd'hui" },
  },
  {
    id: "ahead",
    title: "Regarder plus loin, puis revenir à ta place",
    lines: [
      "Voir les étapes suivantes : « Suivant », autant de fois que tu veux (le bouton passe à droite, à la place du son). La carte montre leur tracé et leurs arrêts.",
      "Revenir à ta place : « Reprendre », au milieu. Ou à tout moment, « Menu », puis « Revenir à l'étape en cours ». Sous le bouton, tu lis où il te ramène.",
      "Tant que « Tu regardes une autre étape » est affiché, Ève ne guide plus. Si tu oublies de revenir, elle reprend toute seule quand tu roules sur ta course, après une quinzaine de secondes.",
      "Voir les arrêts plus loin sans quitter ta course : fais glisser la carte et touche un arrêt pour lire son nom et son heure, et le voir en photo avec « Voir l'arrêt (Street View) » (à l'arrêt, pas en roulant). Ève continue de te guider. Pour revenir : « Recentrer ».",
      "En pause ou au terminus, « Suivant » passe pour de bon à la course d'après. « Revenir à l'étape en cours » te ramène à la pause.",
      "Toute la journée d'un coup : la liste « étape par étape » dans Aujourd'hui, à regarder avant de partir.",
    ],
    go: { href: "#/today", label: "Voir ma journée" },
  },
  {
    id: "terminus",
    title: "Au terminus : la pause et la course suivante",
    lines: [
      "Dans les dernières minutes, l'écran affiche la pause qu'il te restera, avance ou retard compris. Ève la dit tout près du terminus, dans les 600 derniers mètres et hors des virages, puis la confirme quand le bus est arrêté.",
      "Le tracé et les virages restent affichés jusqu'à l'arrêt du bus, même en retard. L'écran passe à la pause environ 5 secondes après l'arrêt au poteau, ou 30 secondes si tu te gares juste avant.",
      "À l'arrêt, l'heure du départ et ton arrêt sont en grand. Ève n'écrit que ce qui manque : la course, la girouette, le changement de quai, les pièges. Sa voix, elle, dit tout.",
      "La course suivante arrive toute seule. Si l'écran ne bouge pas alors que tu es au terminus, touche « Suivant ».",
      "Touché trop tôt ? « Menu », puis « Revenir à l'étape en cours ».",
      "Ève te rappelle le départ 5 minutes, puis 2 minutes avant.",
    ],
  },
  {
    id: "connections",
    title: "Correspondances et déviations",
    lines: [
      "Quand une correspondance approche, Copibus dit qui attend qui et montre le bus du collègue quand le TEC donne sa position.",
      "Copibus suit le voyage écrit sur ta feuille, jamais un autre bus de la même ligne. Sans position en direct, il te donne l'heure de la feuille et te dit de vérifier.",
      "Si le TEC annonce une déviation ou des travaux sur ta course, Ève te prévient. Dans la zone, suis les panneaux : elle se tait sur les virages et reprend après.",
    ],
  },
  {
    id: "ask",
    title: "Demander à Ève où en est ta correspondance",
    lines: [
      "En conduite, touche « Demander à Ève », juste sous le prochain arrêt (à droite de la carte si le téléphone est couché). Elle dit dans combien de temps le bus du collègue arrive, dans combien de temps toi tu y es, et si tu devras l'attendre. Puis ton avance ou ton retard.",
      "Sans correspondance proche, elle dit ton prochain arrêt ou ton prochain départ. Si un virage arrive, la réponse s'écrit tout de suite et la voix attend.",
      "Hors conduite, touche Ève au milieu de la barre du bas. Elle ne parle que si tu lui demandes, ou si une correspondance est proche. Touche une question, ou « Autres questions » pour voir les autres.",
      "Pour lui parler, touche « Installer le micro d'Ève » (une seule fois, en wifi de préférence), puis « Parler à Ève », et dis par exemple « Je travaille demain ? ». Ta voix reste sur le téléphone. Tu peux aussi écrire ta question.",
      "Tu peux nommer un jour ou un service : combien de pauses j'ai dimanche, sur le 201. Un jour de repos, elle répond pour ton prochain service. S'il lui manque la feuille ou le planning de ce jour, elle le dit.",
      "Un collègue sans Copibus attend sa correspondance ? Touche « Un collègue attend », puis sa ligne, puis la ligne qu'il attend. Ou dis-le : mon collègue de la 362 attend la 727. Ève dit où est le bus, et ne dit « déjà passée » que si elle l'a vu après l'arrêt.",
      "L'iPhone redemande l'accès au micro quand tu rouvres Copibus : c'est lui qui décide. Accepte, ou écris ta question.",
      "Si elle ne comprend pas, elle le dit : elle n'invente jamais une réponse.",
    ],
  },
  {
    id: "buses",
    title: "Voir les autres bus sur la carte",
    lines: [
      "En conduite, avec du réseau, les bus en route des lignes 64, 65, 265, 362, 389, 465, 165 et 727 apparaissent avec leur numéro. La flèche montre leur direction. Ta correspondance est en orange, et le haut de la carte dit si elle est devant ou derrière toi, et à quelle distance à vol d'oiseau.",
      "Les positions viennent du TEC et changent environ toutes les 30 secondes : un bus avance par petits sauts, et peut être un peu plus loin que son badge.",
      "Pour les enlever : « Menu », puis « Cacher les autres bus ». Pour les remettre : « Montrer les autres bus en direct ».",
    ],
  },
  {
    id: "speed",
    title: "La limitation de vitesse sur la carte",
    lines: [
      "Le rond en bas à gauche de la carte montre la limitation de la route où tu roules, pour un bus : 75 là où le panneau dit 90. Le panneau est alors écrit en dessous.",
      "C'est à titre indicatif : elle vient d'une carte libre et peut être fausse, dépassée ou changer avec les heures d'école et les travaux. Seul le panneau sur la route compte.",
      "Un « ? » gris : la carte ne connaît pas cette limitation. Copibus ne devine pas.",
      "Fausse ou inconnue ? Touche le rond une fois en passant le panneau : « Noté ». Un second appui l'annule. À l'arrêt, touche « vitesses à corriger » et choisis le bon panneau. Il vaut jusqu'au prochain changement de limitation, dans ce sens, sur toutes tes courses.",
      "Tu les retrouves dans Moi, « Vitesses corrigées ».",
    ],
    go: { href: "#/me?s=donnees", label: "Voir mes vitesses corrigées" },
  },
  {
    id: "interrupted",
    title: "Après un appel ou une app fermée",
    lines: [
      "Rouvre Copibus : moins de 30 minutes après, le guidage revient tout seul. Sinon, touche « Reprendre la conduite » dans Aujourd'hui.",
      "Si Ève reste muette, touche « Remettre la voix d'Ève » : l'iPhone demande ce toucher.",
      "« Signal GPS incertain » : Ève préfère se taire que se tromper. Elle reprend dès que la position est bonne.",
    ],
  },
  {
    id: "prepare",
    title: "Rouler sans réseau",
    lines: [
      "Dès que tu ouvres un jour avec du réseau, Copibus garde sa carte, ses tracés et la voix (réglage « Préparer tout seul »). Le mieux : en wifi, avant de partir.",
      "Pour le faire toi-même : « Préparer ma journée », dans Aujourd'hui, avant de partir.",
    ],
    go: { href: "#/me?s=horsligne", label: "Voir les journées prêtes" },
  },
];

const CHANGE: readonly GuideStep[] = [
  {
    id: "course",
    title: "On t'a changé de service",
    lines: [
      "Dans Aujourd'hui ou dans le menu de conduite : « Rouler une autre course ».",
      "Le plus rapide : tape le code véhicule du PFE, puis « Guider ce véhicule à partir de maintenant ». Sinon, choisis une ligne et une heure.",
      "Ton planning ne change pas.",
    ],
    go: { href: "#/course", label: "Rouler une autre course" },
  },
  {
    id: "gps",
    title: "Aller à une adresse (GPS pour bus)",
    lines: [
      "Dans Aujourd'hui, « Aller à une adresse » : tape une rue, une gare ou un arrêt, « Chercher », puis « Guider ». « Simuler » montre la route avant.",
      "L'itinéraire est calculé pour un bus de 12 m, et recalculé si tu en sors. Vérifie toujours les panneaux : la carte peut ignorer un chantier.",
      "Plusieurs arrêts : « Ajouter une étape ». Tu peux enregistrer le trajet pour le relancer plus tard. Il faut du réseau pour chercher et calculer.",
      "Sorti du trajet sans réseau ? Copibus te le dit : rejoins le trajet prévu, il réessaie tout seul. « Retour » ou « Fin » demandent d'abord si tu veux arrêter le guidage.",
    ],
    go: { href: "#/gps", label: "Aller à une adresse" },
  },
  {
    id: "day",
    title: "Changer le service ou la version d'un jour",
    lines: [
      "Dans Semaine, touche le jour, choisis le service, puis « Valider ». « Annuler » remet le jour comme avant. Copibus prend seul la version de ce type de jour.",
      "Ta feuille dit autre chose ? Au même endroit : « Forcer une version (d'après ta feuille) ». « Auto » revient au choix normal.",
    ],
    go: { href: "#/week", label: "Aller à Semaine" },
  },
  {
    id: "fix",
    title: "Corriger une girouette, un quai, une consigne",
    lines: [
      "Dans Aujourd'hui, ouvre l'étape et touche « Une erreur ? Corriger cette étape ». Ève lira ta note chaque fois que cette version revient.",
      "Les heures et les arrêts restent ceux du TEC. Une feuille scannée se refait dans Scanner.",
    ],
    go: { href: "#/today", label: "Aller à Aujourd'hui" },
  },
  {
    id: "discover",
    title: "Découvrir un service avant de le faire",
    lines: [
      "Dans Semaine, « Visionner un parcours » : n'importe quel service et sa version (semaine, mercredi, samedi, vacances…), quel que soit le jour.",
      "« Visionner le parcours » fait rouler le bus tout seul, à vide compris, et Ève annonce tout comme en vrai. En bas : pause, vitesse (touche le ×) et « Arrêter ».",
      "Ton planning ne change pas : tu peux le montrer à un collègue.",
    ],
    go: { href: "#/discover", label: "Visionner un parcours" },
  },
];

const CARE: readonly GuideStep[] = [
  {
    id: "update",
    title: "Mettre Copibus à jour",
    lines: [
      "Un chiffre sur l'onglet Moi veut dire qu'il y a quelque chose à faire : regarde « À faire », tout en haut de Moi.",
      "Pour vérifier toi-même : Moi, « À propos », « Chercher une mise à jour ». Ta version y est écrite, avec sa date.",
      "Copibus ne se met jamais à jour pendant que tu conduis : fais-le en pause, hors du mode conduite.",
    ],
    go: { href: "#/me?s=apropos", label: "Chercher une mise à jour" },
  },
  {
    id: "hours",
    title: "Suivre tes heures prestées",
    lines: [
      "Dans Moi, « Mes heures » : le total du mois et de chaque semaine, dimanches et jours fériés à part.",
      "Un jour « à compléter » ? Touche « Ajouter » et recopie TTE et TD depuis la Synthèse de Mon planning.",
      "C'est un repère à comparer avec ta fiche de paie, pas un document officiel.",
    ],
    go: { href: "#/me?s=heures", label: "Voir mes heures" },
  },
  {
    id: "calendar",
    title: "Mettre tes services dans l'agenda du téléphone",
    lines: [
      "Dans Moi, « Mes données », « Mettre dans mon agenda ». Sur iPhone, touche ensuite « Tout ajouter ».",
      "Refais-le après chaque nouveau planning.",
    ],
    go: { href: "#/me?s=donnees", label: "Ouvrir Mes données" },
  },
  {
    id: "history",
    title: "Garder une preuve de tes plannings",
    lines: [
      "Dans Moi, « Mes données » : « Voir l'historique » montre chaque planning reçu, même remplacé. « Exporter (tableur) » en fait un fichier à ranger dans Fichiers ou Drive.",
      "Sur l'ordinateur, « Reprendre un fichier d'historique » pour le retrouver là aussi.",
    ],
    go: { href: "#/me?s=donnees", label: "Ouvrir Mes données" },
  },
  {
    id: "vault",
    title: "Ranger tes codes",
    lines: [
      "Dans Moi, « Mon coffre » : matricule, PIN de la carte verte, code de la pompe. Tout est chiffré avec une phrase que toi seul connais.",
      "Connecté à ton compte, le bas de l'écran confirme que la copie est à jour. Un code effacé par erreur ? « Codes effacés ou modifiés », puis « Remettre ».",
      "Sans compte, touche « Garder une copie en fichier » et range ce fichier hors du téléphone. Pour le retrouver après une réinstallation : « Mon coffre », « Reprendre un fichier ».",
      "Une phrase oubliée s'ouvre avec le code de secours. Si tu perds les deux, personne ne peut rouvrir le coffre : garde-les sur papier, chez toi.",
    ],
    go: { href: "#/vault", label: "Ouvrir Mon coffre" },
  },
];

export const GUIDE: readonly GuideGroup[] = [
  { id: "start", title: "Pour démarrer, une seule fois", once: true, steps: START },
  { id: "drive", title: "En conduite", once: false, steps: DRIVE },
  { id: "change", title: "Quand ça change", once: false, steps: CHANGE },
  { id: "care", title: "Le reste, au calme", once: false, steps: CARE },
];
