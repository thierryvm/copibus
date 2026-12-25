# 0014 — Comptes, coffre chiffré et page Vie privée

- **Date :** 2026-12-15
- **Statut :** acceptée (Thierry l'a demandé le 15/12 : « un système d'authentification moderne et sécurisé », passkeys, Google, e-mail avec mot de passe solide, double authentification, et un endroit pour son matricule, le PIN de la carte verte et le code de la pompe ; puis une page RGPD avec l'AI Act)
- **Vérification de phase 0 :** hors liste (M0 « Socle » du PRD : comptes, profil, politique de confidentialité)

## Question

Comment ouvrir des comptes Copibus modernes et sûrs, et où ranger des codes sensibles (PIN, code de pompe) sans que le serveur, le dépôt public ou un collègue puisse les lire ?

## Ce qui a été vérifié

Doc officielle Supabase lue le 15/12/2026 (outil de recherche de la doc Supabase) :

- **Passkeys :** pris en charge par Supabase Auth, encore **expérimental** (activation explicite côté client, `@supabase/supabase-js` ≥ 2.105 ; on prend 2.120.0). Connexion sans e-mail (identifiants découvrables). L'identifiant de la partie de confiance (`rp_id`) ne doit **jamais** changer une fois des passkeys créées.
- **Double authentification TOTP :** gratuite et activée sur tous les projets. Pas de codes de récupération chez Supabase : on conseille une passkey en plus.
- **Contrôle des mots de passe fuités (HaveIBeenPwned) :** réservé au plan Pro et au-dessus. Donc fait par l'app elle-même (API « range » de Pwned Passwords, k-anonymat : seuls 5 caractères de l'empreinte SHA-1 partent).
- **MFA par SMS :** payante (75 $/mois) : écartée.
- **Envoi d'e-mails :** le SMTP intégré de Supabase n'écrit qu'aux membres du projet (rien de nouveau, déjà au PRD D9).

AI Act : les obligations de transparence de l'article 50 s'appliquent depuis le 2 août 2026 (le report « Omnibus » ne touche que le haut risque). 50(1) : dire clairement à la personne qu'elle parle à une IA.

Tests faits dans un conteneur cloud, sur une pile Supabase locale (CLI 3.6.0, images Docker Hub) :

- Règles d'accès : `supabase/tests/accounts_vault_rls.test.sql`, **14/14** (pgTAP, lancé avec `psql` faute d'image `pg_prove` accessible). Même scénario rejoué avec `supabase-js` : A ne lit ni n'écrit chez B, `anon` n'a rien, un dépôt inconnu est refusé, une session aal1 ne voit plus le coffre dès que la double authentification est active, `delete_my_account()` efface tout.
- Défaut trouvé et corrigé pendant les tests : une politique qui lit `auth.mfa_factors` échoue (« permission denied ») pour un utilisateur connecté → fonction `second_step_satisfied()` en `security definer`, `search_path` vide.
- Interface (Playwright, iPhone 13 et Pixel 7) : coffre créé, 3 codes ajoutés, **aucun secret en clair dans le stockage du téléphone**, mauvaise phrase refusée, réouverture ; connexion par mot de passe ; double authentification activée (QR), code faux refusé, code juste accepté ; passkey enregistrée puis connexion par passkey (authentificateur virtuel WebAuthn de Chromium) ; export ; suppression du compte ; conflit entre deux coffres détecté et proposé au chauffeur.
- `supabase db lint` : aucune erreur.

## Décision

**Comptes (Supabase Auth)**, dans l'ordre où l'écran les propose :

1. **Passkey** (Face ID, empreinte) : la méthode conseillée, impossible à hameçonner.
2. **Google**, dès que Thierry a créé l'identifiant OAuth (gratuit) ; caché tant que `VITE_AUTH_GOOGLE` ≠ `1`.
3. **E-mail + mot de passe** : 12 caractères minimum, **aucune règle de composition** (NIST SP 800-63B), refus de l'adresse e-mail, des mots trop connus, des suites, et des mots de passe déjà fuités. Confirmation de l'e-mail obligatoire, changement de mot de passe avec reconnexion récente (`secure_password_change`).
4. **Double authentification TOTP** au choix, et **exigée côté base pour le coffre** dès qu'elle est activée (politique restrictive `aal2`).

Inscription **ouverte** (remplace « sur invitation » du PRD D9) : chaque compte ne voit que ses lignes, rien n'est partagé pour l'instant. À refermer ou à protéger (captcha) avant d'ouvrir des fonctions partagées.

**Profil** (`profiles`) : prénom, dépôt, date et version de la page Vie privée lue. Rien de sensible.

**Coffre** (`Mon coffre`) : chiffré **de bout en bout, sur le téléphone** (WebCrypto) :

- une clé AES-GCM 256 aléatoire par coffre, enveloppée deux fois : par la phrase du coffre (PBKDF2-SHA256, 600 000 tours, 10 caractères minimum) et par un **code de secours** de 25 caractères (125 bits) montré une seule fois ;
- chaque bloc chiffré est lié à son rôle (données additionnelles AES-GCM) ; un blob qui annonce moins de tours est refusé ;
- le coffre se referme quand l'app passe en arrière-plan et après 3 minutes sans toucher ; un code affiché se recache après 15 s ; un code copié est effacé du presse-papiers après 30 s quand le navigateur le permet ; 5 essais libres puis attente croissante (jusqu'à 15 min) ;
- sans compte, il reste sur le téléphone ; avec un compte, une **copie chiffrée** va dans `vaults` (une ligne par personne). Le serveur ne peut pas l'ouvrir. Deux coffres différents : le chauffeur choisit, Copibus ne fusionne jamais des secrets tout seul ;
- Ève ne lit jamais le coffre.

Le matricule va dans le coffre, pas dans le profil : Thierry l'a rangé avec les codes.

**Vie privée** (`#/privacy`) : page en français simple (RGPD art. 13, AI Act art. 50), rédigée à partir des clauses sourcées de Publiable (Supabase, Vercel, APD). Nom et adresse du responsable lus dans des variables d'environnement Vercel (`VITE_PRIVACY_CONTROLLER`, `VITE_PRIVACY_CONTACT`), **jamais dans le dépôt public**. Export (« Télécharger mes données ») et suppression du compte en libre-service.

## Conséquences

- **PRD** : D9 et §6.6 mis à jour (passkeys, Google, mot de passe, inscription ouverte, coffre).
- **Mise en route (Thierry, une fois)** : restaurer le projet cloud `copibus` (gratuit), y appliquer la migration, régler Auth (URL du site `https://copibus.vercel.app`, passkeys avec `rp_id` = `copibus.vercel.app`, mot de passe 12, confirmation des e-mails, changement de mot de passe sécurisé), puis poser sur Vercel `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_PRIVACY_CONTROLLER`, `VITE_PRIVACY_CONTACT`. Google : identifiant OAuth dans Google Cloud, puis `VITE_AUTH_GOOGLE=1`. Tant que rien n'est posé, Mon compte affiche « bientôt » et le coffre marche déjà sur le téléphone.
- **Nom de domaine** : `rp_id` = `copibus.vercel.app`. Un futur domaine à soi rendra les passkeys existantes inutilisables (il faudra en recréer) : à décider avant d'ouvrir aux collègues.
- **E-mails** : tant qu'il n'y a pas de SMTP à soi (domaine, question ouverte du PRD), seuls les membres du projet Supabase reçoivent les e-mails de confirmation. Les collègues passeront par Google ou la passkey… après une première confirmation : à régler avant l'ouverture.
- **Google sur iPhone en app installée** : le retour de Google peut s'ouvrir dans Safari plutôt que dans l'app ; la passkey est la méthode conseillée sur iPhone. À vérifier sur l'iPhone de Thierry.
- **Vercel Hobby** : Publiable relève que l'offre gratuite n'inclut pas l'accord de sous-traitance (art. 28) de Vercel. Écrit tel quel dans la page Vie privée ; à reconsidérer avant d'ouvrir largement.
- **Passkeys expérimentales** chez Supabase : l'API peut changer ; une mise à jour de `supabase-js` doit être relue.
- Pistes notées, pas faites : ouvrir le coffre avec Face ID (extension WebAuthn PRF), délai d'inactivité des sessions (option payante), captcha à l'inscription.
- `config.toml` : réglages locaux alignés (site sur `localhost:5173`, passkeys `rp_id = localhost`). Le schéma `spike_push` listé dans `[api] schemas` n'existe plus en local et bloque `supabase start` : à retirer par le fil qui le possède (non touché ici).

## Complément du 2026-12-25 : ne plus jamais perdre le contenu du coffre

Le 21/12, l'icône de l'app a été supprimée avant que le coffre n'ait été copié dans le compte (corrigé le jour même, ADR 0018). Un nouveau coffre a été créé, donc vide, et rien ne le disait : le vide n'a été découvert que le 25/12. En cherchant, un second défaut a été reproduit : un téléphone resté sur une ancienne copie du coffre pouvait effacer les codes du compte en enregistrant.

Décidé :

- **Une seule synchronisation** (`vaultSync.ts`), sur le modèle de la sauvegarde : le compte n'est écrit que si personne ne l'a changé depuis la lecture, et le téléphone est relu juste avant d'écrire. Un enregistrement part toujours des codes présents sur le téléphone à cet instant, jamais de ce que l'écran avait en mémoire.
- **Copie en arrière-plan**, avec la sauvegarde : un code enregistré sans réseau part tout seul, même si l'écran du coffre est fermé.
- **Anciennes versions gardées dans le coffre** (8 au plus, 48 000 caractères au total), chiffrées avec la même clé : un code effacé ou modifié se remet depuis « Codes effacés ou modifiés ». Elles suivent le coffre dans le compte, sans changer la base. « Oublier ces anciens codes » les efface vraiment.
- **Dire ce qui est** : un coffre vide est signalé dans Moi, reconnu à sa taille, sans l'ouvrir. L'heure de la dernière vérification du compte est affichée, seulement après sa réponse. Un nouveau coffre n'est proposé qu'une fois le compte consulté. Avant de remplacer un coffre qui contient des codes, Copibus demande confirmation.

**Risque résiduel :** un code effacé reste, chiffré, dans les anciennes versions jusqu'à ce qu'elles soient oubliées ou poussées dehors. (Le coffre remplacé par un autre n'est plus perdu : voir le complément suivant.) Le nombre approximatif de codes se devine à la taille du bloc chiffré.

## Second complément du 2026-12-25 : toujours un moyen de retrouver ses codes

Demande de Thierry : qu'un utilisateur ne perde jamais ses codes, icône supprimée ou non. Cas qui restaient ouverts, et ce qui les ferme :

| Cas | Avant | Maintenant |
|---|---|---|
| Icône supprimée, avec un compte | copie dans le compte | inchangé ; Moi prévient si la copie n'est pas partie après une heure |
| Icône supprimée, sans compte ou déconnecté | tout perdu, dit en petit | avertissement dans Moi et dans le coffre, compte ou **copie en fichier** |
| Deux coffres différents | celui remplacé était perdu | **gardé à part** dans l'autre, sur le téléphone et dans le compte |
| Phrase oubliée, code de secours jamais noté | coffre fermé pour toujours | les 5 derniers caractères du code sont redemandés ; rappel tant que ce n'est pas fait |
| Compte supprimé | le coffre du téléphone partait aussi, case cochée d'avance | case décochée d'avance |

- **Copie en fichier** (`vaultFile.ts`) : le même bloc chiffré que sur le téléphone, dans un `.txt` que la feuille de partage accepte partout. « Reprendre un fichier » ne remplace jamais ce que le téléphone contient : même coffre, les deux copies sont réunies ; autre coffre, il est gardé à part. Le fichier de « Télécharger mes données » marche aussi. Un fichier est refusé s'il dépasse 500 Ko ou annonce un nombre de tours anormal.
- **Coffre gardé à part** (`vaultAside.ts`) : 3 au plus, chacun fermé par sa propre phrase, dans le bloc du coffre utilisé. Pas de changement de base. On reprend ses codes avec sa phrase ou son code de secours, on peut y revenir depuis l'écran verrouillé, ou l'oublier pour de bon.

**Risque résiduel :**

- Phrase **et** code de secours perdus : personne ne peut rouvrir le coffre. C'est le prix du chiffrement de bout en bout ; donner une clé de secours au serveur est refusé.
- Effacer soi-même (« Effacer le coffre », « Oublier ») reste définitif : droit à l'effacement.
- Sans compte ni fichier, malgré l'avertissement, l'icône supprimée emporte les codes. Copibus voit qu'un fichier a été partagé, pas où il a été rangé.
- Un fichier copié ailleurs peut être attaqué hors ligne : la longueur de la phrase et les 600 000 tours sont la seule barrière. Il garde la phrase et les codes du jour de la copie.
- Au-delà de 3 coffres gardés à part, ou de 48 000 caractères, le plus ancien part.
