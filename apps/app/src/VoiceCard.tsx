import { useEffect, useState } from "react";
import { chatLine, rankVoices, voiceLabel, type EveMood, type Presence, type Tone } from "@copibus/core";
import { CLOUD_VOICES, cloudVoiceLabel, naturalVoice, unlockCloudAudio } from "./cloudVoice.ts";
import { EveAvatar, pickFrenchVoice, sayNow, useEveSpeaking } from "./Mascot.tsx";
import { DEFAULT_PIPER, PIPER_VOICES, downloadPiper, piperDownloadMb, piperLoaded, piperReady, piperSupported, piperVoiceOf, preparePiper, removePiper } from "./piperVoice.ts";
import { earsReady, removeEars } from "./ears.ts";
import { VoiceLogCard } from "./VoiceLogCard.tsx";
import { VOICE_KEY, VOICE_LOUDNESS_KEY, VOICE_SPEED_KEY, readLoudness, readOwnerCode, readPresence, readVoiceChoice, writeOwnerCode, writePresence, writeVoiceChoice } from "./settings.ts";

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

/**
 * Download of a Piper voice (on-phone, offline): size, progress, and a sample
 * once it is there. Shown while the voice Ève would use is not downloaded yet.
 */
function PiperDownload({ choice, onReady }: { choice: string | null; onReady: () => void }) {
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState(false);
  if (!piperSupported()) return null;
  const voice = piperVoiceOf(choice) ?? DEFAULT_PIPER;
  if (piperReady(voice)) return null;
  const start = () => {
    setError(false);
    setProgress(0);
    downloadPiper(voice, setProgress)
      .then(() => {
        setProgress(null);
        onReady();
      })
      .catch(() => {
        setProgress(null);
        setError(true);
      });
  };
  return (
    <div className="me-voice-download">
      <p className="small">
        Voix naturelle d'Ève sur ton téléphone : <strong>{voice.name}</strong>. Gratuite, elle marche même sans réseau une fois téléchargée.
      </p>
      {progress === null ? (
        <button type="button" className="btn" onClick={start}>
          Télécharger la voix ({piperDownloadMb(voice)} Mo, une seule fois)
        </button>
      ) : (
        <p className="small" role="status">
          Téléchargement… {Math.round(progress * 100)} %
          <progress className="me-voice-progress" max={1} value={progress} />
        </p>
      )}
      <p className="muted small">De préférence en wifi. En attendant, Ève parle avec la voix du téléphone.</p>
      {error && <p className="small">Le téléchargement a échoué (réseau coupé ?). Réessaie un peu plus tard.</p>}
    </div>
  );
}

/** Discreet field for the owner's code: it unlocks Charline, whose quota is his alone. */
function OwnerCode({ onChange }: { onChange: () => void }) {
  const [code, setCode] = useState("");
  const saved = readOwnerCode() !== null;
  return (
    <details className="me-voice-owner small" open={!saved}>
      <summary>Charline, voix belge (réservée) : entrer le code</summary>
      {saved ? (
        <p>
          Code enregistré sur ce téléphone : Ève parle avec Charline quand il y a du réseau.{" "}
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              writeOwnerCode("");
              onChange();
            }}
          >
            Retirer le code
          </button>
        </p>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            writeOwnerCode(code);
            setCode("");
            onChange();
            sayNow(VOICE_SAMPLE);
          }}
        >
          <label className="me-voice-field">
            Code voix
            <input type="password" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} />
          </label>
          <button type="submit" className="btn btn-ghost" disabled={code.trim() === ""}>
            Enregistrer
          </button>
        </form>
      )}
    </details>
  );
}

/** Moi, « Ève et la voix »: pick the voice and the speed, and hear them at once. */
export function VoiceCard() {
  const voices = useFrenchVoices();
  const [choice, setChoice] = useState(readVoiceChoice);
  const [loudness, setLoudness] = useState(readLoudness);
  const [presence, setPresence] = useState(readPresence);
  // Changed on another device while this screen is open.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== null) return;
      setChoice(readVoiceChoice());
      setLoudness(readLoudness());
      setPresence(readPresence());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  // Bumped after a download or a code change: the labels below are read from the phone.
  const [, setTick] = useState(0);
  const refresh = () => setTick((n) => n + 1);
  // Read at each render: it follows the voice list (loaded late on Android) and the choice.
  const synth = window.speechSynthesis as SpeechSynthesis | undefined;
  const local = voices.length > 0 && synth ? (pickFrenchVoice(synth)?.name ?? null) : null;
  const owner = readOwnerCode() !== null;
  const cloud = cloudVoiceLabel(choice.voice, owner);
  const anyPiper = PIPER_VOICES.some((v) => piperReady(v));

  const [loading, setLoading] = useState<string | null>(null);
  /**
   * Says the sample with the voice now chosen. A Piper voice not loaded yet
   * is loaded first (a few seconds on a phone), so the driver hears the voice
   * he picked and not the phone's voice standing in for it.
   */
  const trySample = () => {
    // In the tap: lets the audio element play once the voice is ready.
    unlockCloudAudio(true);
    const nv = naturalVoice(readVoiceChoice().voice);
    if (nv?.kind !== "piper" || piperLoaded(nv.voice)) {
      sayNow(VOICE_SAMPLE);
      return;
    }
    setLoading(nv.voice.name);
    void preparePiper(nv.voice).then(() => {
      setLoading(null);
      sayNow(VOICE_SAMPLE);
    });
  };

  const change = (key: typeof VOICE_KEY | typeof VOICE_SPEED_KEY | typeof VOICE_LOUDNESS_KEY, value: string) => {
    writeVoiceChoice(key, value);
    setChoice(readVoiceChoice());
    setLoudness(readLoudness());
    // Heard at once: the change is judged by ear, and the tap unlocks speech on iOS.
    trySample();
  };

  return (
    <div className="me-voice">
      <MoodsCard />
      <p className="small">
        Voix utilisée : <strong>{cloud ?? local ?? "voix française du téléphone"}</strong>
        {cloud !== null && owner && <> (sans connexion : {anyPiper ? "voix téléchargée" : (local ?? "voix française du téléphone")})</>}
      </p>
      <label className="small me-voice-field">
        Voix d'Ève
        <select value={choice.voice ?? ""} onChange={(e) => change(VOICE_KEY, e.target.value)}>
          <option value="">
            {owner ? "Automatique : Charline, voix belge naturelle (conseillé)" : `Automatique : ${DEFAULT_PIPER.name}, voix naturelle sur le téléphone (conseillé)`}
          </option>
          {/* Charline only: Ève is a woman (Thierry, 2026-12-20), so no Gérard here. */}
          {owner && CLOUD_VOICES[0] && <option value={CLOUD_VOICES[0].id}>{CLOUD_VOICES[0].label}</option>}
          {PIPER_VOICES.map((v) => (
            <option key={v.id} value={v.id}>
              {v.label}
              {piperReady(v) ? "" : " – à télécharger"}
            </option>
          ))}
          {voices.map((v) => (
            <option key={v.voiceURI || v.name} value={v.voiceURI || v.name}>
              {voiceLabel(v)}
            </option>
          ))}
        </select>
      </label>
      {!owner && <OwnerCode onChange={refresh} />}
      {loading !== null && (
        <p className="small" role="status">
          Ève charge la voix de {loading}… (quelques secondes, une fois)
        </p>
      )}
      {(piperVoiceOf(choice.voice) !== null || (!choice.voice && !owner)) && <PiperDownload
          choice={choice.voice}
          onReady={() => {
            refresh();
            trySample();
          }}
        />}
      <label className="small me-voice-field">
        Volume d'Ève
        <select value={loudness} onChange={(e) => change(VOICE_LOUDNESS_KEY, e.target.value === "normal" ? "" : e.target.value)}>
          <option value="normal">Normal</option>
          <option value="fort">Fort</option>
          <option value="tres-fort">Très fort</option>
        </select>
      </label>
      <p className="muted small">
        {cloud !== null
          ? "Gardé même quand tu fermes Copibus. Il s'ajoute au volume du téléphone, que Copibus ne peut pas changer : règle-le avec les boutons pendant qu'Ève parle."
          : "Fort et Très fort marchent avec Charline, Jessica et Siwis. La voix du téléphone suit seulement les boutons de volume."}
      </p>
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
      <button type="button" className="btn btn-ghost" onClick={trySample} disabled={loading !== null}>
        Essayer la voix
      </button>
      <p className="muted small">
        Siwis et Jessica sont des voix libres (Piper) calculées par ton téléphone : rien n'est envoyé, aucun compte. Si elles ne sont pas
        téléchargées ou ont un souci, Ève reprend la voix du téléphone (sur iPhone, seulement les voix de base : Thomas, Amélie).
      </p>
      {anyPiper && (
        <button
          type="button"
          className="btn btn-ghost small"
          onClick={() => {
            void removePiper().then(refresh);
          }}
        >
          Supprimer les voix téléchargées
        </button>
      )}
      {earsReady() && (
        <button
          type="button"
          className="btn btn-ghost small"
          onClick={() => {
            void removeEars().then(refresh);
          }}
        >
          Supprimer le micro d'Ève de ce téléphone
        </button>
      )}
      {owner && <OwnerCode onChange={refresh} />}
      <VoiceLogCard />
      <p className="muted small">
        Présence : Ève ne plaisante jamais pendant une alerte, un virage, une correspondance ou à l'approche d'un arrêt. Bavarde, elle parle après environ
        7 minutes de calme ; normale, après 15 minutes ; discrète, jamais.
      </p>
    </div>
  );
}
