# 0012 — Envoi des rappels par le serveur (pg_cron + Edge Function)

- **Date :** 2026-12-01
- **Statut :** acceptée
- **Vérification de phase 0 :** 11 (notifications, voir `docs/PRD-v2.md` §9). Complète l'ADR 0010, qui testait l'envoi depuis le PC.

## Question

Le chemin prévu en production (une tâche planifiée dans la base, qui appelle une Edge Function, qui envoie le Web Push à Apple) livre-t-il un rappel à l'heure, sur l'iPhone, app fermée ?

## Ce qui a été testé

- Supabase **local** (CLI 2.109.1, Docker), sondes dans `spikes/push-server/` :
  - `setup.sql` : schéma `spike_push` (tables `subscription` et `reminder`), tâche `pg_cron` toutes les 10 s qui appelle la fonction avec `pg_net` ;
  - `function/index.ts` : Edge Function `spike-push` (bibliothèque `web-push` 3.6.7), qui lit le rappel, envoie le push et écrit les horodatages ;
  - `run.ps1` : démarrage avec les clés VAPID du coffre DevContext, création des rappels, rapport des délais.
- Le même abonnement push que l'ADR 0010 (iPhone 14, banc installé sur l'écran d'accueil), lu depuis un fichier jamais versionné ni affiché.
- Le 01/12/2026, deux rappels programmés à la minute pleine.

## Résultats

### Vérifié

| Rappel | Apple | Retard de pg_cron | Base → fonction | Aller-retour Apple | Total | iPhone |
|---|---|---|---|---|---|---|
| 1 « test serveur » | 201 | (rejoué à la main, non significatif) | 0,02 s | 0,46 s | — | reçu |
| 2 « test serveur 2 » | 201 | 3,21 s | 0,01 s | 0,54 s | 3,77 s | reçu |
| 3 « test securite » (02/12, après la revue de sécurité) | 201 | 3,07 s | 0,05 s | 1,55 s | 4,70 s | envoyé |

Sortie de `run.ps1 report` (heures de Bruxelles, horloge du PC) :

```text
2|test serveur 2|201|21:32:00|3.21|0.01|0.54|3.77|
1|test serveur|201|21:23:00|433.10|0.02|0.46|433.58|
```

- Le retard de pg_cron vient de l'intervalle de 10 s : un rappel attend jusqu'au prochain passage (0 à 10 s ; 9,46 s mesuré lors d'un essai précédent, 3,21 s ici).
- Le testeur a confirmé la réception des deux notifications sur l'iPhone.
- La fonction ne renvoie que le code d'Apple, jamais l'adresse de l'abonnement.

### Observé en chemin

- **Horloge :** le PC avance d'environ 30 s (`w32tm`, voir ADR 0010) et les conteneurs Docker héritent de cette avance. Les heures du tableau sont donc celles du PC.
- **En-tête Date d'Apple :** absent de la réponse (`push_date` vide). On ne peut pas mesurer le décalage d'horloge grâce à Apple.
- **Connexion directe à Postgres depuis la fonction** (`npm:postgres`) : échec (nom d'hôte non résolu par Deno, puis blocage). Le client `supabase-js` avec la clé de service, à travers l'API, fonctionne. Il a fallu exposer le schéma `spike_push` à l'API (`supabase/config.toml`), avec des droits pour `service_role` seulement (RLS activée sans politique, `anon` et `authenticated` révoqués).
- **Rechargement du code :** le runtime local garde l'ancienne version de la fonction ; un redémarrage de Supabase est nécessaire après une modification.

## Décision

1. **Le chemin pg_cron → pg_net → Edge Function → Web Push est retenu** pour les rappels sur l'iPhone. Il livre le rappel en moins de 4 s, plus l'attente du passage de la tâche.
2. **Intervalle de la tâche :** 10 s suffisent pour un rappel de reprise de service. Pour arriver à l'heure, l'app programme le rappel quelques minutes avant l'heure de reprise (réglable par le chauffeur), pas à la seconde près.
3. **Accès à la base :** la fonction passe par l'API avec la clé de service, pas par une connexion Postgres directe. Les tables des rappels n'ont aucun accès client direct.
4. **Sécurité en production** (le spike est local et n'est pas déployable tel quel) :
   - la tâche appelle la fonction avec un secret dédié, rangé dans le coffre (Vault Supabase), jamais avec la clé `service_role` (PRD §6.6) ; la fonction refuse tout appel sans ce secret, comparé en temps constant ; `verify_jwt` reste activé en production ;
   - chaque rappel est « réservé » de façon atomique avant l'envoi (une seule fonction peut le prendre), pour éviter les doublons ;
   - la base ne garde que des abonnements de services push connus (Apple, Google FCM, Mozilla), en `https` et sur le port par défaut, vérifiés dès l'abonnement et de nouveau avant l'envoi ;
   - le secret lu dans le coffre passe dans les tables internes de `pg_net` (`net.http_request_queue`, `net._http_response`) : le schéma `net` ne doit jamais être exposé à l'API ;
   - abonnements protégés par RLS (chaque chauffeur ne voit que les siens) et limite de débit sur l'inscription ;
   - tables des rappels dans un schéma privé, atteint seulement par des fonctions RPC `security definer` à droits minimaux, plutôt qu'exposé à l'API comme dans le spike ;
   - rotation possible des clés VAPID (elle oblige à réabonner les appareils) et conservation courte des horodatages d'envoi ;
   - versions des dépendances de la fonction figées (`deno.lock`) ;
   - la clé de service et les clés VAPID restent des secrets du serveur, jamais dans le dépôt ;
   - l'abonnement d'un chauffeur est une donnée personnelle : pas dans les logs, supprimé quand il se désabonne ou quand Apple répond 404/410. Pour le spike, le fichier d'abonnement de test est rangé dans iCloud Drive, hors du dépôt ; il ne sert qu'à ce banc.
   - Dans le spike, deux garde-fous remplacent `verify_jwt` : la fonction refuse de tourner hors de la pile locale, et `run.ps1 start` crée un nouveau secret aléatoire à chaque démarrage. Vérifié le 02/12/2026 : un appel sans secret reçoit 401.
5. **Horloge :** le serveur cloud est synchronisé NTP (Supabase hébergé). Le décalage de 30 s du PC de test ne concerne que les essais locaux. La décision 5 de l'ADR 0010 est tenue par ce choix.

## Conséquences

- Le PRD n'a pas à changer : il prévoyait déjà ce chemin.
- À faire au MVP : renvoi limité en cas d'échec d'Apple, nettoyage des abonnements expirés, journal des envois sans donnée personnelle, test sur le projet cloud (pilote).
- Reste de la vérification 11 (voir ADR 0010) : autres modes Concentration, Raccourci « Ouvrir les URL », Android plus tard.
