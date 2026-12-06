# Parler à Ève depuis l'app Claude

Ève répond dans l'app Claude de ton iPhone, en mode vocal, avec ton abonnement Claude. Copibus ne voit jamais ton compte Claude.

## 1. Créer le mot de passe du connecteur (une fois, sur Vercel)

1. Fais-toi générer un mot de passe fort d'au moins 32 caractères (par exemple avec l'app Mots de passe de l'iPhone).
2. Sur vercel.com, projet **copibus** : **Settings → Environment Variables → Add**.
3. Nom : `COPIBUS_MCP_TOKEN`. Valeur : le mot de passe. Environnements : Production et Preview. Enregistre.
4. **Deployments → Redeploy** sur le dernier déploiement de production, pour que la fonction lise la nouvelle variable.

Sans ce mot de passe, le connecteur refuse tout (il « ferme à clé » par défaut).

## 2. Ajouter le connecteur dans Claude (une fois, sur claude.ai)

1. claude.ai → **Personnaliser → Connecteurs → + → Ajouter un connecteur personnalisé**.
2. Nom : `Copibus`. URL : `https://copibus.vercel.app/api/mcp`.
3. Authentification : **Clé API**, envoyée dans l'en-tête `x-api-key` (ou, si le menu propose seulement des en-têtes, en-tête `x-api-key` avec le mot de passe comme valeur).
4. Enregistre. Le connecteur apparaît aussi dans l'app iPhone.

## 3. Utiliser

Dans l'app Claude, active le connecteur Copibus, puis lance le mode vocal. Exemples :

- « Quelle est ma prochaine étape ? »
- « Donne-moi le service 207 de vendredi. »
- « Il va pleuvoir à Aywaille ? »

## Outils

| Outil | Réponse |
| - | - |
| `prochaine_etape` | L'étape en cours et la suivante, en deux lignes. |
| `service_du_jour` | Une ligne par étape (date AAAA-MM-JJ, service facultatif si planifié). |
| `meteo` | Température, ciel, vent, pluie dans les 4 h, alerte verglas (Open-Meteo). |

Les réponses sont courtes exprès : elles sont lues à voix haute et consomment ton quota.
