import { Check } from "lucide-react";
import type { DutyVersion } from "@copibus/core";
import { useConfirm } from "./Confirm.tsx";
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
  const [ask, confirmSheet] = useConfirm();
  const replaceKnown = async () => {
    const yes = await ask({
      title: "Remplacer la version connue ?",
      text: "Seulement si ta feuille a vraiment changé. Copibus suivra ta lecture à la place de la version vérifiée. Tu pourras annuler juste après.",
      ok: "Remplacer",
    });
    if (yes) onSave(true);
  };
  const differs = impact !== null && impact.catalogue.length > 0 && !impact.identical;
  return (
    <div className="scan-actions">
      {differs ? (
        <>
          {/* The checked version is the safe answer, so it is the button that stands out. */}
          <button type="button" className="btn" onClick={onRetake}>
            Garder la version connue
          </button>
          <button type="button" className="btn btn-ghost" disabled={disabled} onClick={() => void replaceKnown()}>
            C'est une mise à jour
          </button>
          {confirmSheet}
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
            <p className="small">Le service {c.label} est déjà connu : mêmes courses, mêmes heures. Rien à faire.</p>
          </div>
        ) : (
          <div key={`c-${c.version.id}`} className="card warn-card" role="status">
            <p>
              <strong>Copibus connaît déjà le service {c.label}</strong>
            </p>
            <p className="small">Ta lecture diffère sur {c.differences.length} point(s) :</p>
            <Differences items={c.differences} />
            <p className="small">
              Regarde d'abord le type de jour ci-dessus : un congé scolaire et un jour d'école n'ont pas la même feuille. Dans le doute, garde la
              version connue. Ta feuille a vraiment changé ? Touche « C'est une mise à jour » : l'ancienne reste dans l'historique et tu peux
              annuler juste après.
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
