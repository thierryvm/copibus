import type { ReactNode } from "react";

/**
 * "Vie privée": the privacy notice (GDPR art. 13) and the AI transparency
 * note (AI Act art. 50), in plain French. Drafted from Publiable's sourced
 * clauses for Supabase and Vercel (publiable.dev, 2026-12-15); a template
 * filled in, not legal advice.
 *
 * The controller's name and contact address are personal data: they come from
 * Vercel environment variables, never from this public repository.
 */
export const PRIVACY_VERSION = "2026-12-25";

const CONTROLLER = (import.meta.env.VITE_PRIVACY_CONTROLLER as string | undefined)?.trim();
const CONTACT = (import.meta.env.VITE_PRIVACY_CONTACT as string | undefined)?.trim();

function Part({ title, children, open = false }: { title: string; children: ReactNode; open?: boolean }) {
  return (
    <details className="card me-card privacy-part" open={open}>
      <summary>{title}</summary>
      {children}
    </details>
  );
}

export function Privacy() {
  return (
    <section aria-labelledby="privacy-title" className="me privacy">
      <a href="#/me" className="back-link">
        ‹ Moi
      </a>
      <h1 id="privacy-title">Vie privée</h1>
      <div className="card me-card">
        <p>
          <strong>En bref</strong>
        </p>
        <ul className="privacy-short">
          <li>
            Sans compte, ton planning, tes heures, tes corrections et ton coffre restent sur ton téléphone. Avec un compte, une copie n'y part que si tu
            l'actives, et elle est chiffrée avant de partir.
          </li>
          <li>Ton coffre (matricule, PIN, codes) est chiffré chez toi : personne d'autre ne peut le lire, même avec un compte.</li>
          <li>Pas de publicité, pas de mesure d'audience, pas de traceur. Rien n'est vendu ni donné à ton employeur.</li>
          <li>Tu peux télécharger ou supprimer ton compte toi-même, à tout moment.</li>
          <li>Aucune donnée de santé n'est demandée ni gardée.</li>
        </ul>
        <p className="small muted">
          Version du {new Date(PRIVACY_VERSION).toLocaleDateString("fr-BE")}. Copibus est une application indépendante, non affiliée au TEC ni à Keolis.
        </p>
      </div>

      <Part title="Qui est responsable ?">
        <p className="small">
          Le responsable du traitement est {CONTROLLER ? <strong>{CONTROLLER}</strong> : "l'éditeur de Copibus"}, chauffeur et développeur de l'application, à
          titre personnel.
        </p>
        <p className="small">
          {CONTACT ? (
            <>
              Pour toute question ou demande sur tes données : <a href={`mailto:${CONTACT}`}>{CONTACT}</a>. Ces messages servent seulement à te répondre et sont
              gardés le temps de traiter ta demande (obligation légale : le règlement impose de répondre).
            </>
          ) : (
            "Adresse de contact : à compléter avant l'ouverture aux collègues."
          )}
        </p>
      </Part>

      <Part title="Ce qui reste sur ton téléphone">
        <p className="small">
          Services du jour, planning de la semaine et son historique, heures prestées, corrections de girouette ou de quai, réglages, journées préparées hors
          ligne, et le coffre. Ils sont gardés par le navigateur de ton téléphone et disparaissent si tu effaces les données du site ou si tu enlèves
          l'icône de l'app sur iPhone. Sans compte, ils ne partent nulle part. Avec un compte, voir « La sauvegarde chiffrée ».
          « Garder une copie en fichier » crée un fichier de ton coffre, chiffré : il va seulement là où tu choisis de le ranger.
        </p>
        <p className="small">
          La position GPS sert seulement au guidage, pendant que l'écran est ouvert. Pour tes services, elle reste sur le téléphone. Seul « Aller à une adresse » l'envoie,
          pour calculer l'itinéraire (voir « Les services qui interviennent »). Copibus ne l'enregistre jamais.
        </p>
        <p className="small">
          Tes dernières destinations restent sur ce téléphone. Tes trajets enregistrés aussi, sauf si tu actives la sauvegarde chiffrée : elle les garde alors pour tes autres appareils.
        </p>
        <p className="small">Les photos du Scanner sont lues sur le téléphone. Elles ne sont envoyées à personne.</p>
      </Part>

      <Part title="Si tu crées un compte">
        <p className="small">
          <strong>Ce qui est gardé :</strong> ton adresse e-mail, ton mot de passe sous forme protégée (jamais en clair), tes passkeys (seulement leur partie
          publique), le réglage de ta double authentification, ton prénom et ton dépôt si tu les donnes, la date à laquelle tu as lu cette page, et une copie
          de ton coffre <strong>chiffrée sur ton téléphone</strong> : la clé reste chez toi, le serveur ne peut pas l'ouvrir. Tes derniers changements y restent,
          chiffrés eux aussi, pour retrouver un code effacé par erreur ; « Oublier ces anciens codes » dans Mon coffre les efface. Un coffre
          remplacé par un autre est gardé à part de la même façon, jusqu'à « Oublier ce coffre ».
        </p>
        <p className="small">
          <strong>Pourquoi :</strong> créer et gérer ton compte et te permettre de retrouver tes données sur un autre appareil. Base : l'exécution du service
          que tu demandes (RGPD, article 6, 1, b). Sans adresse e-mail, le compte ne peut pas être ouvert ; l'application reste utilisable sans compte.
        </p>
        <p className="small">
          <strong>Combien de temps :</strong> tant que le compte existe. « Supprimer mon compte » efface tout de suite le compte, le profil, les passkeys, la
          double authentification, la copie du coffre et la sauvegarde chiffrée.
        </p>
        <p className="small">
          <strong>Avec Google :</strong> si tu choisis « Continuer avec Google », Google nous confirme ton adresse e-mail et ton nom ; Copibus ne reçoit ni
          ton mot de passe Google ni tes contacts.
        </p>
      </Part>

      <Part title="La sauvegarde chiffrée">
        <p className="small">
          Elle est facultative : tu l'actives toi-même dans « Mon compte », avec la phrase de ton coffre. Elle sert à retrouver ton application après une
          réinstallation, sur un autre téléphone ou sur un ordinateur, et à garder tes appareils à jour entre eux.
        </p>
        <p className="small">
          <strong>Ce qu'elle contient :</strong> tes réglages, ton code voix si tu en as un, tes services scannés, ton planning et son historique, tes heures,
          tes corrections, les étapes du guide déjà vues, tes trajets enregistrés (noms et adresses de leurs étapes) et la dernière course libre choisie. Jamais ta position GPS ni les photos du Scanner.
        </p>
        <p className="small">
          <strong>Qui peut la lire :</strong> toi seul. Elle est chiffrée sur ton téléphone avec une clé que ton coffre protège. Le serveur garde un bloc
          illisible ; il voit seulement qu'il existe, sa taille, la date de la dernière copie et un numéro technique tiré au hasard. Si tu perds ta phrase et ton
          code de secours, personne ne peut la rouvrir, nous non plus.
        </p>
        <p className="small">
          <strong>Pour l'effacer :</strong> « Arrêter » dans Mon compte › Sauvegarde efface la copie du compte et laisse ton téléphone intact. « Supprimer mon
          compte » l'efface aussi. Sinon, elle est gardée tant que le compte existe. « Se déconnecter et tout effacer ici » vide l'appareil où tu es et garde la
          copie du compte.
        </p>
      </Part>

      <Part title="Les services qui interviennent">
        <p className="small">
          <strong>Supabase</strong> (Supabase Pte. Ltd) gère les comptes et la base de données. Les données sont stockées et principalement traitées dans la
          région choisie, Francfort (Union européenne). Supabase peut faire intervenir des prestataires hors de l'Union (dont Amazon Web Services, Google,
          Cloudflare) ; ces transferts reposent sur les clauses contractuelles types de la Commission européenne (décision 2021/914). Supabase n'utilise pas
          ces données pour son propre compte.
        </p>
        <p className="small">
          <strong>Vercel</strong> (Vercel Inc., États-Unis) héberge l'application. Comme tout hébergeur, il reçoit ton adresse IP et des informations
          techniques sur ton appareil à chaque ouverture. Le transfert vers les États-Unis repose sur le Data Privacy Framework UE–États-Unis. Vercel traite
          aussi ces données pour son propre compte (fourniture du service, sécurité de sa plateforme, conformité). L'offre gratuite utilisée par Copibus
          n'inclut pas l'accord de sous-traitance de Vercel.
        </p>
        <p className="small">
          <strong>Journaux techniques :</strong> l'hébergement produit des journaux qui contiennent l'adresse IP. Ils sont consultés seulement pour la sécurité
          et pour comprendre une panne (intérêt légitime : garder le service sûr et en état de marche), et gardés selon la durée fixée par l'hébergeur, sans
          copie de notre côté.
        </p>
        <p className="small">
          <strong>Cartes :</strong> les fonds de carte viennent d'OpenFreeMap, qui reçoit l'adresse IP du téléphone, comme tout site visité.{" "}
          <strong>Temps réel des bus :</strong> passe par notre serveur, qui ne transmet que le numéro de l'arrêt à Belgian Mobility, jamais qui tu es.
        </p>
        <p className="small">
          <strong>« Aller à une adresse » :</strong> le texte cherché et ta position arrondie à environ 1 km passent par notre serveur jusqu'à Photon (komoot).
          Ta position de départ et tes étapes vont de la même façon à Valhalla (association FOSSGIS), et de nouveau si tu quittes l'itinéraire. Ces services ne
          reçoivent ni ton nom, ni ton compte, ni l'adresse IP de ton téléphone.
        </p>
        <p className="small">
          <strong>Voix belge Charline :</strong> réservée au téléphone qui a reçu le code voix. Quand elle parle, la phrase d'Ève (par exemple une ligne, un
          arrêt ou une heure) passe par notre serveur jusqu'au service de synthèse vocale de <strong>Microsoft</strong> (Azure, région France), qui renvoie
          le son. Ni ton nom ni ton compte ne sont envoyés. Les autres voix sont fabriquées sur le téléphone et n'envoient rien.
        </p>
        <p className="small">
          <strong>Parler à Ève :</strong> le micro s'ouvre seulement quand tu touches « Parler à Ève » et se ferme dès que tu as fini. Ta voix est transformée
          en texte sur le téléphone : ni le son ni le texte ne sont envoyés, et rien n'est gardé.
        </p>
        <p className="small">
          <strong>Mot de passe déjà fuité ? :</strong> à la création, Copibus vérifie que ton mot de passe ne circule pas déjà sur Internet, auprès du service
          Pwned Passwords. Seuls les 5 premiers caractères d'une empreinte du mot de passe sont envoyés, jamais le mot de passe lui-même.
        </p>
      </Part>

      <Part title="Ève et l'intelligence artificielle">
        <p className="small">
          <strong>Ève est un assistant automatique, pas une personne.</strong> Dans l'application, Ève lit des phrases toutes faites, construites à partir des
          horaires officiels du TEC : il n'y a pas d'intelligence artificielle derrière. Elle n'invente jamais un horaire, un arrêt ou un quai, et ne lit
          jamais ton coffre.
        </p>
        <p className="small">
          Si tu branches <strong>ton propre</strong> compte d'IA sur Ève (par exemple Claude), la conversation se passe chez ce fournisseur, sous ses
          conditions et ton compte. Copibus lui donne seulement les horaires demandés. Les réponses d'une IA peuvent se tromper : les horaires officiels du TEC
          et ta feuille de service font toujours foi.
        </p>
        <p className="small">
          « Parler à Ève » utilise un logiciel de reconnaissance vocale qui tourne sur ton téléphone. Il écrit seulement ce que tu as dit, et te le montre : la
          réponse vient toujours des horaires et de ta feuille.
        </p>
        <p className="small">
          Le Scanner lit les photos avec un logiciel de reconnaissance de caractères qui tourne sur ton téléphone. Il ne prend aucune décision sur toi : chaque
          champ illisible t'est montré pour que tu le corriges.
        </p>
        <p className="small muted">Ces informations répondent aux obligations de transparence de l'article 50 du règlement européen sur l'IA (AI Act).</p>
      </Part>

      <Part title="Tes droits">
        <p className="small">
          Tu peux accéder à tes données et en recevoir une copie (« Télécharger mes données » dans Mon compte), les corriger, les faire effacer (« Supprimer mon
          compte »), en limiter l'utilisation, les emporter ailleurs dans un format lisible par machine, et t'opposer à un traitement fondé sur l'intérêt
          légitime. Réponse dans un délai d'un mois, gratuitement.
        </p>
        <p className="small">
          Si tu estimes que tes données sont mal traitées, tu peux introduire une réclamation auprès de l'Autorité de protection des données (APD), rue de la
          Presse 35, 1000 Bruxelles —{" "}
          <a href="https://www.autoriteprotectiondonnees.be/citoyen/agir/introduire-une-plainte" target="_blank" rel="noreferrer">
            introduire une plainte
          </a>
          .
        </p>
      </Part>

      <Part title="Sécurité">
        <p className="small">
          Connexion par passkey (Face ID, empreinte) ou mot de passe d'au moins 12 caractères, double authentification au choix, trafic toujours chiffré
          (HTTPS), accès à la base limité par règles : chaque compte ne voit que ses propres lignes. Le coffre est chiffré sur le téléphone (AES-256-GCM, clé
          dérivée de ta phrase par PBKDF2, 600 000 tours) et se referme tout seul.
        </p>
        <p className="small">
          Ton employeur, le TEC, Keolis ou un collègue n'ont aucun accès à ton compte ni à ton coffre. Un témoin (cookie) de suivi n'est jamais utilisé : seul
          le stockage technique nécessaire au fonctionnement est employé, sans bandeau à accepter.
        </p>
      </Part>

      <Part title="Droits d'auteur">
        <p className="small">
          © 2026 Thierry Vm. Tous droits réservés. Copibus (code, textes, écrans, Ève et ses images) est une œuvre protégée par le droit d'auteur. Tu peux
          l'utiliser pour ton travail, mais pas la copier, la modifier, la republier, la revendre ni s'en servir pour entraîner une IA sans accord écrit.
        </p>
        <p className="small muted">
          Les horaires et arrêts restent des données ouvertes du TEC, et les fonds de carte et limitations de vitesse appartiennent aux contributeurs OpenStreetMap, chacun sous sa
          propre licence. Copibus est indépendant du TEC, de la SNCB et de Keolis.
        </p>
      </Part>

      <p className="muted small">Texte rédigé à partir des clauses sourcées de Publiable. Ce n'est pas un avis juridique.</p>
    </section>
  );
}

export default Privacy;
