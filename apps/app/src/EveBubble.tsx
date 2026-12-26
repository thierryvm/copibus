import { X } from "lucide-react";
import { idleMood } from "@copibus/core";
import type { ReactNode } from "react";
import { EveAvatar, useEveSpeaking } from "./Mascot.tsx";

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

/** On the driving map: Ève's face as one big button; one touch asks, the answer takes its place. */
export function EveBubble({ open, text, onAsk, onClose, className = "" }: { open: boolean; text: string | null; onAsk: () => void; onClose: () => void; className?: string }) {
  const voice = useEveSpeaking();
  if (open) return <EveAnswerCard text={text} onClose={onClose} className={className} />;
  return (
    <button type="button" className={`eve-ask ${className}`.trim()} aria-label="Demander à Ève où en est ma correspondance" onClick={onAsk}>
      <EveAvatar mood={idleMood(voice)} talking={voice !== null} />
    </button>
  );
}
