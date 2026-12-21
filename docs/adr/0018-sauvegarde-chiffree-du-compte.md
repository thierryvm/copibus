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
4. **Ce qui est sauvegardé** (liste blanche dans `backupSnapshot.ts`) : réglages (arrêts annoncés, préparation auto, dépôt, voix, vitesse, code voix du propriétaire, présence d'Ève, thème carte), services importés et mises à jour, versions et services choisis par jour, planning et son historique, heures, corrections, étapes du guide, dernière course libre. **Pas** : la session, le coffre (il a déjà sa copie), les jours préparés hors ligne et autres caches reconstructibles, la copie « annuler le scan ».
5. **Fusion clé par clé, la plus récente gagne.** Chaque clé porte l'heure de son dernier changement sur le téléphone qui l'a faite. Deux téléphones ne s'écrasent donc pas : on garde la valeur la plus récente de chaque clé. Une écriture n'est acceptée que si la ligne n'a pas changé depuis la dernière lecture (`updated_at`) ; sinon on relit, on fusionne, on recommence.
6. **Déclenchement** : au lancement (après 4 s), toutes les 2 minutes écran allumé, et quand l'app part en arrière-plan. Écran « Mon compte › Sauvegarde » : activer (phrase du coffre), retrouver (après réinstallation), sauvegarder maintenant, arrêter (efface la copie du compte).
7. **`navigator.storage.persist()`** demandé au démarrage : le navigateur évite de purger le stockage en cas de manque de place. Ça ne protège pas d'une suppression de l'icône : la sauvegarde du compte est le vrai filet.

## Limites et risque résiduel

- Il faut un **compte** et un **coffre** (sa phrase protège aussi la sauvegarde). Phrase et code de secours perdus : sauvegarde illisible, par construction.
- Les **suppressions** ne se propagent pas (une clé effacée sur un téléphone peut revenir depuis l'autre). Acceptable pour des réglages ; à revoir si on sauvegarde des listes.
- Les écrans déjà ouverts ne se rafraîchissent pas seuls après une récupération : bouton « Recharger Copibus ».
- Deux téléphones avec des horloges très décalées peuvent départager une clé du mauvais côté.
- Quelqu'un qui tient le téléphone **déverrouillé** avec l'app ouverte peut déclencher une synchronisation, pas lire le coffre.
- Taille : au-delà de 2 Mo de données sauvegardées, la copie est refusée (message dans l'écran).

## Tests

- 8 tests unitaires (`backup.test.ts`) : liste blanche, horodatage, fusion, restauration sur téléphone vide, chiffrement (rien de lisible dans la ligne, mauvaise clé et bloc échangé refusés).
- `supabase/tests/backups_rls.test.sql` : 10 contrôles (propre ligne, refus pour autrui, objet JSON seulement, aal1/aal2, `anon` sans accès), rejoués sur un PostgreSQL 16 local avec les deux migrations ; non rejoués sur la pile Supabase complète ni sur le projet cloud (en pause).
