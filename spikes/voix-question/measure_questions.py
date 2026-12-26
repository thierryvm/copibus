"""Does an on-device French recogniser understand a driver's short questions?

Synthetic voices (Piper) read the questions, a synthetic bus rumble is added,
the recogniser writes what it heard, and a small matcher picks the intent.
Synthetic speech is easier than a real voice in a real bus: read the numbers as
a comparison between models, not as field accuracy.
"""

import glob
import json
import math
import re
import sys
import unicodedata
from collections import Counter

import numpy as np
import sherpa_onnx as so
from scipy.signal import butter, resample_poly, sosfilt

RATE = 16_000
MIN_SCORE, MIN_MARGIN = 0.34, 0.05

EXAMPLES = {
    "connection": ["ou est ma correspondance", "ma correspondance est deja passee", "elle est deja passee la 65", "ou est le bus 362", "dans combien de minutes arrive la correspondance", "j attends la correspondance"],
    "stop": ["c est quoi mon prochain arret", "prochain arret", "quel est le prochain arret"],
    "end": ["a quelle heure je finis", "quand est ce que je finis", "ma fin de service"],
    "departure": ["a quelle heure je repars", "mon prochain depart", "quelle est ma prochaine course"],
    "delay": ["je suis en retard de combien", "j ai combien de retard", "est ce que je suis a l heure"],
    "break": ["combien de temps de pause il me reste", "ma pause dure combien", "j ai le temps pour une pause"],
    "next_duty": ["je travaille demain", "c est quoi mon service demain", "mon prochain service", "je commence a quelle heure demain"],
    "roadworks": ["il y a des travaux sur ma ligne", "il y a une deviation"],
    "repeat": ["repete", "tu peux repeter"],
    "hush": ["tais toi", "silence"],
}

# None: off topic, must be refused rather than answered.
QUESTIONS = [
    ("Où est ma correspondance ?", "connection"),
    ("Est-ce que ma correspondance est déjà passée ?", "connection"),
    ("Tu sais où elle est, ma correspondance ?", "connection"),
    ("La correspondance, elle arrive quand ?", "connection"),
    ("Ma correspondance est en retard ?", "connection"),
    ("C'est quoi le prochain arrêt ?", "stop"),
    ("Le prochain arrêt, c'est lequel ?", "stop"),
    ("À quelle heure je finis aujourd'hui ?", "end"),
    ("Je finis quand ?", "end"),
    ("À quelle heure je repars ?", "departure"),
    ("Mon prochain départ est à quelle heure ?", "departure"),
    ("Je suis en retard ?", "delay"),
    ("J'ai combien de minutes de retard ?", "delay"),
    ("Combien de temps il me reste de pause ?", "break"),
    ("Elle dure combien de temps, ma pause ?", "break"),
    ("Est-ce que je travaille demain ?", "next_duty"),
    ("Je commence à quelle heure demain ?", "next_duty"),
    ("C'est quoi mon prochain service ?", "next_duty"),
    ("Quel service j'ai demain ?", "next_duty"),
    ("Il y a des travaux aujourd'hui ?", "roadworks"),
    ("Il y a une déviation sur la ligne ?", "roadworks"),
    ("Tu peux répéter ?", "repeat"),
    ("Tu connais un bon restaurant à Liège ?", None),
    ("Raconte-moi une blague.", None),
    ("Quelle est la capitale de l'Espagne ?", None),
    ("Bonjour madame, un ticket pour Liège s'il vous plaît.", None),
    ("Vous pouvez avancer dans le fond du bus ?", None),
    ("Combien coûte un abonnement ?", None),
]


def one(pattern):
    return glob.glob(pattern)[0]


def speaker(folder, sid=0):
    vits = so.OfflineTtsVitsModelConfig(model=one(f"{folder}/*.onnx"), tokens=f"{folder}/tokens.txt", data_dir=f"{folder}/espeak-ng-data")
    tts = so.OfflineTts(so.OfflineTtsConfig(model=so.OfflineTtsModelConfig(vits=vits, num_threads=2)))

    def say(text):
        audio = tts.generate(text, sid=sid, speed=1.1)
        return resample_poly(np.array(audio.samples, dtype=np.float32), RATE, audio.sample_rate).astype(np.float32)

    return say


def kroko(folder):
    rec = so.OnlineRecognizer.from_transducer(
        tokens=f"{folder}/tokens.txt", encoder=f"{folder}/encoder.onnx", decoder=f"{folder}/decoder.onnx",
        joiner=f"{folder}/joiner.onnx", num_threads=2, decoding_method="modified_beam_search")

    def hear(samples):
        stream = rec.create_stream()
        stream.accept_waveform(RATE, samples)
        stream.accept_waveform(RATE, np.zeros(RATE, dtype=np.float32))
        stream.input_finished()
        while rec.is_ready(stream):
            rec.decode_stream(stream)
        return rec.get_result(stream)

    return hear


def nemo(folder):
    rec = so.OfflineRecognizer.from_nemo_ctc(model=f"{folder}/model.int8.onnx", tokens=f"{folder}/tokens.txt", num_threads=2)

    def hear(samples):
        stream = rec.create_stream()
        stream.accept_waveform(RATE, samples)
        rec.decode_stream(stream)
        return stream.result.text

    return hear


rng = np.random.default_rng(1)


def with_bus(speech, snr_db):
    x = np.concatenate([np.zeros(4800), speech, np.zeros(8000)]).astype(np.float32)
    if snr_db is None:
        return x
    rumble = sosfilt(butter(2, 250, "low", fs=RATE, output="sos"), rng.standard_normal(len(x)))
    hiss = sosfilt(butter(2, [250, 3000], "band", fs=RATE, output="sos"), rng.standard_normal(len(x)))
    noise = rumble / rumble.std() + 0.35 * hiss / hiss.std()
    level = x[np.abs(x) > 0.01].std() * 10 ** (-snr_db / 20)
    return (0.6 * (x + noise / noise.std() * level)).astype(np.float32)


def grams(text):
    t = unicodedata.normalize("NFD", text.lower())
    t = "".join(c for c in t if not unicodedata.combining(c))
    t = " ".join(re.sub(r"[^a-z0-9]+", " ", t).split())
    return {t[i : i + 3] for i in range(len(t) - 2)}


KNOWN = {intent: [grams(p) for p in phrases] for intent, phrases in EXAMPLES.items()}
USED_BY = Counter(g for sets in KNOWN.values() for g in set().union(*sets))


def weight(g):
    return math.log((len(KNOWN) + 1) / USED_BY[g]) if g in USED_BY else 0.8


def total(gs):
    return sum(map(weight, gs))


def intent_of(text):
    """The intent, or None when nothing is close enough or two are too close."""
    heard = grams(text)
    if not heard:
        return None
    scores = sorted(((max(2 * total(heard & k) / (total(heard) + total(k)) for k in sets), name) for name, sets in KNOWN.items()), reverse=True)
    (best, name), (second, _) = scores[0], scores[1]
    return name if best >= MIN_SCORE and best - second >= MIN_MARGIN else None


def dump(clips, folder):
    """Writes the clips for measure_app.mts, which runs the app's own recogniser on them."""
    listing = []
    for snr in (None, 10, 3):
        for text, want, speech in clips:
            name = f"{len(listing)}.f32"
            with_bus(speech, snr).tofile(f"{folder}/{name}")
            listing.append([name, snr, text, want and want.replace("_", "-")])
    with open(f"{folder}/clips.json", "w") as f:
        json.dump(listing, f)


def main(models):
    voices = [speaker(f"{models}/vits-piper-fr_FR-siwis-medium"), speaker(f"{models}/vits-piper-fr_FR-tom-medium"), speaker(f"{models}/vits-piper-fr_FR-upmc-medium", 1)]
    clips = [(text, want, say(text)) for text, want in QUESTIONS for say in voices]
    if len(sys.argv) > 2:
        return dump(clips, sys.argv[2])
    recognisers = {
        "kroko-fr": kroko(f"{models}/sherpa-onnx-streaming-zipformer-fr-kroko-2025-08-06"),
        "nemo-en-de-es-fr": nemo(f"{models}/sherpa-onnx-nemo-fast-conformer-ctc-en-de-es-fr-14288-int8"),
    }
    for name, hear in recognisers.items():
        for snr in (None, 10, 3):
            n = Counter()
            for text, want, speech in clips:
                heard = hear(with_bus(speech, snr))
                got = intent_of(heard)
                n["asked" if want else "off"] += 1
                n["right" if want and got == want else "off_taken" if not want and got else "unsure" if not got else "wrong"] += want is not None or got is not None
                if got != want:
                    print(f"   {text} -> {heard} -> {got}")
            print(f"{name} snr={snr}: right {n['right']}/{n['asked']}, unsure {n['unsure']}, wrong {n['wrong']}, off topic answered {n['off_taken']}/{n['off']}")


if __name__ == "__main__":
    main(sys.argv[1])
