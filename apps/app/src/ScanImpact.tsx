import { Check } from "lucide-react";
import type { DutyVersion } from "@copibus/core";
import { useDuties } from "./data.ts";
import { scanImpact, type ScanImpact } from "./scanSave.ts";

/** What saving this reading would change, for the version as corrected on screen. */
export function useScanImpact(version: DutyVersion | null): ScanImpact | null {
  const { raw, bundled } = useDuties();
  return version ? scanImpact(raw, bundled ?? null, version) : null;
}

/**
 * The save buttons. Identical to the catalogue: nothing to save. Different
 * from the catalogue: the driver says whether the sheet changed ("C'est une
 * mise à jour", the reading then wins) or keeps the known version.
 */
export function SaveButtons({
  impact,
  disabled,
  retakeLabel,
  onRetake,
  onSave,
}: {
  impact: ScanImpact | null;
  disabled: boolean;
  retakeLabel: string;
  onRetake: () => void;
  onSave: (update: boolean) => void;
}) {
  const differs = impact !== null && impact.catalogue.length > 0 && !impact.identical;
  return (
    <div className="scan-actions">
      {differs ? (
        <>
          <button type="button" className="btn btn-ghost" onClick={onRetake}>
            Garder la version connue
          </button>
          <button type="button" className="btn" disabled={disabled} onClick={() => onSave(true)}>
            C'est une mise à jour
          </button>
        </>
      ) : (
        <>
          <button type="button" className="btn btn-ghost" onClick={onRetake}>
            {retakeLabel}
          </button>
          <button type="button" className="btn" disabled={disabled || impact?.identical === true} onClick={() => onSave(false)}>
            {impact?.identical ? "Rien à enregistrer" : impact && impact.replaced.length > 0 ? "Remplacer ma version" : "Enregistrer la version"}
          </button>
        </>
      )}
    </div>
  );
}

function Differences({ items }: { items: readonly string[] }) {
  const shown = items.slice(0, 8);
  return (
    <ul className="scan-checks">
      {shown.map((d) => (
        <li key={d}>{d}</li>
      ))}
      {items.length > shown.length && <li>… et {items.length - shown.length} autre(s).</li>}
    </ul>
  );
}

/** Tells the driver, before saving, what the catalogue already knows and what the save would replace. */
export function ScanImpactCards({ impact }: { impact: ScanImpact | null }) {
  if (!impact) return null;
  return (
    <>
      {impact.catalogue.map((c) =>
        c.differences.length === 0 ? (
          <div key={`c-${c.version.id}`} className="card me-card" role="status">
            <p>
              <strong><Check className="ico ico-ok" aria-hidden="true" /> Identique au catalogue de Copibus</strong>
            </p>
            <p className="small">Le service {c.label} est déjà connu, tâche par tâche. Rien à faire.</p>
          </div>
        ) : (
          <div key={`c-${c.version.id}`} className="card warn-card" role="status">
            <p>
              <strong>Copibus connaît déjà le service {c.label}</strong>
            </p>
            <p className="small">Ta lecture diffère sur {c.differences.length} point(s) :</p>
            <Differences items={c.differences} />
            <p className="small">
              La farde ou le planning a changé ? Touche « C'est une mise à jour » : ta lecture remplace l'ancienne version, gardée dans
              l'historique, et tu peux annuler juste après. Sinon, c'est sans doute une erreur de lecture : garde la version connue ou corrige
              les lignes.
            </p>
          </div>
        ),
      )}
      {impact.replaced.map((c) => (
        <div key={`r-${c.version.id}`} className="card warn-card" role="alert">
          <p>
            <strong>Tu as déjà enregistré le service {c.label} sur ce téléphone</strong>
          </p>
          {c.differences.length === 0 ? (
            <p className="small">Ta lecture est identique : l'enregistrer ne change rien.</p>
          ) : (
            <>
              <p className="small">Enregistrer remplace cette version. Ce qui change :</p>
              <Differences items={c.differences} />
            </>
          )}
          <p className="small">Tu pourras annuler juste après si tu te trompes.</p>
        </div>
      ))}
    </>
  );
}
