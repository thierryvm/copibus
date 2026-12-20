import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

type Ask = { title: string; text: string; ok: string };
type Pending = Ask & { resolve: (yes: boolean) => void };

/**
 * A confirmation in Copibus's own bottom sheet instead of the browser's grey
 * window: `if (!(await ask({...}))) return;` then render `sheet` once.
 */
export function useConfirm(): [(ask: Ask) => Promise<boolean>, ReactNode] {
  const [pending, setPending] = useState<Pending | null>(null);
  const ask = useCallback((a: Ask) => new Promise<boolean>((resolve) => setPending({ ...a, resolve })), []);
  const answer = (yes: boolean) => {
    pending?.resolve(yes);
    setPending(null);
  };
  return [ask, pending ? <ConfirmSheet key={pending.title + pending.text} ask={pending} onAnswer={answer} /> : null];
}

function ConfirmSheet({ ask, onAnswer }: { ask: Ask; onAnswer: (yes: boolean) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const answered = useRef(false);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  const reply = (yes: boolean) => {
    answered.current = true;
    onAnswer(yes);
  };
  return (
    <dialog
      ref={ref}
      className="sheet confirm-sheet"
      aria-labelledby="confirm-title"
      // Escape or a tap on the backdrop: the same as "Annuler".
      onClose={() => {
        if (!answered.current) reply(false);
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) ref.current?.close();
      }}
    >
      <div className="sheet-body">
        <h2 id="confirm-title">{ask.title}</h2>
        <p className="muted">{ask.text}</p>
        <div className="confirm-actions">
          <button type="button" className="btn btn-big btn-danger" onClick={() => reply(true)}>
            {ask.ok}
          </button>
          <button type="button" className="btn btn-big btn-ghost" onClick={() => reply(false)}>
            Annuler
          </button>
        </div>
      </div>
    </dialog>
  );
}
