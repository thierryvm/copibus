# 0018 — Sauvegarde chiffrée des réglages dans le compte

- **Date :** 2026-12-21
- **Statut :** acceptée (Thierry, 21/12 : « il faut que l'utilisateur retrouve l'application telle qu'elle était quand on l'a configurée », après avoir vu qu'enlever l'icône de la PWA iPhone efface tout)
- **Vérification de phase 0 :** hors liste (suite de l'ADR 0014)

## Question

Sur iPhone, une PWA installée a son propre stockage : supprimer l'icône efface réglages, voix, code Charline, services importés, planning, heures. Comment tout retrouver après réinstallation, sans que le serveur puisse lire ces données ?

## Décision

1. **Une copie chiffrée dans le compte** : table `backups`, une ligne par chauffeur (`blob` jsonb opaque, ≤ 3 Mo). RLS : chacun sa ligne ; même règle « double authentification exigée » que le coffre. Plan gratuit Supabase, rien de payant.
2. **Chiffrement de bout en bout.** Une clé AES-GCM 256 de sauvegarde, tirée au hasard, **enveloppée par la clé de données du coffre** (donc par la phrase du coffre ou le code de secours). Le contenu est compressé (gzip) puis chiffré ; chaque bloc est lié à son rôle par les données additionnelles AES-GCM. Le serveur et le dépôt ne voient qu'un blob.
3. **Synchronisation sans taper la phrase à chaque fois.** Chaque téléphone garde la clé de sauvegarde en **CryptoKey non extractible dans IndexedDB**, liée au compte. Elle n'ouvre que la sauvegarde, jamais le coffre. Réinstaller l'app efface cette clé : retrouver la sauvegarde demande la phrase du coffre (ou le code de secours). C'est voulu.
4. **Ce qui est sauvegardé** (liste blanche dans `backupSnapshot.ts`) : réglages (arrêts annoncés, préparation auto, dépôt, voix, vitesse, volume d'Ève, code voix du propriétaire, présence d'Ève, thème carte), services importés et mises à jour, versions et services choisis par jour, planning et son historique, heures, corrections, étapes du guide, dernière course libre. **Pas** : la session, le coffre (il a déjà sa copie), les jours préparés hors ligne et autres caches reconstructibles, la copie « annuler le scan ».
5. **Fusion clé par clé, la plus récente gagne.** Chaque clé porte l'heure de son dernier changement sur le téléphone qui l'a faite. Deux téléphones ne s'écrasent donc pas : on garde la valeur la plus récente de chaque clé. Une écriture n'est acceptée que si la ligne n'a pas changé depuis la dernière lecture (`updated_at`) ; sinon on relit, on fusionne, on recommence.
6. **Déclenchement** : au lancement (après 4 s), toutes les 2 minutes écran allumé, et quand l'app part en arrière-plan. Écran « Mon compte › Sauvegarde » : activer (phrase du coffre), retrouver (après réinstallation), sauvegarder maintenant, arrêter (efface la copie du compte).
7. **`navigator.storage.persist()`** demandé au démarrage : le navigateur évite de purger le stockage en cas de manque de place. Ça ne protège pas d'une suppression de l'icône : la sauvegarde du compte est le vrai filet.

## Révision du 2026-12-21 (soir, après l'audit)

1. **Le coffre peut changer.** Effacer puis recréer le coffre (ou garder celui du téléphone quand il y en a deux) laissait la sauvegarde fermée par l'ancien : elle semblait active, mais devenait illisible après une réinstallation. La ligne porte maintenant l'identifiant (aléatoire) du coffre qui l'ouvre. À chaque ouverture du coffre, Copibus contrôle qu'il rouvre la sauvegarde ; sinon il la referme avec une nouvelle clé, une fois le coffre bien copié dans le compte. La carte dit « à vérifier » ou « à réparer » tant que ce n'est pas sûr, et « Moi » le signale.
2. **Services scannés : une entrée par version** (`backupDuties.ts`) au lieu d'un seul bloc. Un scan sur un nouveau téléphone s'ajoute aux autres. Deux scans de la même feuille : le plus récent reste, l'autre part dans l'historique.
3. **Les suppressions suivent** : une clé effacée laisse une marque datée. Garde-fous : aucune marque pendant « Retrouver », ni si tout le stockage a disparu d'un coup, ni avec le suivi d'un autre compte ; un fichier de services abîmé n'est pas pris pour une suppression.
4. **Format 2.** Les copies au format 1 sont lues et converties. Une ancienne version de l'app refuse le format 2 au lieu de l'écraser.

## Révision du 2026-12-26 : plusieurs appareils

Thierry a ouvert Copibus sur son PC et n'y a rien trouvé : la récupération existait, mais rien ne la montrait.

1. **« Tes données t'attendent »** s'affiche dans Aujourd'hui, Semaine et Moi dès que le compte est ouvert sur un appareil sans clé. Sur un appareil neuf et déconnecté, une carte propose de se connecter. La phrase du coffre reste demandée **une fois par appareil** : s'en passer rendrait les données lisibles par le serveur.
2. **Suivi entre appareils** : une synchronisation aussi au retour dans l'app et au retour du réseau. Les écrans ouverts relisent les données reçues, jamais pendant la conduite (un service changé ailleurs ne doit pas fermer le guidage).
3. **Premier « Retrouver »** : sur un appareil jamais synchronisé, une valeur déjà présente n'a pas de date connue. Le compte gagne ; avant, un vieux reste du PC pouvait écraser la valeur du téléphone. Les feuilles scannées gardent leur règle (elles s'ajoutent).
4. **« Se déconnecter et tout effacer ici »** pour un ordinateur prêté : rien n'est effacé tant que le compte n'a pas confirmé qu'il a les mêmes codes et les mêmes données.

5. **Les trajets GPS enregistrés entrent dans la sauvegarde** (demande de Thierry ; révise l'ADR 0017), une entrée par trajet (`backupTrips.ts`) : ceux du PC s'ajoutent à ceux du téléphone, et une suppression suit. Même chiffrement ; le serveur ne lit aucune adresse. Les dernières destinations restent sur l'appareil. Quelques centaines d'octets par trajet avant compression : rien à payer.
6. **Un changement part tout de suite** (essai de Thierry : un réglage décoché sur le PC restait coché sur l'iPhone, l'envoi et la réception attendaient chacun jusqu'à 2 minutes). Hors conduite, un toucher qui change une valeur l'envoie 1,5 s après ; l'app ouverte demande toutes les 15 s la seule date de la copie du compte, et ne télécharge la copie que si elle a changé.

## Limites et risque résiduel

- Pas de copie précédente côté serveur : une suppression confirmée est définitive.
- Tant que le coffre n'a pas été recréé après un effacement, la sauvegarde n'est rouvrable que depuis ce téléphone (dit avant d'effacer et sur la carte).

- Il faut un **compte** et un **coffre** (sa phrase protège aussi la sauvegarde). Phrase et code de secours perdus : sauvegarde illisible, par construction.
- Sur un ordinateur prêté, la phrase du coffre est tapée sur une machine qu'on ne contrôle pas : un logiciel espion pourrait la lire.
- Deux téléphones avec des horloges très décalées peuvent départager une clé du mauvais côté.
- Quelqu'un qui tient le téléphone **déverrouillé** avec l'app ouverte peut déclencher une synchronisation, pas lire le coffre.
- Taille : au-delà de 2 Mo de données sauvegardées, la copie est refusée (message dans l'écran).

## Tests

- `backupSync.test.ts` : coffre recréé, scan avant « Retrouver », suppressions sur deux téléphones, ancien format, stockage perdu, autre compte.
- 8 tests unitaires (`backup.test.ts`) : liste blanche, horodatage, fusion, restauration sur téléphone vide, chiffrement (rien de lisible dans la ligne, mauvaise clé et bloc échangé refusés).
- `supabase/tests/backups_rls.test.sql` : 10 contrôles (propre ligne, refus pour autrui, objet JSON seulement, aal1/aal2, `anon` sans accès), rejoués sur un PostgreSQL 16 local avec les deux migrations ; non rejoués sur la pile Supabase complète ni sur le projet cloud (en pause).
