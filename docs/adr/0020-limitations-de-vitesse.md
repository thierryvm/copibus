# 0020 — Limitation de vitesse sur la carte de conduite

- **Date :** 2026-12-26
- **Statut :** acceptée (demande de Thierry du 26/12)
- **Vérification de phase 0 :** hors phase 0

## Question

Comment montrer au chauffeur la limitation de la route où il roule, sans frais, sans réseau, et sans lui donner une fausse assurance ?

## Ce qui a été vérifié

- **Source :** OpenStreetMap (licence ODbL, crédit affiché), lu par Overture Maps (version 2026-12-16.0). Google Maps écarté : ses conditions interdisent de reprendre ses données.
- **Couverture :** 73 % des kilomètres de tous les parcours et trajets à vide. Le reste n'a pas de limitation dans OpenStreetMap (surtout des routes principales comme la Grand Route ou la Voie de l'Ardenne).
- **Détails perdus par Overture :** les 972 routes empruntées ont été relues dans le fichier d'origine d'OpenStreetMap (21/12/2026). Une route a une limitation saisonnière (70 d'avril à octobre) et huit tronçons d'autoroute ont des panneaux variables. Aucune limitation à horaires d'école n'y figure : les panneaux variables des écoles manquent donc sans doute.
- **Limite propre au bus :** le code de la route (arrêté royal du 1/12/1975, article 11.3) limite les autobus et autocars à 75 km/h hors agglomération, sauf sur autoroute et sur les routes d'au moins quatre bandes, où un autobus peut rouler à 90. Parmi les routes empruntées à plus de 70, hors autoroute, aucune n'est renseignée avec quatre bandes (le nombre de bandes manque sur certaines).
- **Changement annoncé :** les nouveaux codes régionaux, prévus pour le 1er juin 2027, ramènent 75 à 70 pour les bus (`BUS_MAX_KMH`).

## Décision

- Les limitations sont calculées d'avance (`tools/vitesses/`) et livrées avec l'appli : `speeds.json`, 50 Ko, gardé hors ligne comme les tracés.
- L'écran montre un rond, en bas à gauche de la carte : ce qu'un **bus** peut faire. Si le panneau dit plus, il est écrit en dessous (« Bus · panneau 90 »).
- Une limitation inconnue, saisonnière ou variable s'affiche « ? », jamais une valeur devinée. Hors du tracé, dans une déviation ou avec un GPS incertain : rien.
- Avertissement « à titre indicatif » : une fois avant la première conduite, puis en permanence sous le rond.
- **Correction :** un appui en roulant note l'endroit et cache la valeur fausse. Le bon panneau se choisit à l'arrêt. La correction suit la route, dans un seul sens, jusqu'au prochain changement de limitation ; elle vaut pour toutes les courses qui y passent. Elle reste sur le téléphone et dans la sauvegarde chiffrée du compte. Rien n'est envoyé à OpenStreetMap.

## Risques résiduels

- Une limitation peut être fausse ou dépassée (chantier, nouveau panneau, zone d'école) : seul le panneau sur la route compte.
- Une correction ne va pas plus loin que 5 km ni que le prochain changement connu de la carte : un changement de panneau absent de la carte demande un nouvel appui.
- Le GPS libre (« Aller à une adresse ») n'affiche pas de limitation : ses itinéraires sont calculés à la demande.
