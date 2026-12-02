# Spike: iPhone test bench (chantier E)

Static PWA that checks, on a real iPhone 14, what the PRD needs from the browser:
GPS in the foreground, Wake Lock (and its return after the app comes back), French
voices and `boundary` events, sound unlock by a tap, OPFS storage of 14 MB
(the size of the corridor PMTiles), read back in airplane mode.

Test 6 (vérification 11) : notifications Web Push envoyées depuis le PC à une
heure donnée. Le banc garde l'heure des 10 dernières réceptions. Mode d'emploi de
l'envoi : `../push-sender/README.md`.

The report button copies results only: accuracy, counts, durations. No position,
no personal data.

Hosting: temporary GitHub Pages site served from the root of `main`, for this test only. Disabled on 2026-12-02 after the second run.
It is turned off after the test. Final hosting is still open (Cloudflare, Supabase
or Vercel).

Local run: `python -I -m http.server 8080` from this folder (GPS and install need
HTTPS, so the real test runs on the Pages URL).

Result and decision: `docs/adr/0009-banc-iphone.md`.
