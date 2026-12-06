# 0013 — Ève et l'IA de l'utilisateur (« apporte ton IA »)

- **Date :** 2026-12-06
- **Statut :** acceptée
- **Vérification de phase 0 :** hors liste (demande de Thierry du 6/12)

## Question

Chaque chauffeur peut-il brancher son propre accès IA (Claude, ChatGPT, Gemini, OpenRouter) sur Ève, et Thierry son abonnement Claude Pro ?

## Ce qui a été testé

Lecture de la documentation officielle le 6/12/2026 (liens en bas).

## Résultats

- **Vérifié — Claude Pro dans Copibus : interdit.** « Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users. » Une appli doit utiliser une clé API (payante).
- **Vérifié — connecteur personnalisé : permis.** Un serveur MCP distant s'ajoute comme connecteur sur claude.ai (plans Free, Pro…), avec une clé envoyée en en-tête. Le mode vocal des apps mobiles Claude utilise les outils connectés, mains libres. Consommation : le quota du plan.
- **Vérifié — ChatGPT :** « Sign in with ChatGPT » réservé à des partenaires choisis (essai limité).
- **Vérifié — OpenRouter :** connexion OAuth PKCE depuis le navigateur, clé propre à l'utilisateur ; modèles gratuits limités à 50 requêtes par jour.
- **Vérifié — Gemini API :** niveau gratuit, mais les données servent à améliorer les produits Google.
- **Vérifié — météo :** Open-Meteo gratuit, sans clé, usage non commercial, moins de 10 000 appels par jour.
- **Vérifié — trafic Wallonie :** flux DATEX II du SPW gratuit, identifiants à demander par e-mail (pas encore demandé : accord de Thierry requis).

## Décision

1. Ève « maison » reste gratuite et suffit sans IA ; l'IA est une option du profil, utilisée seulement quand c'est utile.
2. Pour Thierry (Claude Pro) : Copibus expose un serveur MCP (`/api/mcp`, fonction Vercel) protégé par un jeton (`COPIBUS_MCP_TOKEN`, variable d'environnement, jamais dans git), ajouté comme connecteur personnalisé dans Claude. Outils courts pour économiser les jetons : `prochaine_etape`, `service_du_jour`, `meteo`.
3. Plus tard, dans Copibus : clé de l'utilisateur gardée sur son téléphone (OpenRouter OAuth, clé Gemini ou clé API), jamais sur nos serveurs.

## Conséquences

- Le connecteur lit les services embarqués dans l'app (comme la PWA). Quand les services deviendront personnels, il faudra un compte par chauffeur (OAuth) au lieu d'un jeton partagé.
- À revérifier : règles Anthropic sur les abonnements (elles ont changé plusieurs fois en 2026).

Sources : [Anthropic, Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance) · [Authentification des connecteurs](https://claude.com/docs/connectors/building/authentication) · [Ajouter un connecteur](https://claude.com/docs/connectors/custom/add-unlisted) · [Mode vocal](https://support.claude.com/en/articles/11101966-use-voice-mode) · [Sign in with ChatGPT](https://developers.openai.com/siwc/quickstart) · [OpenRouter PKCE](https://openrouter.ai/docs/use-cases/oauth-pkce) · [OpenRouter limites](https://openrouter.ai/docs/api/reference/limits) · [Gemini tarifs](https://ai.google.dev/pricing) · [Open-Meteo](https://open-meteo.com/en/terms) · [Trafic Wallonie](https://transportdata.be/en/dataset/walloon-road-traffic-events)
