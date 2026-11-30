# 0009 — L'app web sur l'iPhone 14 : ce qui marche, ce qui ne marche pas

- **Date :** 2026-11-29
- **Statut :** acceptée (avec des points encore à tester, listés plus bas)
- **Vérification de phase 0 :** 4 (PWA sur iPhone 14) ; 11 (notifications et Raccourcis) : testée en partie, voir ADR 0010

## Question

Une app web installée sur l'écran d'accueil de l'iPhone 14 peut-elle faire ce que le PRD lui demande en conduite : suivre le GPS 30 minutes, garder l'écran allumé, parler en français, jouer un son, et garder 14 Mo de carte hors ligne ?

## Ce qui a été testé

- Une page de test statique, `spikes/iphone-bench/` (PR #9, #10, #11), installée sur l'écran d'accueil d'un iPhone 14 (iOS 18.7, mode installé).
- Une balade à pied de 46 minutes le 29/11/2026, écran allumé la plupart du temps, puis le rapport copié par le bouton de la page. Le rapport contient : la date et l'heure, le mode (installée ou Safari), l'état en ligne, la version d'iOS, et pour chaque test son statut, l'heure et un court texte (précision, nombres, durées, noms des voix). Il ne contient aucune position ni coordonnée.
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

### Supposé, non vérifié

- Le trou de 225 s vient sans doute d'un écran verrouillé ou d'un passage dans une autre app : iOS coupe la géolocalisation web dans ces deux cas. La nouvelle version du banc (PR #11) sépare les trous « écran visible » et « écran caché » ; le prochain essai le confirmera.
- Lecture de la carte en mode avion, interrupteur silencieux, sortie Bluetooth, batterie et chaleur sur support : pas encore testés.
- Vérification 11 (Web Push, mode Concentration, Raccourcis iOS) : testée en partie depuis, voir ADR 0010.

## Décision

1. L'app web (PWA) reste la cible iPhone du MVP : GPS, écran allumé, voix, son et stockage hors ligne marchent en mode installé.
2. En conduite, l'app **doit rester au premier plan, écran allumé**. Elle demande le Wake Lock au démarrage d'une course et le redemande à chaque retour au premier plan. Le GPS en arrière-plan n'existe pas pour une app web sur iOS : il viendra avec l'app Android native, puis iOS native (ce que dit déjà le PRD).
3. Si le GPS se tait plus de 30 s, l'app le montre clairement au chauffeur (« position perdue ») au lieu de continuer comme si de rien n'était.
4. Voix : prendre fr-BE si elle existe, sinon fr-FR, sinon la première voix française. L'accent canadien ou français est acceptable pour le MVP.
5. **Hébergement :** GitHub Pages n'a servi qu'à ce test et sera désactivé après le dernier essai. Cet ADR ne change pas l'hébergement de l'app : le PRD (§ hébergement) prévoit Vercel Hobby. Tout autre choix (Cloudflare R2, évoqué dans l'ADR 0007, ou Supabase Storage) passera par un nouvel ADR et une mise à jour du PRD, avant le pilote.

## Conséquences

- Plus simple : pas besoin d'app native pour le MVP sur iPhone. Le stockage OPFS suffit pour les tuiles PMTiles du couloir (chantier B).
- Plus difficile : app fermée ou écran verrouillé, plus de GPS ni de voix. Les rappels avant une reprise passeront par Web Push (vérification 11, ADR 0010).
- Risque restant : comportement avec l'interrupteur silencieux et le Bluetooth du bus, chaleur sur support en été. À tester avant le pilote.
- À faire : un second essai avec la nouvelle version du banc (trous écran visible / caché, mode avion), puis ce qui reste de la vérification 11 (ADR 0010). Ensuite, désactiver GitHub Pages (Settings → Pages → Source : None).

## Annexe : d'où viennent les chiffres

Les valeurs du tableau sont recopiées à la main depuis le rapport texte de la balade du 29/11/2026 (bouton « Copier le rapport »). Ce rapport n'est pas versionné : il reste chez le testeur. Il ne contient aucune position. Le rapport du second essai sera joint tel quel à la PR qui mettra cet ADR à jour, pour que chacun puisse vérifier.
