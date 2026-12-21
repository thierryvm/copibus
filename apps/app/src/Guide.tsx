import { useState } from "react";
import { Check } from "lucide-react";
import { useFlag } from "./settings.ts";
import { Illustration } from "./Illustration.tsx";

/**
 * Step-by-step guide in Moi, for drivers who open Copibus for the first time.
 * Keep it in step with the app: each new option that a driver must do once
 * gets its step here (Thierry, 13/12/2026). Works the same on iPhone and Android.
 */
export interface GuideStep {
  /** Stable id: the "done" tick is remembered under it. */
  readonly id: string;
  readonly title: string;
  /** What to do, in plain words, one sentence per line. */
  readonly lines: readonly string[];
  /** Where to do it in the app. */
  readonly go?: { readonly href: string; readonly label: string };
}

export const GUIDE: readonly GuideStep[] = [
  {
    id: "install",
    title: "Mettre Copibus sur l'écran d'accueil",
    lines: [
      "iPhone (Safari) : bouton Partager, puis « Sur l'écran d'accueil ».",
      "Android (Chrome) : menu ⋮ en haut à droite, puis « Installer l'application » ou « Ajouter à l'écran d'accueil ».",
      "Ouvre ensuite toujours Copibus depuis cette icône : c'est là que tes données sont gardées.",
    ],
  },
  {
    id: "depot",
    title: "Choisir ton dépôt",
    lines: ["Dans Moi, « Mon dépôt » : « Je pars du dépôt de… ». Banneux par défaut."],
    go: { href: "#/me?s=depot", label: "Choisir mon dépôt" },
  },
  {
    id: "planning",
    title: "Donner ton planning de la semaine",
    lines: [
      "Dans l'appli Keolis, ouvre « Mon planning » et fais une capture d'écran.",
      "Dans Semaine, appuie sur « Choisir la capture de Mon planning », vérifie la liste, puis « C'est bon, enregistrer ».",
      "Refais-le dès que ton planning change : l'ancien est gardé dans l'historique.",
    ],
    go: { href: "#/week", label: "Aller à Semaine" },
  },
  {
    id: "versions",
    title: "Vérifier que chaque service est connu",
    lines: [
      "Dans Semaine, un jour en ambre « version manquante » veut dire que Copibus n'a pas encore la feuille de ce service pour ce type de jour.",
      "Un collègue du même dépôt l'a peut-être déjà : sinon, photographie la farde (étape suivante).",
    ],
    go: { href: "#/week", label: "Aller à Semaine" },
  },
  {
    id: "scanner",
    title: "Ajouter une feuille de service qui manque",
    lines: [
      "Dans Scanner, choisis « Feuille de la farde » et photographie la page du tableau des courses, bien à plat.",
      "Copibus lit la photo sur le téléphone, sans intelligence artificielle, et retrouve chaque course dans les horaires TEC.",
      "Ce qui diffère est en ambre ; un champ manquant se corrige avec « Corriger » sous la ligne, puis « Enregistrer la version ».",
    ],
    go: { href: "#/scan", label: "Aller au Scanner" },
  },
  {
    id: "prepare",
    title: "Préparer ta journée",
    lines: [
      "Rien à faire en temps normal : dès que tu ouvres un jour avec du réseau, Copibus garde tout seul sa carte, ses tracés et la voix (réglage « Préparer tout seul » dans Moi). Si les tracés changent, il recommence de lui-même.",
      "Pour le faire toi-même : dans Aujourd'hui, le bouton « Préparer ma journée » sous la carte de ton service ; ou en mode conduite, Menu puis « Préparer ma journée ».",
      "Le mieux : en wifi à la maison, avant de partir.",
    ],
    go: { href: "#/today", label: "Aller à Aujourd'hui" },
  },
  {
    id: "drive",
    title: "Conduire avec Ève",
    lines: [
      "Dans Aujourd'hui, lance le mode conduite : la prochaine étape en grand, la carte, et Ève qui annonce arrêts, départs et correspondances.",
      "Quand une correspondance approche, Copibus montre où est le bus du collègue, s'il roule avec sa position.",
    ],
    go: { href: "#/today", label: "Aller à Aujourd'hui" },
  },
  {
    id: "discover",
    title: "Découvrir un service avant de le faire",
    lines: [
      "Dans Semaine, touche « Visionner un parcours » : choisis n'importe quel service et sa version (semaine, mercredi, samedi, vacances…), quel que soit le jour.",
      "« Visionner le parcours » fait rouler le bus tout seul sur la carte, à vide compris, et Ève annonce tout comme en vrai. Touche « Simulation ×8 » en haut à droite pour aller plus vite ou plus lentement.",
      "Ton planning ne change pas : tu peux le montrer à un collègue. Sur ta propre journée, le même bouton est plus bas, sous « Préparer ma journée ».",
    ],
    go: { href: "#/discover", label: "Visionner un parcours" },
  },
  {
    id: "history",
    title: "Garder ton historique",
    lines: [
      "Dans Moi, « Mes données », puis « Historique de mes plannings » : « Exporter » de temps en temps (tableur, à ranger dans Fichiers ou Drive).",
      "Sur l'ordinateur, « Reprendre un fichier d'historique » pour le retrouver là aussi.",
    ],
    go: { href: "#/me?s=donnees", label: "Ouvrir Mes données" },
  },
];

const KEY = (id: string) => `copibus.guide.${id}`;

function Step({ step, n }: { step: GuideStep; n: number }) {
  const [done, setDone] = useFlag(KEY(step.id));
  return (
    <li className={`guide-step${done ? " is-done" : ""}`}>
      <details>
        <summary>
          <span className="guide-num" aria-hidden="true">
            {done ? <Check className="ico" aria-hidden="true" /> : n}
          </span>
          <span className="guide-step-title">{step.title}</span>
          <span className="step-chevron" aria-hidden="true" />
        </summary>
        <div className="guide-body">
          {step.lines.map((l) => (
            <p key={l} className="small">
              {l}
            </p>
          ))}
          <div className="plan-actions">
            {step.go && (
              <a className="btn btn-ghost" href={step.go.href}>
                {step.go.label}
              </a>
            )}
            <button type="button" className="btn" onClick={() => setDone(!done)}>
              {done ? "À refaire" : "C'est fait"}
            </button>
          </div>
        </div>
      </details>
    </li>
  );
}

export function GuideCard() {
  const [open, setOpen] = useState(false);
  return (
    <details className="card me-card guide" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <span className="guide-title">
          <strong>Guide : bien démarrer avec Copibus</strong>
          <span className="muted small">{GUIDE.length} étapes, à faire une fois</span>
        </span>
        <span className="guide-open" aria-hidden="true">
          <span className="guide-open-text">{open ? "Fermer" : "Ouvrir"}</span>
          <span className="step-chevron" />
        </span>
      </summary>
      <Illustration name="guide" />
      <p className="muted small">Pas à pas, dans l'ordre. Touche une étape pour la voir ; coche-la quand c'est fait.</p>
      <ol className="guide-steps" role="list">
        {GUIDE.map((s, i) => (
          <Step key={s.id} step={s} n={i + 1} />
        ))}
      </ol>
    </details>
  );
}
