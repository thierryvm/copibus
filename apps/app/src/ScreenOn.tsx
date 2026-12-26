import { useEffect, useState, useSyncExternalStore } from "react";
import { readFlag, SCREEN_ON_KEY, writeFlag } from "./settings.ts";
import { browserWakeLockEnv, createWakeLockController, type WakeLockController, type WakeLockState } from "./wakeLock.ts";

export function useWakeLock(): { state: WakeLockState; controller: WakeLockController } {
  const [controller] = useState(() => createWakeLockController(browserWakeLockEnv()));
  useEffect(() => controller.watch(), [controller]);
  const state = useSyncExternalStore(controller.subscribe, controller.state, controller.state);
  return { state, controller };
}

let shared: WakeLockController | null = null;

/**
 * The driver's own "keep the screen on" choice: one controller for the whole
 * app, watched for good, so switching tabs never drops it.
 */
function sharedWakeLock(): WakeLockController {
  if (!shared) {
    shared = createWakeLockController(browserWakeLockEnv());
    shared.watch();
  }
  return shared;
}

/** At launch: the choice made in Moi holds until the driver changes it (it was lost at each launch before). */
export function restoreScreenOn(): void {
  if (readFlag(SCREEN_ON_KEY)) void sharedWakeLock().enable();
}

function useSharedWakeLock(): { state: WakeLockState; controller: WakeLockController } {
  const controller = sharedWakeLock();
  const state = useSyncExternalStore(controller.subscribe, controller.state, controller.state);
  return { state, controller };
}

const STATUS: Record<WakeLockState, string> = {
  unsupported: "",
  off: "L'écran peut se mettre en veille.",
  pending: "Activation…",
  on: "L'écran reste allumé tant que Copibus est ouvert, quel que soit l'onglet.",
  lost: "Coupé pendant que Copibus était caché : il revient dès que tu rouvres l'app.",
  error: "Le téléphone a refusé pour l'instant : Copibus réessaie à chaque toucher.",
};

/**
 * Above the driving map (it used to hide the road), only when the phone does not keep the screen on: after a
 * reload Safari wants a touch first, and any touch will do.
 */
export function ScreenOffWarning({ state }: { state: WakeLockState }) {
  const [asked, setAsked] = useState(false);
  if (state !== "error" && state !== "lost") return null;
  return (
    <button type="button" className="btn btn-big drive-screen-on" onClick={() => setAsked(true)}>
      {asked ? "Le téléphone refuse : je réessaie tout seul" : "Garder l'écran allumé"}
    </button>
  );
}

export function ScreenOnCard() {
  const { state, controller } = useSharedWakeLock();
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
            onClick={() => {
              writeFlag(SCREEN_ON_KEY, !active);
              void (active ? controller.disable() : controller.enable());
            }}
          >
            {active ? "Laisser l'écran se mettre en veille" : "Garder l'écran allumé"}
          </button>
          <p className="muted small" role="status">
            {STATUS[state]}
          </p>
        </>
      )}
      <p className="muted small">
        Ton choix est gardé d'une fois à l'autre. L'écran consomme : coupe-le ici si ta batterie est faible, le mode
        conduite garde l'écran allumé de toute façon. En secours sur iPhone : Réglages → Luminosité et affichage →
        Verrouillage automatique → Jamais (bloqué sur 30 secondes en mode économie d'énergie).
      </p>
    </div>
  );
}
