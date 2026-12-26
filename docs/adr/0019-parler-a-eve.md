# 0019 — Parler à Ève à la voix

- **Date :** 2026-12-26
- **Statut :** acceptée pour les étapes 1 et 2 (Thierry, 26/12 : d'accord pour le modèle, puisqu'il ne se télécharge qu'une fois), étape 3 proposée
- **Vérification de phase 0 :** hors phase 0 (demande de Thierry du 26/12, suite de la PR 196)

## Question

Comment poser une question à Ève en parlant (« Où est ma correspondance ? »), sans IA obligatoire, sans frais, sur iPhone **et** Android, dans l'app installée sur l'écran d'accueil ? Premier endroit visé : le bouton Ève du menu, hors conduite, y compris les jours de repos.

## Ce qui a été testé

- Lecture des sources officielles le 26/12/2026 (liens en bas).
- Deux moteurs de reconnaissance libres qui tournent sur l'appareil (Kroko français, NeMo 4 langues), sur 28 phrases dites par 3 voix de synthèse, sans bruit puis avec un bruit de bus artificiel : `spikes/voix-question/`. Whisper tiny et base ont été écartés après un premier essai.

## Résultats

**Reconnaissance vocale du téléphone (Web Speech)**

- Vérifié, iPhone : indisponible dans une app d'écran d'accueil. WebKit l'a confirmé en 2021 et le ticket est fermé « plus tard », sans annonce depuis. Je n'ai trouvé aucune mention de changement dans les notes de Safari 27, lues en partie seulement ; celles de Safari 27.3 n'ont pas pu être lues.
- Vérifié, Android : présente dans Chrome, mais le mode « sur l'appareil » n'y existe pas. Le son peut donc partir vers un service en ligne.

**Dictée du clavier**

- Le micro du clavier écrit dans n'importe quel champ de texte. Un autre projet signale que cela marche dans une app d'écran d'accueil iPhone. À confirmer sur l'iPhone de Thierry. Aucun droit micro à demander, rien à télécharger, gratuit.

**Micro dans l'app et transcription sur le téléphone**

- `vercel.json` interdit le micro (`microphone=()`). Il faudra `microphone=(self)`.
- iPhone : l'app installée redemande le droit au micro à chaque ouverture (WebKit 327237, ouvert).
- iPhone : le son d'Ève peut baisser ou grésiller tant que le micro est ouvert (WebKit 218012, 311451, 326286 ; grésillement signalé disparu en iOS 27.2). Il faut donc fermer le micro avant qu'Ève réponde, et ne jamais écouter en continu.
- Mesures (66 questions utiles, 18 phrases hors sujet) :

| Moteur | Poids du modèle | Compris sans bruit | Bruit moyen | Bruit fort | Hors sujet accepté (sur 18) |
|---|---|---|---|---|---|
| Kroko français | 68 Mo | 66 | 66 | 65 | 0 à 1 |
| NeMo 4 langues | 127 Mo | 66 | 66 | 60 | 1 à 3 |

- Aucune question utile n'a reçu la réponse d'une autre question ; les ratés sont des « pas compris ».
- Limites : voix de synthèse, bruit artificiel, et phrases d'exemple écrites par la même personne que le test. Une vraie voix dans un vrai bus fera moins bien.
- Les noms de lieux sont mal entendus (« Louveigné » devient « l'ouvernier », « Aywaille Gare » n'est pas reconnu), constaté dans un premier essai avec bruit moyen, hors du script versionné. Les questions doivent donc porter sur le service en cours, pas sur un arrêt nommé.
- Kroko en WebAssembly sur le conteneur : 2,5 s de chargement, 0,6 s pour 5 s de parole, environ 340 Mo de mémoire pour tout le processus. **Non mesuré sur un téléphone** : c'est le principal risque, car la voix Piper et la carte occupent déjà de la mémoire.
- Licence de Kroko : la page officielle (copie du 21/12/2026) annonce CC BY-SA pour les modèles communautaires, usage commercial compris, avec mention de l'auteur (faite dans `/oreille/<version>/LICENCES.txt`). **Risque résiduel :** le fichier `LICENSE` du dépôt officiel est vide et aucune version de la licence n'est nommée. À faire confirmer par Banafo avant une diffusion large.

**Transcription en ligne**

- Azure F0 : 5 heures de son gratuites par mois, sur le quota de Thierry seulement. Groq : 0,04 $ par heure, clé personnelle. Écartées comme voie principale : le son sort du téléphone, et il faut du réseau.

**IA en option**

- Règles déjà étudiées dans l'ADR 0013 : pas d'abonnement Claude dans l'app, clé de l'utilisateur gardée sur son téléphone. Revérifié ce jour : OpenRouter, modèles gratuits limités à 50 demandes par jour et 20 par minute. Le reste de l'ADR 0013 n'a pas été revérifié.

**Au volant**

- La police belge rappelle qu'un appareil ne peut être utilisé ou manipulé en roulant que s'il est fixé dans un support prévu pour cela. Vias déconseille fortement de taper sur un téléphone, même fixé. Les règles internes de Keolis et du TEC n'ont pas été vérifiées.

## Décision

Un seul moteur de réponses dans `packages/core`, sans IA : il reconnaît la question et répond avec les données de l'app. Boutons, clavier, micro et IA ne sont que des façons d'y entrer.

1. **Bouton Ève utile tous les jours.** Jour de service : correspondance, prochain départ, pause, fin de service, travaux. Jour de repos : prochain service prévu (jour, numéro, heure et lieu de prise), et la version de feuille qui manque éventuellement. Un champ « Demande à Ève » permet d'écrire ou de dicter avec le micro du clavier.
2. **Micro d'un seul appui.** Transcription sur le téléphone, moteur téléchargé volontairement depuis Moi, comme la voix Piper. D'abord une page d'essai sur l'iPhone de Thierry : mémoire, délai, son d'Ève après la question. Même moteur sur Android. En conduite seulement après un essai réussi à l'arrêt.
3. **IA facultative**, avec la clé de l'utilisateur, seulement quand Ève n'a pas compris. Elle reçoit le texte, jamais le son, et passe par les mêmes données : elle n'invente ni horaire, ni quai.

Quand Ève n'est pas sûre, elle le dit et propose les boutons. Pas de « Dis Ève » en écoute permanente : le micro ouvert abîme le son et le PRD l'exclut en arrière-plan.

## Étape 2 telle que livrée

- Moteur : ONNX Runtime, déjà présent pour la voix Piper, plutôt qu'un second moteur. Le calcul du son (`earsFbank.ts`) et la lecture du modèle (`earsModel.ts`) sont écrits dans l'app. Téléchargement : 82 Mo, moins si une voix d'Ève est déjà là.
- Mesuré avec ce code sur les mêmes phrases : 66 comprises sur 66 sans bruit, bruit moyen et bruit fort, 0 hors sujet accepté sur 18, environ 0,45 s par question sur le conteneur. Mêmes limites que plus haut.
- Vérifié dans Chromium avec un faux micro et la politique de sécurité de production : installation, écoute, arrêt tout seul au silence, réponse.
- **Pas encore vérifié sur un iPhone :** mémoire, délai, son d'Ève après la question. L'installation est volontaire et se supprime dans Moi, le champ écrit reste là : un échec ne bloque rien.
- La page d'essai séparée est abandonnée : l'essai se fait dans l'app, hors conduite.
- Le micro n'est demandé qu'au toucher de « Parler à Ève ». L'iPhone redemande l'accord à chaque ouverture de l'app installée. Le rapporteur du ticket WebKit 327237 dit que l'autoriser pour tous les sites dans Safari l'évite ; un autre commentaire dit que l'accord donné à un seul site est ignoré. À essayer sur l'iPhone de Thierry.

## Après le premier essai sur iPhone (Thierry, 26/12)

- Constaté : le micro et l'autorisation marchent sur son iPhone. Délai et volume pas encore rapportés.
- « Combien de pauses j'ai sur mon service de dimanche, sur le service 201 ? » n'était pas comprise. Le jour, le numéro de service et la politesse sont maintenant lus à part (`askedWhen.ts`), et la réponse vient de la feuille de ce jour-là (`dayAnswers.ts`).
- Le micro écrit les nombres en lettres (« deux cent un ») : ils sont remis en chiffres (`spokenNumber.ts`), sinon aucun numéro dit à voix haute n'était reconnu. Mesure refaite : 198 phrases utiles sur 198, 0 hors sujet accepté.
- Ève ne parle plus à l'ouverture du panneau, sauf correspondance proche.
- Panneau allégé : le micro, quatre questions en vue, les autres derrière « Autres questions », puis le champ écrit.

## Renseigner un collègue sans Copibus (Thierry, 26/12)

- Question : « mon collègue de la 362 attend la 727, est-elle déjà passée ? », pour n'importe quelles lignes et dans les deux sens. Dite, écrite, ou en trois touches (« Un collègue attend », sa ligne, la ligne attendue).
- Aucune feuille ne nomme la course : l'horaire du TEC donne l'endroit où les deux lignes se croisent autour de maintenant (`colleague.ts`), le direct donne la position du bus attendu. Autres arrêts proposés en une touche.
- « Déjà passée » seulement si le bus a été vu après l'arrêt. Sans position : l'heure prévue, et Ève dit qu'elle ne sait pas.
- 20 lignes voisines ajoutées (`neighbours` dans `index.json`, 1,1 Mo en tout), chargées à la demande, jamais avec la journée. Les lignes urbaines de Liège et les lignes « 10/2 » ou « E69 » n'y sont pas : Ève le dit.

## Conséquences

- Étape 1 : ni droit nouveau, ni téléchargement, ni service externe.
- Étape 2 : `Permissions-Policy` autorise le micro à Copibus seul, la page Vie privée dit que le son reste sur le téléphone et n'est pas gardé. NeMo reste le repli si Kroko devait partir, sous réserve de sa licence.
- Étape 3 : ajouter le fournisseur à `connect-src` et mettre à jour la page Vie privée.
- À revérifier à chaque version d'iOS : WebKit 225298 et 327237.

Sources : [WebKit 225298](https://bugs.webkit.org/show_bug.cgi?id=225298) · [WebKit 327237](https://bugs.webkit.org/show_bug.cgi?id=327237) · [WebKit 326286](https://bugs.webkit.org/show_bug.cgi?id=326286) · [WebKit 311451](https://bugs.webkit.org/show_bug.cgi?id=311451) · [WebKit 218012](https://bugs.webkit.org/show_bug.cgi?id=218012) · [Compatibilité MDN](https://github.com/mdn/browser-compat-data/blob/main/api/SpeechRecognition.json) · [Web Speech, MDN](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition) · [Dictée du clavier dans une app installée](https://github.com/garciamendes/finIA/pull/43) · [Modèles sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx/releases) · [Kroko](https://huggingface.co/Banafo/Kroko-ASR) · [Tarifs Azure](https://azure.microsoft.com/en-us/pricing/details/cognitive-services/speech-services/) · [Groq](https://console.groq.com/docs/speech-to-text) · [OpenRouter](https://openrouter.ai/pricing) · [Police belge](https://www.police.be/5998/fr/actualites/securite-routiere-gsm-au-volant-ce-que-dit-le-code-de-la-route) · [L'Avenir / Vias](https://www.lavenir.net/actu/2026/08/05/gsm-en-voiture-en-belgique-peut-on-deposer-son-smartphone-sur-le-chargeur-a-induction-sans-risquer-lamende-VGXT7XYU3NAG3GCOAIB6J5R6KI/)
