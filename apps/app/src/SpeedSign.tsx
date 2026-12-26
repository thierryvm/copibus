import { useState } from "react";
import { Check, X } from "lucide-react";
import { SPEED_CHOICES, busLimit, type PostedLimit } from "@copibus/core";
import { removeSpeedFix, saveSpeedFix, useSpeedFixes, type SavedSpeedFix } from "./speeds.ts";

/**
 * The limit where the bus is, as a road sign in the corner of the map: what a
 * bus may do there. One tap says it is wrong; the right one is chosen once
 * the bus stands still. Unknown, it is a grey "?", never a guess.
 */
export function SpeedSign({ limit, onTap }: { limit: PostedLimit; onTap: () => void }) {
  const noted = limit.fix !== null && limit.fix.kmh === null;
  const bus = limit.kmh === null ? null : busLimit(limit.kmh, limit.wide);
  const capped = bus !== null && limit.kmh !== null && bus < limit.kmh;
  const label = noted
    ? "Vitesse signalée. Toucher pour changer d'avis ou, à l'arrêt, choisir la bonne"
    : bus === null
      ? "Limitation inconnue ici. Toucher pour la noter"
      : `Limitation ${bus} kilomètres heure${capped ? ` pour un bus, panneau ${limit.kmh}` : ""}, à titre indicatif. Toucher si elle est fausse`;
  return (
    <button type="button" className={`speed${bus === null ? " is-unknown" : ""}${noted ? " is-noted" : ""}`} onClick={onTap} aria-label={label}>
      <span className="speed-sign">{noted ? <Check className="ico" aria-hidden="true" /> : (bus ?? "?")}</span>
      <span className="speed-tag">{noted ? "Noté" : bus === null ? "Inconnue" : capped ? `Bus · panneau ${limit.kmh}` : "Indicatif"}</span>
    </button>
  );
}

/** The right limit for a place the driver reported: big buttons, one tap, at a standstill. */
export function SpeedPick({ fix, onDone }: { fix: SavedSpeedFix; onDone?: () => void }) {
  const [failed, setFailed] = useState(false);
  const end = (ok: boolean) => {
    setFailed(!ok);
    if (ok) onDone?.();
  };
  return (
    <div className="speed-pick">
      <p className="speed-pick-title">Quel est le bon panneau ?</p>
      <p className="muted small">
        {fix.place}
        {fix.was !== null ? ` · Copibus disait ${fix.was}` : ""}
      </p>
      <div className="speed-choices">
        {SPEED_CHOICES.map((v) => (
          <button key={v} type="button" className="speed-choice" aria-pressed={fix.kmh === v} aria-label={`${v} kilomètres heure`} onClick={() => end(saveSpeedFix({ ...fix, kmh: v }))}>
            <span className={`speed-sign${v >= 100 ? " is-long" : ""}`}>{v}</span>
          </button>
        ))}
      </div>
      <button type="button" className="btn btn-ghost" onClick={() => end(removeSpeedFix(fix.id))}>
        {fix.kmh === null ? "Ne rien changer" : "Effacer ma correction"}
      </button>
      {failed && <p className="danger small">Ce téléphone n'a pas pu enregistrer.</p>}
    </div>
  );
}

/** The same choice as a card over the driving screen. */
export function SpeedPickCard({ fix, onClose }: { fix: SavedSpeedFix; onClose: () => void }) {
  return (
    <div className="speed-card" role="dialog" aria-label="Corriger la limitation de vitesse">
      <button type="button" className="btn btn-ghost drive-stopcard-close speed-card-close" aria-label="Plus tard" onClick={onClose}>
        <X className="ico" aria-hidden="true" />
      </button>
      <SpeedPick key={fix.id} fix={fix} onDone={onClose} />
    </div>
  );
}

/** Said once, before the first drive with limits on the map. */
export function SpeedNotice({ onOk }: { onOk: () => void }) {
  return (
    <div className="drive-stopcard" role="dialog" aria-label="Limitations de vitesse">
      <p className="speed-pick-title">Vitesses : à titre indicatif</p>
      <p>
        La limitation affichée vient d'une carte libre et peut être fausse ou dépassée. <strong>Seul le panneau sur la route compte.</strong>
      </p>
      <p>Elle est fausse ? Touche le rond, une seule fois. Tu choisis la bonne à l'arrêt.</p>
      <button type="button" className="btn btn-big btn-go" onClick={onOk}>
        J'ai compris
      </button>
    </div>
  );
}

/** In Moi: what is still to choose, and what was corrected. */
export function SpeedFixesCard() {
  const fixes = useSpeedFixes();
  const [open, setOpen] = useState<string | null>(null);
  const waiting = fixes.filter((f) => f.kmh === null).length;
  return (
    <div className="card me-card">
      <p>
        <strong>Vitesses corrigées</strong>
      </p>
      <p className="muted small">
        {fixes.length === 0
          ? "Aucune pour l'instant. En conduite, touche le rond de vitesse quand il est faux ou inconnu."
          : waiting > 0
            ? `${waiting} à compléter : touche la ligne et choisis le bon panneau.`
            : "Touche une ligne pour la changer ou l'effacer."}{" "}
        Les limitations restent indicatives : seul le panneau sur la route compte.
      </p>
      {fixes.map((f) => (
        <div key={f.id} className="speed-row-wrap">
          <button type="button" className="speed-row" aria-expanded={open === f.id} onClick={() => setOpen(open === f.id ? null : f.id)}>
            <span className={`speed-sign${f.kmh === null ? " is-unknown" : f.kmh >= 100 ? " is-long" : ""}`}>{f.kmh ?? "?"}</span>
            <span>
              {f.place}
              <small className="muted">{f.was === null ? "Inconnue avant" : `Copibus disait ${f.was}`}</small>
            </span>
          </button>
          {open === f.id && <SpeedPick fix={f} onDone={() => setOpen(null)} />}
        </div>
      ))}
    </div>
  );
}
