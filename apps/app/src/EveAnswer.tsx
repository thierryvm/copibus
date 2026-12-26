import { X } from "lucide-react";
import type { ReactNode } from "react";

/** How long an answer waits for the live position of the buses. */
export const ASK_WAIT_MS = 4_000;
/** How long an answer stays on the driving screen. */
export const ANSWER_SHOWN_MS = 25_000;

/** Ève's answer, written: what she says must also be readable with the voice off. */
export function EveAnswerCard({ text, onClose, children, className = "" }: { text: string | null; onClose: () => void; children?: ReactNode; className?: string }) {
  return (
    <div className={`eve-answer ${className}`.trim()} role="status">
      <p>
        <strong>Ève :</strong> {text ?? "Je regarde…"}
      </p>
      <button type="button" className="btn btn-ghost eve-answer-close" aria-label="Fermer la réponse" onClick={onClose}>
        <X className="ico" aria-hidden="true" />
      </button>
      {children}
    </div>
  );
}
