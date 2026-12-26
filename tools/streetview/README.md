# Vues de la rue aux arrêts (Street View)

`verify.mts` produit `apps/app/public/data/streetview.json` : pour chaque arrêt des lignes à rouler, le numéro du panorama de la voiture Google et l'endroit où elle se trouvait. `null` = aucune vraie vue près du poteau : l'appli n'ouvre que la carte. Un arrêt absent du fichier n'est pas vérifié : l'appli garde le lien simple et ajoute « Voir sur la carte ».

**État au 26/12/2026 :** les 548 arrêts sont vérifiés et ont tous une vraie vue.

**Pourquoi.** Un lien Google Maps qui ne donne qu'une position ouvre la photo à 360° la plus proche. C'est parfois la photo isolée d'un visiteur (devanture de magasin, intérieur), sans flèches pour avancer. Le lien documenté par Google accepte un numéro de panorama (`pano=`), qui passe avant la position ; la position sert de secours si le numéro disparaît. Doc : https://developers.google.com/maps/documentation/urls/get-started#street-view-action

**Relancer** (après une mise à jour des lignes, depuis la racine du dépôt, Node 24) :

```
GOOGLE_STREETVIEW_KEY=... node tools/streetview/verify.mts
```

La clé vient d'une variable d'environnement, jamais d'un fichier. Le script n'appelle que l'API « Street View Image Metadata », gratuite (aucune image n'est demandée) : https://developers.google.com/maps/documentation/streetview/metadata. L'API n'accepte la clé que dans l'adresse de la requête, le script n'affiche donc aucune adresse.

**Ce qu'il garde.** Uniquement les panoramas « © Google », à 60 m au plus du poteau et 25 m au plus du tracé du bus : la vue au poteau, sinon la plus proche en suivant le tracé. Une vue déjà dans le fichier reste tant qu'elle existe et passe ces contrôles.

**Limite.** Google peut changer un numéro de panorama. Le lien retombe alors sur la position de la voiture Google, sur la route, et non sur celle du poteau : c'est presque toujours encore une vraie vue. Les métadonnées disent que la vue existe, pas que le poteau y est bien visible (arbre, camion, photo ancienne).
