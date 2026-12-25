import { useState } from "react";

/** A secret typed by the driver, hidden unless asked. */
export function PassField({ label, value, onChange, autoComplete, help }: { label: string; value: string; onChange: (v: string) => void; autoComplete: string; help?: string }) {
  const [shown, setShown] = useState(false);
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      <span className="field-row">
        <input
          type={shown ? "text" : "password"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
        />
        <button type="button" className="btn btn-ghost field-eye" aria-pressed={shown} onClick={() => setShown(!shown)}>
          {shown ? "Cacher" : "Voir"}
        </button>
      </span>
      {help && <span className="field-help">{help}</span>}
    </label>
  );
}
