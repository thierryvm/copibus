import { useState } from "react";
import { clearVoiceLog, describeCut, exportVoiceLog, readVoiceLog, type VoiceCut } from "./voiceLog.ts";

/** Moi, « Ève et la voix »: the journal of voice cuts, kept on the phone, readable and exportable. */
export function VoiceLogCard() {
  const [cuts, setCuts] = useState<VoiceCut[]>(readVoiceLog);
  const [note, setNote] = useState<string | null>(null);

  const exportFile = async () => {
    const name = `copibus-coupures-voix-${new Date().toISOString().slice(0, 10)}.json`;
    const file = new File([exportVoiceLog(cuts)], name, { type: "application/json" });
    const phone = window.matchMedia("(pointer: coarse)").matches;
    if (phone && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: "Coupures de voix d'Ève" });
        return;
      } catch (e) {
        if (e instanceof DOMException && e.name === "AbortError") return;
      }
    }
    const url = URL.createObjectURL(file);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    setNote(`Fichier « ${name} » enregistré (dossier Téléchargements).`);
  };

  const clear = () => {
    clearVoiceLog();
    setCuts([]);
    setNote(null);
  };

  return (
    <div className="me-voice-log">
      <h3 className="me-title">Coupures de voix</h3>
      <p className="muted small">
        Quand Ève est coupée ou n'a pas fini une phrase, Copibus le note sur ton téléphone : heure, lieu approximatif, course, phrase prévue, voix et
        cause. Rien n'est envoyé : tu peux exporter le fichier pour qu'on l'analyse.
      </p>
      <p className="small">{cuts.length === 0 ? "Aucune coupure notée." : `${cuts.length} coupure${cuts.length > 1 ? "s" : ""} notée${cuts.length > 1 ? "s" : ""}.`}</p>
      {cuts.length > 0 && (
        <ul className="small" aria-label="Dernières coupures">
          {cuts
            .slice(-8)
            .reverse()
            .map((c) => (
              <li key={`${c.at}-${c.text}`}>{describeCut(c)}</li>
            ))}
        </ul>
      )}
      <div className="row">
        <button type="button" className="btn btn-ghost" onClick={() => void exportFile()} disabled={cuts.length === 0}>
          Exporter le journal
        </button>
        <button type="button" className="btn btn-ghost" onClick={clear} disabled={cuts.length === 0}>
          Effacer
        </button>
      </div>
      {note && <p className="muted small">{note}</p>}
    </div>
  );
}
