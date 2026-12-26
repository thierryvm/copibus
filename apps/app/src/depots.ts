/**
 * The operator's depots. Only those with services and a known position can be
 * chosen; the others are listed so the choice is ready when their sheets come.
 */
export const DEPOT_LIST: readonly { id: string; name: string; address: string; ready: boolean }[] = [
  { id: "Banneux", name: "Banneux", address: "Place du Village 9, 4141 Louveigné", ready: true },
  { id: "Sprimont", name: "Sprimont (Florzé)", address: "Autobus Liégeois, Grand'Route 77, 4140 Sprimont", ready: true },
  { id: "Comblain", name: "Comblain-au-Pont", address: "Autobus Liégeois (ex-TCM), Rue du Vicinal 20, 4170 Comblain-au-Pont (à vérifier)", ready: false },
  { id: "Flemalle", name: "Flémalle", address: "Eurobussing Wallonie, Chemin des Moissons 11, 4400 Flémalle (à vérifier)", ready: false },
];
