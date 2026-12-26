import { useEffect, useRef, useState } from "react";
import { Mic } from "lucide-react";
import { unlockCloudAudio } from "./cloudVoice.ts";
import { EARS_MB, downloadEars, earsReady, earsSupported, hear, restEars, wakeEars } from "./ears.ts";
import { hushEve } from "./Mascot.tsx";
import { record, type Recording } from "./mic.ts";

type State = "idle" | "opening" | "listening" | "thinking";

const REFUSED = "Le téléphone n'a pas donné l'accès au micro. Touche « Parler à Ève » et accepte, ou écris ta question.";
const NOTHING = "Je n'ai rien entendu. Touche « Parler à Ève » et parle près du téléphone.";
const FAILED = "Le micro n'a pas marché cette fois. Réessaie, ou écris ta question.";

const refused = (error: unknown): boolean => error instanceof DOMException && error.name === "NotAllowedError";

/** « Parler à Ève »: installs her ears once, then one tap, one question. The voice never leaves the phone. */
export function EveMic({ onHeard }: { onHeard: (text: string) => void }) {
  const [ready, setReady] = useState(earsReady);
  const [progress, setProgress] = useState<number | null>(null);
  const [state, setState] = useState<State>("idle");
  const [problem, setProblem] = useState<string | null>(null);
  const recording = useRef<Recording | null>(null);
  const gone = useRef(false);

  useEffect(() => {
    gone.current = false;
    const close = () => {
      if (document.hidden) recording.current?.cancel();
    };
    document.addEventListener("visibilitychange", close);
    return () => {
      gone.current = true;
      document.removeEventListener("visibilitychange", close);
      recording.current?.cancel();
      restEars();
    };
  }, []);

  if (!earsSupported()) return null;

  const install = () => {
    setProblem(null);
    setProgress(0);
    downloadEars(setProgress)
      .then(() => setReady(true))
      .catch(() => setProblem("Le téléchargement a échoué (réseau coupé ?). Réessaie un peu plus tard."))
      .finally(() => setProgress(null));
  };

  const talk = async () => {
    setProblem(null);
    setState("opening");
    // Her voice would end up in the recording; the tap also lets her answer aloud afterwards.
    unlockCloudAudio();
    hushEve("the driver talks");
    // Loaded while he talks. A failure shows up in hear().
    wakeEars().catch(() => {});
    try {
      const r = await record();
      recording.current = r;
      if (gone.current) return r.cancel();
      setState("listening");
      const sound = await r.sound;
      recording.current = null;
      if (gone.current) return;
      if (!sound) return setProblem(NOTHING);
      setState("thinking");
      const text = await hear(sound);
      if (gone.current) return;
      if (text === "") setProblem(NOTHING);
      else onHeard(text);
    } catch (error) {
      setProblem(refused(error) ? REFUSED : FAILED);
      // The phone may have emptied the files: the installation is then offered again.
      setReady(earsReady());
    } finally {
      recording.current = null;
      setState("idle");
    }
  };

  return (
    <div className="eve-mic">
      {ready ? (
        <button
          type="button"
          className={`btn${state === "listening" ? " is-listening" : ""}`}
          disabled={state === "opening" || state === "thinking"}
          onClick={() => (state === "listening" ? recording.current?.stop() : void talk())}
        >
          <Mic className="ico" aria-hidden="true" />
          {state === "listening" ? "Je t'écoute…" : state === "thinking" ? "Je réfléchis…" : "Parler à Ève"}
        </button>
      ) : progress === null ? (
        <button type="button" className="btn" onClick={install}>
          <Mic className="ico" aria-hidden="true" />
          Installer le micro d'Ève
        </button>
      ) : (
        <p className="small" role="status">
          Téléchargement du micro… {Math.round(progress * 100)} %
          <progress className="me-voice-progress" max={1} value={progress} />
        </p>
      )}
      {!ready && <p className="muted small">{EARS_MB} Mo, une seule fois, de préférence en wifi. Ensuite, ça marche même sans réseau, et ta voix ne quitte pas le téléphone.</p>}
      {state === "listening" && <p className="muted small">Je m'arrête quand tu te tais. Tu peux aussi toucher le bouton.</p>}
      {problem && (
        <p className="small" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}
