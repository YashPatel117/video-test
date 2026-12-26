"""
Supertonic 3 TTS (via sherpa-onnx, CPU, offline): one WAV per narration segment.

Usage:
    python py/tts_supertonic.py <jobs.json> <result.json>

jobs.json:
    {"modelDir": ".../assets/models/supertonic-3", "speaker": 0, "lang": "hi", "steps": 8,
     "items": [{"key": "s1", "text": "...", "out": ".../audio/s1.wav", "speed": 1.0, "hash": "..."}]}

Delivery: each sentence is synthesized separately and joined with deliberate pauses
(full stop / danda ~0.32 s, ? and ! ~0.4 s, "…" ~0.55 s) so narration breathes instead of running on.
Every finished WAV gets <wav>.json (hash + duration), so a crash keeps the finished lines.

result.json (written on success):
    {"sampleRate": 44100, "items": [{"key": "s1", "out": "...", "durationSec": 4.21, "peak": 0.89}]}

Progress goes to stderr. Exit code != 0 on failure.
"""
from __future__ import annotations

import json
import os
import re
import sys
import time

import numpy as np
import soundfile as sf

TARGET_RMS_DBFS = -20.0
PEAK_LIMIT = 0.95
EDGE_SILENCE_SEC = 0.05  # keep a hair of silence at both ends
MIN_WORDS = 2  # a single word is spoken together with a neighbour
TRIES = 3

PAUSE_SEC = {".": 0.32, "\u0964": 0.32, "?": 0.4, "!": 0.4, "\u2026": 0.55}  # . । ? ! …


def log(msg: str) -> None:
    print(msg, file=sys.stderr, flush=True)


def split_sentences(text: str) -> list[tuple[str, float]]:
    """Split on sentence ends and ellipses; return (piece, pause-after-seconds). Very short pieces join a neighbour."""
    t = re.sub(r"\s+", " ", text.replace("...", "\u2026")).strip()
    parts = [p.strip() for p in re.split(r"(?<=[.!?\u0964])\s+|(?<=\u2026)\s*", t) if p.strip(" .!?\u0964\u2026")]
    merged: list[str] = []
    carry = ""
    for part in parts:
        part = f"{carry} {part}".strip()
        if len(part.split()) < MIN_WORDS:
            carry = part
        else:
            merged.append(part)
            carry = ""
    if carry:
        if merged:
            merged[-1] = f"{merged[-1]} {carry}"
        else:
            merged.append(carry)
    return [(m, PAUSE_SEC.get(m[-1], 0.18)) for m in merged]


def normalize_text(text: str) -> str:
    """Light cleanup of typography the model was not shown."""
    t = text.replace("\u2014", ", ").replace("\u2013", " to ").replace("~", "about ")
    t = re.sub(r"\u2026\s*$", ".", t)  # the pause itself is added between sentences
    t = t.replace("\u2026", ", ").replace("\u0964", ".")
    t = t.replace("\u2019", "'").replace("\u201c", '"').replace("\u201d", '"')
    t = t.replace("*", "")  # emphasis markers from onScreenText, just in case
    return re.sub(r"\s+", " ", t).strip()


def usable(audio: np.ndarray, rate: int) -> bool:
    """False for empty, too short or silent generations."""
    return audio.ndim == 1 and audio.size > 0.15 * rate and bool(np.isfinite(audio).all()) and float(np.max(np.abs(audio))) > 0.01


def trim_silence(audio: np.ndarray, rate: int, threshold: float = 0.01) -> np.ndarray:
    idx = np.where(np.abs(audio) > threshold)[0]
    if idx.size == 0:
        return audio
    pad = int(EDGE_SILENCE_SEC * rate)
    return audio[max(0, idx[0] - pad) : min(audio.size, idx[-1] + pad)]


def level(audio: np.ndarray) -> np.ndarray:
    rms = float(np.sqrt(np.mean(audio**2)))
    if rms > 0:
        audio = audio * (10 ** (TARGET_RMS_DBFS / 20) / rms)
    peak = float(np.max(np.abs(audio)))
    return audio * (PEAK_LIMIT / peak) if peak > PEAK_LIMIT else audio


def load(model_dir: str):
    import sherpa_onnx

    def f(name: str) -> str:
        path = os.path.join(model_dir, name)
        if not os.path.isfile(path):
            raise FileNotFoundError(f"voice model file missing: {path}")
        return path

    config = sherpa_onnx.OfflineTtsConfig(
        model=sherpa_onnx.OfflineTtsModelConfig(
            supertonic=sherpa_onnx.OfflineTtsSupertonicModelConfig(
                duration_predictor=f("duration_predictor.int8.onnx"),
                text_encoder=f("text_encoder.int8.onnx"),
                vector_estimator=f("vector_estimator.int8.onnx"),
                vocoder=f("vocoder.int8.onnx"),
                tts_json=f("tts.json"),
                unicode_indexer=f("unicode_indexer.bin"),
                voice_style=f("voice.bin"),
            ),
            num_threads=max(1, min(4, os.cpu_count() or 1)),
            provider="cpu",
        )
    )
    return sherpa_onnx.OfflineTts(config)


def main() -> int:
    if len(sys.argv) != 3:
        log(__doc__ or "")
        return 2
    with open(sys.argv[1], encoding="utf-8") as fh:
        jobs = json.load(fh)

    import sherpa_onnx

    t0 = time.time()
    tts = load(jobs["modelDir"])
    speaker = int(jobs.get("speaker", 0))
    if not 0 <= speaker < tts.num_speakers:
        log(f"ERROR speaker {speaker} does not exist (0-{tts.num_speakers - 1})")
        return 1
    rate = tts.sample_rate
    log(f"model ready in {time.time() - t0:.1f}s (speaker {speaker}, lang {jobs['lang']})")

    def speak(text: str, speed: float) -> np.ndarray | None:
        c = sherpa_onnx.GenerationConfig()
        c.sid, c.speed, c.num_steps = speaker, speed, int(jobs.get("steps", 8))
        c.extra["lang"] = jobs["lang"]
        for _ in range(TRIES):
            audio = np.asarray(tts.generate(text, c).samples, dtype=np.float32)
            if usable(audio, rate):
                return trim_silence(audio, rate)
        return None

    results = []
    for i, item in enumerate(jobs["items"], 1):
        started = time.time()
        speed = float(item.get("speed", 1.0))
        sentences = split_sentences(item["text"])
        pieces: list[np.ndarray] = []
        for n, (sentence, pause) in enumerate(sentences):
            audio = speak(normalize_text(sentence), speed)
            if audio is None:
                log(f"ERROR no usable audio for {item['key']!r}: {sentence!r}")
                return 1
            pieces.append(audio)
            if n < len(sentences) - 1:
                pieces.append(np.zeros(int(pause / speed * rate), dtype=np.float32))
        if not pieces:
            log(f"ERROR nothing to speak in {item['key']!r}")
            return 1
        audio = level(np.concatenate(pieces))
        sf.write(item["out"], audio, rate, subtype="PCM_16")
        dur = round(audio.size / rate, 3)
        with open(f"{item['out']}.json", "w", encoding="utf-8") as fh:
            json.dump({"hash": item.get("hash"), "durationSec": dur}, fh)
        results.append({"key": item["key"], "out": item["out"], "durationSec": dur, "peak": round(float(np.max(np.abs(audio))), 3)})
        log(f"  [{i}/{len(jobs['items'])}] {item['key']}: {dur:.2f}s audio in {time.time() - started:.1f}s")

    with open(sys.argv[2], "w", encoding="utf-8") as fh:
        json.dump({"sampleRate": rate, "items": results}, fh, indent=2)
    log(f"done: {len(results)} files in {time.time() - t0:.1f}s")
    return 0


if __name__ == "__main__":
    sys.exit(main())
