/**
 * The trip being prepared in the free GPS: its stops in order (a special
 * service along several stations), the bus route found, and the buttons to
 * drive it, simulate it or keep it for another day.
 */
import { useState } from "react";
import { ArrowUp, Navigation, Play, Plus, Save, TriangleAlert, X } from "lucide-react";
import { formatDistance, vehicleLimits, type NavRoute, type Place, type VehicleKind, NAV_MAX_STOPS } from "@copibus/core";

export type Plan =
  | { state: "idle" }
  | { state: "routing" }
  | { state: "ready"; route: NavRoute; from: "gps" | "depot" }
  | { state: "error"; text: string };

export const duration = (s: number) => (s < 3600 ? `${Math.max(1, Math.round(s / 60))} min` : `${Math.floor(s / 3600)} h ${String(Math.round((s % 3600) / 60)).padStart(2, "0")}`);

export function TripPlan({
  stops,
  plan,
  vehicle,
  adding,
  onRemove,
  onMoveUp,
  onAdd,
  onClear,
  onGo,
  onSave,
}: {
  stops: readonly Place[];
  plan: Plan;
  vehicle: VehicleKind;
  adding: boolean;
  onRemove: (i: number) => void;
  onMoveUp: (i: number) => void;
  onAdd: () => void;
  onClear: () => void;
  onGo: (simulate: boolean) => void;
  onSave: (name: string) => void;
}) {
  const [name, setName] = useState("");
  const [saved, setSaved] = useState(false);
  const several = stops.length > 1;
  return (
    <div className="card goto-plan" role="status">
      <ol className="goto-stops" aria-label="Étapes du trajet">
        {stops.map((s, i) => (
          <li key={`${s.name}:${s.lat}:${i}`} className="goto-stop">
            <span className="goto-stop-n" aria-hidden="true">
              {several ? i + 1 : "→"}
            </span>
            <span className="goto-place-text">
              <strong>{s.name}</strong>
              {s.detail && <span className="muted small">{s.detail}</span>}
            </span>
            {i > 0 && (
              <button type="button" className="btn btn-ghost goto-icon" onClick={() => onMoveUp(i)} aria-label={`Monter ${s.name}`}>
                <ArrowUp className="ico" aria-hidden="true" />
              </button>
            )}
            <button type="button" className="btn btn-ghost goto-icon" onClick={() => onRemove(i)} aria-label={`Retirer ${s.name}`}>
              <X className="ico" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ol>
      {plan.state === "routing" && <p className="muted">Calcul de l'itinéraire bus…</p>}
      {plan.state === "error" && <p className="alert-text">{plan.text}</p>}
      {plan.state === "ready" && (
        <>
          <p className="goto-summary">
            {formatDistance(plan.route.lengthM)} · environ {plan.route.durationS > 0 ? duration(plan.route.durationS) : "?"}
          </p>
          <p className="muted small">Calculé pour un bus : {vehicleLimits(vehicle)}.</p>
          {plan.from === "depot" && <p className="muted small">Position introuvable : itinéraire calculé depuis le dépôt de Banneux (simulation seulement).</p>}
          <p className="goto-signs">
            <TriangleAlert className="ico" aria-hidden="true" />
            <span>Vérifie toujours la signalisation : la carte peut ignorer un chantier, une hauteur ou une limite récente.</span>
          </p>
          <div className="free-pair">
            <button type="button" className="btn btn-big btn-go" onClick={() => onGo(false)} disabled={plan.from === "depot"}>
              <Navigation className="ico" aria-hidden="true" /> Guider
            </button>
            <button type="button" className="link-btn free-sim" onClick={() => onGo(true)}>
              <Play className="ico" aria-hidden="true" /> Simuler
            </button>
          </div>
        </>
      )}
      <div className="goto-plan-tools">
        {stops.length < NAV_MAX_STOPS && (
          <button type="button" className="btn btn-ghost" aria-pressed={adding} onClick={onAdd}>
            <Plus className="ico" aria-hidden="true" /> {adding ? "Cherche l'étape ci-dessus" : "Ajouter une étape"}
          </button>
        )}
        <button type="button" className="link-btn" onClick={onClear}>
          Nouveau trajet
        </button>
      </div>
      <form
        className="goto-save"
        onSubmit={(e) => {
          e.preventDefault();
          onSave(name);
          setSaved(true);
        }}
      >
        <label className="free-field free-field-wide">
          <span className="small">Enregistrer ce trajet (sur ce téléphone)</span>
          <input
            value={name}
            maxLength={60}
            autoComplete="off"
            placeholder="ex. Navette SNCB Verviers – Liège"
            onChange={(e) => {
              setName(e.target.value);
              setSaved(false);
            }}
          />
        </label>
        <button type="submit" className="btn btn-ghost">
          <Save className="ico" aria-hidden="true" /> {saved ? "Enregistré" : "Enregistrer"}
        </button>
      </form>
    </div>
  );
}
