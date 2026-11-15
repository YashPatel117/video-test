"""
Kokoro TTS: one WAV per narration segment.

Usage:
    python py/tts_kokoro.py <jobs.json> <result.json>

jobs.json:
    {"voice": "af_heart", "speed": 1.0, "lang": "a",            # lang: a = US English, b = UK English, h = Hindi
     "items": [{"key": "s1", "text": "...", "out": "D:/.../audio/s1.wav", "speed": 0.9}]}   # per-item speed optional

Delivery: each sentence is synthesized separately and joined with deliberate pauses
(full stop / danda ~0.32 s, ? and ! ~0.4 s, "…" ~0.55 s) so narration breathes instead of running on.

result.json (written on success):
    {"sampleRate": 24000, "items": [{"key": "s1", "out": "...", "durationSec": 4.21, "peak": 0.89}]}

Progress goes to stderr. Exit code != 0 on failure.
"""
from __future__ import annotations

import json
import re
import sys
import time

import numpy as np
import soundfile as sf

SAMPLE_RATE = 24000
TARGET_RMS_DBFS = -20.0
PEAK_LIMIT = 0.95
EDGE_SILENCE_SEC = 0.05  # keep a hair of silence at both ends


def log(msg: str) -> None:
    print(msg, file=sys.stderr, flush=True)


PAUSE_SEC = {".": 0.32, "\u0964": 0.32, "?": 0.4, "!": 0.4, "\u2026": 0.55}  # . । ? ! …


def split_sentences(text: str) -> list[tuple[str, float]]:
    """Split on sentence ends and ellipses; return (piece, pause-after-seconds)."""
    t = text.replace("...", "\u2026")
    parts = re.split(r"(?<=[.!?\u0964\u2026])\s+", t.strip())
    out: list[tuple[str, float]] = []
    for part in parts:
        part = part.strip()
        if not part:
            continue
        # An ellipsis inside a sentence ("and then… nothing") is a pause too.
        sub = [x for x in re.split(r"(?<=\u2026)", part) if x.strip()]
        for k, piece in enumerate(sub):
            end = piece.strip()[-1]
            pause = PAUSE_SEC.get(end, 0.18)
            out.append((piece.strip(), pause))
    return out


def normalize_text(text: str) -> str:
    """Light cleanup so the G2P doesn't trip over typography."""
    t = text.replace("\u2014", ", ").replace("\u2013", " to ").replace("~", "about ")
    t = t.replace("\u2026", ",").replace("\u0964", ".")  # pauses are added by split_sentences instead
    t = t.replace("\u2019", "'").replace("\u201c", '"').replace("\u201d", '"')
    t = re.sub(r"\*", "", t)  # emphasis markers from onScreenText, just in case
    t = re.sub(r"\s+", " ", t).strip()
    return t


def trim_silence(audio: np.ndarray, threshold: float = 0.01) -> np.ndarray:
    idx = np.where(np.abs(audio) > threshold)[0]
    if idx.size == 0:
        return audio
    pad = int(EDGE_SILENCE_SEC * SAMPLE_RATE)
    start = max(0, idx[0] - pad)
    end = min(audio.size, idx[-1] + pad)
    return audio[start:end]


def level(audio: np.ndarray) -> np.ndarray:
    rms = float(np.sqrt(np.mean(audio**2))) if audio.size else 0.0
    if rms > 0:
        audio = audio * (10 ** (TARGET_RMS_DBFS / 20) / rms)
    peak = float(np.max(np.abs(audio))) if audio.size else 0.0
    if peak > PEAK_LIMIT:
        audio = audio * (PEAK_LIMIT / peak)
    return audio


def main() -> int:
    if len(sys.argv) != 3:
        log(__doc__ or "")
        return 2
    with open(sys.argv[1], encoding="utf-8") as f:
        jobs = json.load(f)

    t0 = time.time()
    log("loading Kokoro (first run downloads ~330 MB of weights)...")
    from kokoro import KPipeline  # imported late so --help style errors are fast

    pipeline = KPipeline(lang_code=jobs.get("lang", "a"), repo_id="hexgrad/Kokoro-82M")
    voice = jobs.get("voice", "af_heart")
    speed = float(jobs.get("speed", 1.0))
    pause_scale = float(jobs.get("pauseScale", 1.0))
    log(f"model ready in {time.time() - t0:.1f}s (voice={voice}, speed={speed}, lang={jobs.get('lang', 'a')})")

    results = []
    for i, item in enumerate(jobs["items"], 1):
        started = time.time()
        item_speed = float(item.get("speed", speed))
        pieces = []
        sentences = split_sentences(item["text"])
        for n, (sentence, pause) in enumerate(sentences):
            text = normalize_text(sentence)
            if not text:
                continue
            chunks = []
            for result in pipeline(text, voice=voice, speed=item_speed, split_pattern=None):
                if result.audio is not None:
                    chunks.append(result.audio.detach().cpu().numpy() if hasattr(result.audio, "detach") else np.asarray(result.audio))
            if not chunks:
                continue
            pieces.append(trim_silence(np.concatenate(chunks).astype(np.float32)))
            if n < len(sentences) - 1:
                pieces.append(np.zeros(int(pause * pause_scale / item_speed * SAMPLE_RATE), dtype=np.float32))
        if not pieces:
            log(f"ERROR no audio produced for {item['key']!r}")
            return 1
        audio = level(np.concatenate(pieces))
        sf.write(item["out"], audio, SAMPLE_RATE, subtype="PCM_16")
        dur = audio.size / SAMPLE_RATE
        results.append({"key": item["key"], "out": item["out"], "durationSec": round(dur, 3), "peak": round(float(np.max(np.abs(audio))), 3)})
        log(f"  [{i}/{len(jobs['items'])}] {item['key']}: {dur:.2f}s audio in {time.time() - started:.1f}s")

    with open(sys.argv[2], "w", encoding="utf-8") as f:
        json.dump({"sampleRate": SAMPLE_RATE, "items": results}, f, indent=2)
    log(f"done: {len(results)} files in {time.time() - t0:.1f}s")
    return 0


if __name__ == "__main__":
    sys.exit(main())
