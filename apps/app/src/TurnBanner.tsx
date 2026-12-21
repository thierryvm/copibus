import { ArrowUp, ArrowUpLeft, ArrowUpRight, CornerUpLeft, CornerUpRight, Undo2 } from "lucide-react";
import { TURN_NEAR_M, TURN_SHOWN_M, formatDistance, type NextTurn, type TurnSign } from "@copibus/core";

const ARROWS = { left: CornerUpLeft, right: CornerUpRight, "slight-left": ArrowUpLeft, "slight-right": ArrowUpRight, uturn: Undo2 } as const;

/** Under this the bus is in the turn: a distance would only flicker. */
const HERE_M = 20;

function TurnIcon({ sign }: { sign: TurnSign }) {
  if (sign.icon !== "roundabout") {
    const Arrow = ARROWS[sign.icon];
    return <Arrow className="turn-ico" aria-hidden="true" />;
  }
  // Traffic turns anticlockwise here; the exit number sits in the middle, no direction is guessed.
  return (
    <svg className="turn-ico" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5" />
      {sign.exit !== undefined && (
        <text x="12" y="15.9" textAnchor="middle">
          {sign.exit}
        </text>
      )}
    </svg>
  );
}

/** The next turn, readable at a glance. Not announced to screen readers live: Ève already says it. */
export function TurnBanner({ turn }: { turn: NextTurn }) {
  if (turn.distance > TURN_SHOWN_M) {
    return (
      <div className="turn turn-far">
        <ArrowUp className="turn-ico" aria-hidden="true" />
        <div className="turn-text">
          <p className="turn-label">Suis le tracé</p>
          <p className="turn-later">Prochaine consigne : {formatDistance(turn.distance)}</p>
        </div>
      </div>
    );
  }
  return (
    <div className={`turn${turn.distance <= TURN_NEAR_M ? " is-near" : ""}`}>
      <TurnIcon sign={turn.sign} />
      <div className="turn-text">
        <p className="turn-dist">{turn.distance <= HERE_M ? "Ici" : formatDistance(turn.distance)}</p>
        <p className="turn-label">{turn.sign.label}</p>
      </div>
      {turn.then && (
        <p className="turn-then">
          <TurnIcon sign={turn.then} /> puis {turn.then.label.charAt(0).toLowerCase() + turn.then.label.slice(1)}
        </p>
      )}
    </div>
  );
}
