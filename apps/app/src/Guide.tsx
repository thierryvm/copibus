import { useState, type ReactNode } from "react";
import { Check } from "lucide-react";
import { GUIDE, type GuideStep } from "./guideContent.ts";
import { useFlag } from "./settings.ts";
import { Illustration } from "./Illustration.tsx";

/** The guide in Moi: first steps to tick once, then how-tos to look up. Same on iPhone and Android. */

const KEY = (id: string) => `copibus.guide.${id}`;

/** French quotes, colons and question marks never start or end a line alone. */
const nbsp = (text: string) => text.replace(/« /g, "«\u00a0").replace(/ ([»:?;])/g, "\u00a0$1");

function Body({ step, children }: { step: GuideStep; children?: ReactNode }) {
  return (
    <div className="guide-body">
      {step.lines.map((l) => (
        <p key={l} className="small">
          {nbsp(l)}
        </p>
      ))}
      {(step.go || children) && (
        <div className="plan-actions">
          {step.go && (
            <a className="btn btn-ghost" href={step.go.href}>
              {step.go.label}
            </a>
          )}
          {children}
        </div>
      )}
    </div>
  );
}

/** A step to do once: numbered, ticked when done. */
function Step({ step, n }: { step: GuideStep; n: number }) {
  const [done, setDone] = useFlag(KEY(step.id));
  return (
    <li className={`guide-step${done ? " is-done" : ""}`}>
      <details>
        <summary>
          <span className="guide-num" aria-hidden="true">
            {done ? <Check className="ico" aria-hidden="true" /> : n}
          </span>
          <span className="guide-step-title">{step.title}</span>
          <span className="step-chevron" aria-hidden="true" />
        </summary>
        <Body step={step}>
          <button type="button" className="btn" onClick={() => setDone(!done)}>
            {done ? "À refaire" : "C'est fait"}
          </button>
        </Body>
      </details>
    </li>
  );
}

/** A how-to: opened when needed, nothing to tick. */
function Topic({ step }: { step: GuideStep }) {
  return (
    <li className="guide-step guide-topic">
      <details>
        <summary>
          <span className="guide-step-title">{step.title}</span>
          <span className="step-chevron" aria-hidden="true" />
        </summary>
        <Body step={step} />
      </details>
    </li>
  );
}

export function GuideCard() {
  const [open, setOpen] = useState(false);
  return (
    <details className="card me-card guide" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <span className="guide-title">
          <strong>Guide de Copibus</strong>
          <span className="muted small">Bien démarrer, conduire, retrouver une fonction</span>
        </span>
        <span className="guide-open" aria-hidden="true">
          <span className="guide-open-text">{open ? "Fermer" : "Ouvrir"}</span>
          <span className="step-chevron" />
        </span>
      </summary>
      <Illustration name="guide" />
      <p className="muted small">Touche une ligne pour voir comment faire.</p>
      {GUIDE.map((g) => (
        <section key={g.id} aria-labelledby={`guide-${g.id}`}>
          <h2 id={`guide-${g.id}`} className="me-title guide-group">
            {g.title}
          </h2>
          <ol className="guide-steps" role="list">
            {g.steps.map((s, i) => (g.once ? <Step key={s.id} step={s} n={i + 1} /> : <Topic key={s.id} step={s} />))}
          </ol>
        </section>
      ))}
    </details>
  );
}
