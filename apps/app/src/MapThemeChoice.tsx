import { MAP_THEMES, type MapTheme } from "./mapTheme.ts";

/** Auto / Sombre / Claire, three big buttons side by side. */
export function MapThemeChoice({ value, onChange }: { value: MapTheme; onChange: (t: MapTheme) => void }) {
  return (
    <div className="seg seg-3" role="radiogroup" aria-label="Couleur de la carte en conduite">
      {MAP_THEMES.map((t) => (
        <button
          key={t.id}
          type="button"
          role="radio"
          aria-checked={value === t.id}
          className={value === t.id ? "is-on" : undefined}
          onClick={() => onChange(t.id)}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}
