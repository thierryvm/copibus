import { useEffect, useState } from "react";
import { chatLine, rankVoices, voiceLabel, type EveMood, type Presence, type Tone } from "@copibus/core";
import { CLOUD_VOICES, cloudVoiceLabel } from "./cloudVoice.ts";
import { EveAvatar, pickFrenchVoice, sayNow, useEveSpeaking } from "./Mascot.tsx";
import { VOICE_KEY, VOICE_SPEED_KEY, readPresence, readVoiceChoice, writePresence, writeVoiceChoice } from "./settings.ts";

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

/** What Ève says when the driver picks how present she is: a taste of each. */
export const PRESENCE_SAMPLES: Readonly<Record<Presence, string>> = {
  discrete: "D'accord, je ne dis que l'essentiel.",
  normale: "D'accord, l'essentiel, et un petit mot de temps en temps.",
  bavarde: "Super ! Je vais te tenir compagnie. Promis, jamais pendant une manœuvre.",
};

/** Ève's six moods, when each shows, and what she says when the driver taps it to try. */
export const MOODS: readonly { mood: EveMood; name: string; when: string; sample: string; tone: Tone }[] = [
  { mood: "repos", name: "Au repos", when: "Pendant les pauses, la coupure, avant la prise de service.", sample: "Je me repose, mais je garde un œil sur l'heure.", tone: "detente" },
  { mood: "parle", name: "Elle parle", when: "À chaque annonce : arrêt, virage, départ.", sample: "Prochain arrêt : Louveigné, Tilleul.", tone: "info" },
  { mood: "encourage", name: "Contente", when: "Quand elle plaisante, à la pause café, en fin de service.", sample: "", tone: "detente" },
  { mood: "ecoute", name: "Attentive", when: "Une correspondance arrive à l'arrêt suivant.", sample: "Correspondance au prochain arrêt : je surveille l'autre bus.", tone: "info" },
  { mood: "reflechit", name: "Elle réfléchit", when: "Quand elle prépare ta journée (carte, tracés, voix).", sample: "Je prépare ta journée, un petit instant.", tone: "info" },
  { mood: "alerte", name: "Inquiète", when: "Hors du tracé, ou 5 minutes de retard ou plus.", sample: "Hors itinéraire.", tone: "alerte" },
];

/** Moi: the six moods side by side, each alive; a tap makes her say something in that mood. */
export function MoodsCard() {
  const speaking = useEveSpeaking();
  const [tapped, setTapped] = useState<EveMood | null>(null);
  const say = (m: (typeof MOODS)[number]) => {
    setTapped(m.mood);
    sayNow(m.sample || chatLine("route"), m.tone);
  };
  return (
    <div className="eve-moods">
      <p className="small">Touche une humeur : Ève la joue tout de suite, et le bouton Ève en bas de l'écran fait pareil.</p>
      <ul className="eve-moods-grid">
        {MOODS.map((m) => (
          <li key={m.mood}>
            <button type="button" className="eve-mood" onClick={() => say(m)}>
              <EveAvatar mood={m.mood} talking={speaking !== null && tapped === m.mood} className="eve-mood-face" />
              <span className="eve-mood-text">
                <strong>{m.name}</strong>
                <span className="muted small">{m.when}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Moi, « Ève et la voix »: pick the voice and the speed, and hear them at once. */
export function VoiceCard() {
  const voices = useFrenchVoices();
  const [choice, setChoice] = useState(readVoiceChoice);
  const [presence, setPresence] = useState(readPresence);
  // Read at each render: it follows the voice list (loaded late on Android) and the choice.
  const synth = window.speechSynthesis as SpeechSynthesis | undefined;
  const local = voices.length > 0 && synth ? (pickFrenchVoice(synth)?.name ?? null) : null;
  const cloud = cloudVoiceLabel(choice.voice);

  const change = (key: typeof VOICE_KEY | typeof VOICE_SPEED_KEY, value: string) => {
    writeVoiceChoice(key, value);
    setChoice(readVoiceChoice());
    // Heard at once: the change is judged by ear, and the tap unlocks speech on iOS.
    sayNow(VOICE_SAMPLE);
  };

  return (
    <div className="me-voice">
      <MoodsCard />
      <p className="small">
        Voix utilisée : <strong>{cloud ?? local ?? "voix française du téléphone"}</strong>
        {cloud !== null && <> (sans connexion : {local ?? "voix française du téléphone"})</>}
      </p>
      <label className="small me-voice-field">
        Voix d'Ève
        <select value={choice.voice ?? ""} onChange={(e) => change(VOICE_KEY, e.target.value)}>
          <option value="">Automatique : Charline, voix belge naturelle (conseillé)</option>
          {CLOUD_VOICES.slice(1).map((v) => (
            <option key={v.id} value={v.id}>
              {v.label}
            </option>
          ))}
          {voices.map((v) => (
            <option key={v.voiceURI || v.name} value={v.voiceURI || v.name}>
              {voiceLabel(v)}
            </option>
          ))}
        </select>
      </label>
      <label className="small me-voice-field">
        Débit
        <select value={choice.speed} onChange={(e) => change(VOICE_SPEED_KEY, e.target.value === "normal" ? "" : e.target.value)}>
          <option value="lent">Posé</option>
          <option value="normal">Normal</option>
          <option value="rapide">Rapide</option>
        </select>
      </label>
      <label className="small me-voice-field">
        Présence d'Ève
        <select
          value={presence}
          onChange={(e) => {
            const value = e.target.value as Presence;
            writePresence(value);
            setPresence(value);
            sayNow(PRESENCE_SAMPLES[value], "detente");
          }}
        >
          <option value="discrete">Discrète : seulement l'essentiel</option>
          <option value="normale">Normale : un petit mot de temps en temps</option>
          <option value="bavarde">Bavarde : elle te tient compagnie</option>
        </select>
      </label>
      <button type="button" className="btn btn-ghost" onClick={() => sayNow(VOICE_SAMPLE)}>
        Essayer la voix
      </button>
      <p className="muted small">
        Avec une connexion, Ève parle avec une voix belge naturelle (Charline ou Gérard). Sans réseau, elle reprend la voix du téléphone : sur iPhone,
        seulement les voix de base (Thomas, Amélie).
      </p>
      <p className="muted small">
        Présence : Ève ne plaisante jamais pendant une alerte, un virage, une correspondance ou à l'approche d'un arrêt. Bavarde, elle parle après environ
        7 minutes de calme ; normale, après 15 minutes ; discrète, jamais.
      </p>
    </div>
  );
}
