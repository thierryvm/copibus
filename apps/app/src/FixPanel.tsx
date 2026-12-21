import { useId, useState } from "react";
import { Pencil } from "lucide-react";
import { FILMS, courseFront, findFilm, type DutyEntry } from "@copibus/core";
import { useConfirm } from "./Confirm.tsx";
import { type Correction, saveCorrection } from "./corrections.ts";

/** Films of the course's own line, for the suggestion list. */
function filmsOf(line: string | undefined): Array<[string, string]> {
  return Object.entries(FILMS)
    .filter(([, f]) => line !== undefined && f.line === line)
    .map(([code, f]): [string, string] => [code, f.label])
    .sort((a, b) => a[0].localeCompare(b[0], "fr", { numeric: true }));
}

/**
 * Under a step: what the driver corrected (with the sheet's value struck
 * through), and a small form to correct the film, the platform or add a note.
 */
export function FixPanel({ versionId, index, sheet, fix }: { versionId: string; index: number; sheet: DutyEntry; fix: Correction | null }) {
  const [editing, setEditing] = useState(false);
  const [film, setFilm] = useState(fix?.film ?? "");
  const [platform, setPlatform] = useState(fix?.platform ?? "");
  const [note, setNote] = useState(fix?.note ?? "");
  const [failed, setFailed] = useState(false);
  const [ask, confirmSheet] = useConfirm();
  const id = useId();
  const isCourse = sheet.kind === "COM";
  const sheetFront = isCourse ? courseFront(sheet) : null;
  const options = isCourse ? filmsOf(sheet.line) : [];

  const open = () => {
    setFilm(fix?.film ?? "");
    setPlatform(fix?.platform ?? "");
    setNote(fix?.note ?? "");
    setFailed(false);
    setEditing(true);
  };
  const save = () => {
    const ok = saveCorrection(versionId, index, sheet.start, { film: film.replace(/\D/g, "") || undefined, platform: platform || undefined, note: note || undefined });
    setFailed(!ok);
    if (ok) setEditing(false);
  };
  const undo = async () => {
    if (!(await ask({ title: "Effacer ta correction ?", text: "Girouette, quai et note que tu as ajoutés sont effacés. Ève reprend ce que dit la feuille.", ok: "Effacer" }))) return;
    setFailed(!saveCorrection(versionId, index, sheet.start, null));
    setEditing(false);
  };

  return (
    <div className="fix">
      {confirmSheet}
      {fix && !editing && (
        <div className="fix-card" role="note">
          <p className="fix-title"><Pencil className="ico" aria-hidden="true" /> Corrigé par toi</p>
          {fix.film !== undefined && (
            <p className="small">
              Girouette <strong>{fix.film}</strong>
              {sheetFront && (
                <>
                  {" "}
                  · feuille : <s>{sheetFront}</s>
                </>
              )}
            </p>
          )}
          {(fix.platform || fix.note) && (
            <p className="small muted">
              {fix.platform && fix.note ? "Quai et note" : fix.platform ? "Quai" : "Note"} ajouté{fix.platform && fix.note ? "s" : ""} dans la consigne ci-dessus. Les arrêts restent ceux du TEC.
            </p>
          )}
        </div>
      )}
      {editing ? (
        <form
          className="fix-form"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <p className="fix-title">Corriger cette étape</p>
          <p className="muted small">Gardé sur ce téléphone, pour chaque jour de cette version. Les heures et les arrêts restent ceux du TEC.</p>
          {isCourse && (
            <label className="scan-field">
              <span className="small muted">Girouette (numéro du film){sheet.film ? ` · feuille : ${sheet.film}` : ""}</span>
              <input inputMode="numeric" list={`${id}-films`} value={film} maxLength={4} onChange={(e) => setFilm(e.target.value.replace(/\D/g, ""))} placeholder={sheet.film ?? "ex. 408"} />
              <datalist id={`${id}-films`}>
                {options.map(([code, label]) => (
                  <option key={code} value={code}>
                    {label}
                  </option>
                ))}
              </datalist>
              {film && <span className="small">{findFilm(film) ? `→ ${findFilm(film)?.label}` : "Numéro absent de la liste des films du dépôt"}</span>}
            </label>
          )}
          <label className="scan-field">
            <span className="small muted">Quai réellement utilisé (si différent)</span>
            <input value={platform} maxLength={20} onChange={(e) => setPlatform(e.target.value)} placeholder="ex. D" />
          </label>
          <label className="scan-field">
            <span className="small muted">Note (Ève la lira à l'annonce)</span>
            <textarea value={note} maxLength={200} rows={2} onChange={(e) => setNote(e.target.value)} placeholder="ex. entrer par la rue Haftay" />
          </label>
          {failed && <p className="danger small">Ce téléphone n'a pas pu enregistrer la correction.</p>}
          <div className="fix-actions">
            <button type="submit" className="btn">
              Enregistrer
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setEditing(false)}>
              Fermer
            </button>
          </div>
          {fix && (
            <button type="button" className="btn btn-ghost fix-undo" onClick={() => void undo()}>
              Annuler ma correction (revenir à la feuille)
            </button>
          )}
        </form>
      ) : (
        // A quiet link, not a button on every step: it is the exception, not the day's action.
        <button type="button" className="link-btn fix-open" onClick={open}>
          {fix ? "Modifier ma correction" : "Une erreur ? Corriger cette étape"}
        </button>
      )}
      {failed && !editing && <p className="danger small">Ce téléphone n'a pas pu enregistrer.</p>}
    </div>
  );
}
