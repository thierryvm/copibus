import { useEffect, useState, useSyncExternalStore } from "react";
import { browserWakeLockEnv, createWakeLockController, type WakeLockController, type WakeLockState } from "./wakeLock.ts";

function useWakeLock(): { state: WakeLockState; controller: WakeLockController } {
  const [controller] = useState(() => createWakeLockController(browserWakeLockEnv()));
  useEffect(() => () => controller.dispose(), [controller]);
  const state = useSyncExternalStore(controller.subscribe, controller.state, controller.state);
  return { state, controller };
}

const STATUS: Record<WakeLockState, string> = {
  unsupported: "",
  off: "L'écran peut se mettre en veille.",
  pending: "Activation…",
  on: "L'écran reste allumé tant que Copibus est ouvert.",
  lost: "Coupé pendant que Copibus était caché : il revient dès que tu rouvres l'app.",
  error: "Le téléphone a refusé (mode économie d'énergie ?). Utilise le réglage ci-dessous.",
};

export function ScreenOnCard() {
  const { state, controller } = useWakeLock();
  const active = state === "on" || state === "pending" || state === "lost";

  return (
    <div className="card screen-on">
      <p>
        <strong>Écran allumé pendant le service</strong>
      </p>
      {state === "unsupported" ? (
        <p>Ce téléphone ne permet pas à Copibus de garder l'écran allumé. Utilise le réglage ci-dessous.</p>
      ) : (
        <>
          <button
            type="button"
            className="btn btn-ghost"
            aria-pressed={active}
            onClick={() => void (active ? controller.disable() : controller.enable())}
          >
            {active ? "Laisser l'écran se mettre en veille" : "Garder l'écran allumé"}
          </button>
          <p className="muted small" role="status">
            {STATUS[state]}
          </p>
        </>
      )}
      <p className="muted small">
        Le plus sûr sur iPhone : Réglages → Luminosité et affichage → Verrouillage automatique → Jamais, et le
        téléphone branché sur le chargeur. Remets le réglage après ton service.
      </p>
    </div>
  );
}
