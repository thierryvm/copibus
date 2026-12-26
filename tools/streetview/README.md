# Vues de la rue aux arrêts (Street View)

Produit `apps/app/public/data/streetview.json` : pour chaque arrêt des lignes à rouler, le numéro du panorama de la voiture Google et l'endroit où elle se trouvait. `null` = aucune vraie vue près du poteau : l'appli n'ouvre que la carte. Un arrêt absent du fichier n'est pas vérifié : l'appli garde le lien simple et ajoute « Voir sur la carte ».

**État au 26/12/2026 :** 145 arrêts vérifiés sur 548 (toute la ligne 64, une partie des autres). 4 ouvraient la photo d'un visiteur, remplacée par la vraie vue la plus proche.

**Pourquoi.** Un lien Google Maps qui ne donne qu'une position ouvre la photo à 360° la plus proche. C'est parfois la photo isolée d'un visiteur (devanture de magasin, intérieur), sans flèches pour avancer. Le lien documenté par Google accepte un numéro de panorama (`pano=`), qui passe avant la position ; la position sert de secours si le numéro disparaît. Doc : https://developers.google.com/maps/documentation/urls/get-started#street-view-action

**Reconnaître une vraie vue.** Une fois le lien ouvert, l'adresse de la page contient `!1s<numéro>!2e0` pour la voiture Google (numéro de 22 caractères) et `!2e10` pour la photo d'un visiteur (numéro `CIHM0og…`).

**Compléter ou refaire.** Ne pas ouvrir les liens en série dans un navigateur : Google affiche son contrôle anti-robot après environ 200 pages, et il ne faut pas le contourner. La voie prévue est l'API officielle « Street View Image Metadata » (requêtes gratuites, mais il faut une clé Google, donc l'accord de Thierry) : https://developers.google.com/maps/documentation/streetview/metadata

**Limite.** Google peut changer un numéro de panorama. Le lien retombe alors sur la position de la voiture Google, sur la route, et non sur celle du poteau : c'est presque toujours encore une vraie vue.
