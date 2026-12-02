# 0009 — L'app web sur l'iPhone 14 : ce qui marche, ce qui ne marche pas

- **Date :** 2026-11-29
- **Statut :** acceptée
- **Mise à jour :** 2026-12-02, second essai (écran caché, mode avion, voix améliorée).
- **Vérification de phase 0 :** 4 (PWA sur iPhone 14) ; 11 (notifications et Raccourcis) : testée sur l'iPhone, voir ADR 0010

## Question

Une app web installée sur l'écran d'accueil de l'iPhone 14 peut-elle faire ce que le PRD lui demande en conduite : suivre le GPS 30 minutes, garder l'écran allumé, parler en français, jouer un son, et garder 14 Mo de carte hors ligne ?

## Ce qui a été testé

- Une page de test statique, `spikes/iphone-bench/` (PR #9, #10, #11), installée sur l'écran d'accueil d'un iPhone 14 (iOS 18.7, mode installé).
- Une balade à pied de 46 minutes le 29/11/2026, écran allumé la plupart du temps, puis le rapport copié par le bouton de la page. Le rapport contient : la date et l'heure, le mode (installée ou Safari), l'état en ligne, la version d'iOS, et pour chaque test son statut, l'heure et un court texte (précision, nombres, durées, noms des voix). Il ne contient aucune position ni coordonnée.
- Second essai le 02/12/2026 avec la nouvelle version du banc (trous « écran visible » et « écran caché » séparés, vérification de chaque octet) : GPS avec l'écran verrouillé environ 3 min 30, carte relue en mode avion, et voix après téléchargement d'une voix améliorée dans Réglages.
- Hébergement de la page : un site GitHub Pages **temporaire**, servi depuis `main`, pour ce test seulement.

## Résultats

### Vérifié sur l'iPhone

| Test | Résultat | Détail |
|---|---|---|
| GPS au premier plan | **marche**, avec une coupure | 46,1 min, 2 083 positions, précision moyenne 11 m (de 2 à 84 m), 0 erreur. Un trou de 225 s, donc « échec » selon la règle de l'ancienne version (aucun trou de 30 s ou plus) |
| Écran allumé (Wake Lock) | **marche** | relâché une fois par iOS, repris une fois au retour dans l'app |
| Voix française | **marche** | 3 voix françaises : Amélie (fr-CA) ×2 et Thomas (fr-FR). Pas de voix fr-BE. Les événements de mot (`boundary`) arrivent (10) |
| Son débloqué par un toucher | **marche** | 7 bips joués |
| Stockage OPFS de 14 Mo | **marche** | écrit puis relu en 29 ms. Cette version ne vérifiait qu'un octet sur 4 096 : « contenu intact » vaut pour cet échantillon. La version suivante du banc écrit et vérifie chaque octet |
| GPS, écran verrouillé (02/12) | **s'arrête écran caché** | 3,9 min, 17 positions, précision 5 m, 0 erreur. Écran caché pendant 208 s : un seul trou de 198 s, pendant ce temps-là. Écran visible : plus long trou 9 s. Le rapport ne prouve pas que le GPS reprend au retour dans l'app : le dernier trou peut courir jusqu'à « Arrêter » |
| Carte en mode avion (02/12) | **marche** | 14 Mo relus en 87 ms, hors ligne (« en ligne : non »), chaque octet vérifié. Stockage persistant accordé, quota annoncé 39 322 Mo |
| Voix améliorée (02/12) | **pas accessible** | Aude premium (fr-BE) téléchargée et choisie dans les Réglages d'iOS. L'app installée, relancée, ne voit toujours que Thomas (fr-FR) et Amélie (fr-CA). Thomas lit la phrase de test en 10,3 s, 15 événements de mot |

### Supposé, non vérifié

- Le trou de 225 s du 29/11 venait sans doute d'un écran verrouillé : le second essai le confirme pour l'écran verrouillé (trou de 198 s pendant 208 s d'écran caché, 9 s au plus écran visible). Le passage dans une autre app n'a pas été testé, on suppose le même effet.
- Généralisé à partir d'un seul iPhone : les voix améliorées ne seraient proposées à aucune app web sur iOS 18.7. Une app native (Capacitor) y aurait sans doute accès ; non vérifié.
- Interrupteur silencieux, sortie Bluetooth, batterie et chaleur sur support : pas encore testés.
- Vérification 11 (Web Push, mode Concentration, Raccourcis iOS) : testée depuis sur l'iPhone, voir ADR 0010.
- La reprise du GPS au retour dans l'app n'est pas démontrée par le rapport du 02/12 (voir le tableau). À revérifier pendant le pilote.

## Décision

1. L'app web (PWA) reste la cible iPhone du MVP : GPS, écran allumé, voix, son et stockage hors ligne marchent en mode installé.
2. En conduite, l'app **doit rester au premier plan, écran allumé**. Elle demande le Wake Lock au démarrage d'une course et le redemande à chaque retour au premier plan. Le GPS en arrière-plan n'existe pas pour une app web sur iOS : il viendra avec l'app Android native, puis iOS native (ce que dit déjà le PRD).
3. Si le GPS se tait plus de 30 s, l'app le montre clairement au chauffeur (« position perdue ») au lieu de continuer comme si de rien n'était.
4. Voix : prendre fr-BE si elle existe, sinon fr-FR, sinon la première voix française. L'accent canadien ou français est acceptable pour le MVP. Sur l'iPhone, l'app web n'a accès qu'aux voix de base (Thomas, Amélie) : une voix plus agréable demandera une app native ou une voix produite en ligne (peut-être payante). Ce choix sera fait au moment du plan de la première version, pas dans la phase 0.
5. **Hébergement :** GitHub Pages n'a servi qu'à ce test et est désactivé après le second essai (02/12/2026). Cet ADR ne change pas l'hébergement de l'app : le PRD (§ hébergement) prévoit Vercel Hobby. Tout autre choix (Cloudflare R2, évoqué dans l'ADR 0007, ou Supabase Storage) passera par un nouvel ADR et une mise à jour du PRD, avant le pilote.

## Conséquences

- Plus simple : pas besoin d'app native pour le MVP sur iPhone. Le stockage OPFS suffit pour les tuiles PMTiles du couloir (chantier B).
- Plus difficile : app fermée ou écran verrouillé, plus de GPS ni de voix. Les rappels avant une reprise passeront par Web Push (vérification 11, ADR 0010).
- Risque restant : comportement avec l'interrupteur silencieux et le Bluetooth du bus, chaleur sur support en été. À tester avant le pilote.
- Confirmé le 02/12/2026 : écran verrouillé, le GPS s'arrête (sa reprise au retour n'est pas démontrée). La règle « position perdue » (décision 3) est donc nécessaire.
- La carte hors ligne se relit en mode avion : le couloir téléchargé suffit sans réseau.
- La voix reste celle de base sur l'iPhone tant que l'app est une app web.

## Annexe : d'où viennent les chiffres

Les valeurs du tableau sont recopiées à la main depuis le rapport texte de la balade du 29/11/2026 (bouton « Copier le rapport »). Ce rapport n'est pas versionné : il reste chez le testeur. Il ne contient aucune position. Le rapport du second essai (02/12/2026) est recopié tel quel ci-dessous. Il ne contient aucune position.

```text
Rapport banc iPhone (Copibus)
date 02/12/2026 11:45:55
mode installée, en ligne oui
appareil OS 18.7
appuis gps 2, wake 0, voice 1, sound 0, storage 2, push 0
1. GPS : OK (11:45:16) durée 3.9 min, 17 positions, précision moy. 5 m (meilleure 5 m, pire 5 m), plus long trou 198 s (écran visible : 9 s), trous de 30 s ou plus : 0 écran visible, 1 écran caché, temps écran caché 208 s, erreurs 0
2. Écran allumé : pas fait
3. Voix française : OK (11:35:35) 4 voix FR : Amélie (fr-CA), Thomas (fr-FR), Amélie (fr-CA), Thomas (fr-FR). Voix utilisée : Thomas. Événements « mot » : 15. Durée 10255 ms.
4. Son : pas fait
5. Carte hors ligne : OK (11:45:40) relu 14 Mo en 87 ms, contenu intact, en ligne : non. Stockage persistant : oui. Quota : 39322 Mo.
6. Notifications : pas fait
```

« en ligne oui » dans l'en-tête est l'état au moment de la copie, après avoir coupé le mode avion ; la ligne 5 montre l'état au moment de la relecture.
