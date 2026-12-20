# 0016 — Voix d'Ève calculée sur le téléphone (Piper) pour les collègues

- **Date :** 2026-12-20
- **Statut :** acceptée (choix de Thierry : Piper pour les collègues, Charline gardée pour lui)
- **Vérification de phase 0 :** hors phase 0 (suite de la voix d'Ève, PR 136)

## Question

Charline (Azure, PR 136) passe par le quota gratuit du compte de Thierry. Pour partager Copibus aux collègues sans prêter ce quota, existe-t-il une voix naturelle en français, gratuite, qui tourne dans la PWA sur iPhone et Android, de préférence hors ligne ?

## Ce qui a été testé

- Voix françaises de Piper (archives republiées par sherpa-onnx sur GitHub, Hugging Face étant inaccessible depuis l'environnement cloud) : siwis (femme), upmc jessica (femme) et pierre (homme), tom (homme), gilles (homme). Échantillons du même texte de conduite, écoutés par Thierry le 20/12 (project-files `voix-eve/piper-echantillons/`).
- Versions int8 (3 fois plus petites) contre qualité complète.
- Chaîne complète dans Chromium sans tête, avec la CSP de production : téléchargement dans le cache, worker, synthèse, lecture.

## Résultats

- Aucune voix belge (fr-BE) chez Piper : uniquement des voix de France.
- gilles n'a pas les voyelles nasales dans son modèle (« an », « on » avalés) : écarté. tom est sous AGPL : écarté.
- Thierry : **pas de voix d'homme pour Ève** ; la Siwis int8 a un bruit de fond : **qualité complète seulement**.
- Piper avale parfois le « z » final (« Banneux Église » entendu « égli ») alors que les phonèmes sont justes (`eɡliz`) : correctif d'orthographe propre à Piper à choisir à l'oreille.
- Dans le navigateur, avec la CSP actuelle (`'wasm-unsafe-eval'` déjà présent) : rien à ajouter. Première phrase ≈ 5 s à froid (chargement du modèle), puis ≈ 1 s pour 4 s de parole sur le conteneur cloud. Le téléphone sera plus lent : à mesurer sur route.
- Non vérifié ici : le comportement réel sur iPhone (mémoire, vitesse). Les briques utilisées (WebAssembly, Cache Storage, worker module) sont prises en charge par Safari iOS 15 et plus.

## Décision

- Collègues : **Piper sur le téléphone**, Jessica par défaut (choisie à l'oreille par Thierry), Siwis au choix. Téléchargement volontaire depuis Moi (≈ 90 Mo pour Jessica, 77 Mo pour Siwis, une fois, idéalement en wifi), gardé dans le cache de l'app ; tout marche ensuite sans réseau. Repli automatique sur la voix du téléphone si la voix n'est pas téléchargée ou en cas d'erreur.
- Thierry : **Charline** (Azure) reste sa voix, débloquée sur son téléphone par un code (seule son empreinte SHA-256 est dans le code, le dépôt étant public ; changeable par la variable Vercel `TTS_OWNER_CODE_SHA256` ; en-tête `x-copibus-voice-code`). Sans code valide, `/api/tts` refuse (403) avant de toucher au quota.
- Fichiers servis par l'app sous `/voix/<version>/`, jamais précachés : moteur ONNX Runtime Web (MIT), phonétiseur espeak-ng (GPL-3.0, module séparé, non modifié, réduit au seul dictionnaire français : 18 Mo → 0,9 Mo), modèles CC BY 4.0 / CC BY-SA 4.0. Licences : `/voix/<version>/LICENCES.txt`.
- Les modèles sont téléchargés au moment du build, épinglés par SHA-256 (`apps/app/voiceAssets.ts`) : rien de binaire dans git.

## Si Piper ne convient pas

Alternative libre suivante à évaluer : Kokoro (82 M paramètres, Apache-2.0, une voix française féminine, à vérifier), réputé plus naturel mais plus lourd pour un téléphone ; ou, à terme, l'app native (Capacitor) qui donne accès aux voix premium du téléphone (Aude, fr-BE) sans réseau.

## Complément du 20/12

Thierry a comparé trois façons de dire « Banneux Église » (telle quelle, avec un « e » final, avec le « z » allongé) : il garde la première, telle quelle, pour les deux voix. Aucun correctif d'orthographe propre à Piper.
