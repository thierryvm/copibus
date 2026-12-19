import { useEffect, useState } from "react";
import { rankVoices, voiceLabel } from "@copibus/core";
import { pickFrenchVoice, sayNow } from "./Mascot.tsx";
import { VOICE_KEY, VOICE_SPEED_KEY, readVoiceChoice, writeVoiceChoice } from "./settings.ts";

/** What Ève says to let the driver judge a voice: a real announcement, with a pause and a place name. */
export const VOICE_SAMPLE = "Bonjour, ici Ève. Dans 300 mètres, au rond-point, prends la deuxième sortie. Prochain arrêt : Louveigné, Tilleul.";

/** The device's French voices, best first, updated when the browser loads them (late on Chrome and Android). */
function useFrenchVoices(): SpeechSynthesisVoice[] {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  useEffect(() => {
    const synth = window.speechSynthesis as SpeechSynthesis | undefined;
    if (!synth) return;
    const read = () => setVoices(rankVoices(synth.getVoices()));
    read();
    synth.addEventListener("voiceschanged", read);
    return () => synth.removeEventListener("voiceschanged", read);
  }, []);
  return voices;
}

/** Moi, « Ève et la voix »: pick the voice and the speed, and hear them at once. */
export function VoiceCard() {
  const voices = useFrenchVoices();
  const [choice, setChoice] = useState(readVoiceChoice);
  // Read at each render: it follows the voice list (loaded late on Android) and the choice.
  const synth = window.speechSynthesis as SpeechSynthesis | undefined;
  const current = voices.length > 0 && synth ? (pickFrenchVoice(synth)?.name ?? null) : null;

  const change = (key: typeof VOICE_KEY | typeof VOICE_SPEED_KEY, value: string) => {
    writeVoiceChoice(key, value);
    setChoice(readVoiceChoice());
    // Heard at once: the change is judged by ear, and the tap unlocks speech on iOS.
    sayNow(VOICE_SAMPLE);
  };

  return (
    <div className="me-voice">
      <p className="small">
        Voix utilisée : <strong>{current ?? "voix française du téléphone"}</strong>
      </p>
      {voices.length > 1 && (
        <label className="small me-voice-field">
          Voix d'Ève
          <select value={choice.voice ?? ""} onChange={(e) => change(VOICE_KEY, e.target.value)}>
            <option value="">Automatique : la meilleure voix de femme (conseillé)</option>
            {voices.map((v) => (
              <option key={v.voiceURI || v.name} value={v.voiceURI || v.name}>
                {voiceLabel(v)}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="small me-voice-field">
        Débit
        <select value={choice.speed} onChange={(e) => change(VOICE_SPEED_KEY, e.target.value === "normal" ? "" : e.target.value)}>
          <option value="lent">Posé</option>
          <option value="normal">Normal</option>
          <option value="rapide">Rapide</option>
        </select>
      </label>
      <button type="button" className="btn btn-ghost" onClick={() => sayNow(VOICE_SAMPLE)}>
        Essayer la voix
      </button>
      <p className="muted small">
        Sur iPhone, une page web n'a droit qu'aux voix de base (Thomas, Amélie) : les voix « premium » comme Aude restent réservées aux apps. Sur Android et
        sur PC, choisis une voix marquée « naturelle » si tu en vois une.
      </p>
    </div>
  );
}
