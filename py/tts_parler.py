"""
AI4Bharat Indic Parler-TTS (Apache-2.0): expressive Hindi (and other Indic) narration, steered by a text description.

Runs in its OWN venv (py/.venv-parler): parler-tts pins transformers versions that would break Kokoro / Whisper.
Model: ai4bharat/indic-parler-tts (gated "auto" on Hugging Face → needs HF_TOKEN in .env after accepting the terms;
~3.75 GB download, cached). Recommended Hindi speakers: Rohit (male), Divya (female).

Usage:
    py/.venv-parler/bin/python py/tts_parler.py <jobs.json> <result.json>

jobs.json (same shape as tts_kokoro.py, plus a description per item):
    {"speaker": "Rohit", "pauseScale": 0.7,
     "items": [{"key": "s1", "text": "...", "out": ".../s1.wav", "style": "slow" | "normal" | "fast"}]}

result.json:
    {"sampleRate": 44100, "items": [{"key": "s1", "out": "...", "durationSec": 4.2, "peak": 0.9}]}
"""
from __future__ import annotations

import json
import re
import sys
import time

import numpy as np
import soundfile as sf

TARGET_RMS_DBFS = -20.0
PEAK_LIMIT = 0.95
PAUSE_SEC = {".": 0.3, "।": 0.3, "?": 0.36, "!": 0.36, "…": 0.5}

# The description is how Parler is "directed". Keep "very clear audio" (the card's tip for best quality).
STYLE = {
    "normal": "{s} speaks in an engaging, expressive storytelling tone at a moderately fast pace, with natural emphasis and "
    "a lively, curious delivery. The recording is very clear audio, close to the microphone, with no background noise.",
    "slow": "{s} speaks slowly and dramatically with a deep, expressive, emotional tone, pausing for effect. The recording "
    "is very clear audio, close to the microphone, with no background noise.",
    "fast": "{s} speaks quickly and energetically with an excited, expressive tone. The recording is very clear audio, "
    "close to the microphone, with no background noise.",
}


def log(msg: str) -> None:
    print(msg, file=sys.stderr, flush=True)


def split_sentences(text: str) -> list[tuple[str, float]]:
    t = text.replace("...", "…").strip()
    out: list[tuple[str, float]] = []
    for part in re.split(r"(?<=[.!?।…])\s+", t):
        part = part.strip()
        if part:
            out.append((part, PAUSE_SEC.get(part[-1], 0.18)))
    return out


def trim(audio: np.ndarray, sr: int, threshold: float = 0.01) -> np.ndarray:
    idx = np.where(np.abs(audio) > threshold)[0]
    if idx.size == 0:
        return audio
    pad = int(0.04 * sr)
    return audio[max(0, idx[0] - pad) : min(audio.size, idx[-1] + pad)]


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
    log("loading Indic Parler-TTS (first run downloads ~3.75 GB)...")
    import torch
    from parler_tts import ParlerTTSForConditionalGeneration
    from transformers import AutoTokenizer

    device = "cuda:0" if torch.cuda.is_available() else ("mps" if torch.backends.mps.is_available() else "cpu")
    dtype = torch.float16 if device.startswith("cuda") else torch.float32
    model = ParlerTTSForConditionalGeneration.from_pretrained("ai4bharat/indic-parler-tts", torch_dtype=dtype).to(device)
    tok = AutoTokenizer.from_pretrained("ai4bharat/indic-parler-tts")
    desc_tok = AutoTokenizer.from_pretrained(model.config.text_encoder._name_or_path)
    sr = int(model.config.sampling_rate)
    speaker = jobs.get("speaker", "Rohit")
    pause_scale = float(jobs.get("pauseScale", 0.8))
    log(f"model ready in {time.time() - t0:.1f}s on {device} (speaker={speaker}, {sr} Hz)")

    results = []
    for i, item in enumerate(jobs["items"], 1):
        started = time.time()
        desc = STYLE.get(item.get("style", "normal"), STYLE["normal"]).format(s=speaker)
        d = desc_tok(desc, return_tensors="pt").to(device)
        pieces = []
        sentences = split_sentences(item["text"])
        for n, (sentence, pause) in enumerate(sentences):
            text = sentence.replace("…", ",").replace("*", "")
            p = tok(text, return_tensors="pt").to(device)
            with torch.no_grad():
                gen = model.generate(
                    input_ids=d.input_ids,
                    attention_mask=d.attention_mask,
                    prompt_input_ids=p.input_ids,
                    prompt_attention_mask=p.attention_mask,
                    do_sample=True,
                    temperature=1.0,
                )
            audio = gen.to(torch.float32).cpu().numpy().squeeze()
            pieces.append(trim(audio, sr))
            if n < len(sentences) - 1:
                pieces.append(np.zeros(int(pause * pause_scale * sr), dtype=np.float32))
        if not pieces:
            log(f"ERROR no audio produced for {item['key']!r}")
            return 1
        audio = level(np.concatenate(pieces).astype(np.float32))
        sf.write(item["out"], audio, sr, subtype="PCM_16")
        dur = audio.size / sr
        results.append({"key": item["key"], "out": item["out"], "durationSec": round(dur, 3), "peak": round(float(np.max(np.abs(audio))), 3)})
        log(f"  [{i}/{len(jobs['items'])}] {item['key']}: {dur:.2f}s audio in {time.time() - started:.1f}s")

    with open(sys.argv[2], "w", encoding="utf-8") as f:
        json.dump({"sampleRate": sr, "items": results}, f, indent=2)
    log(f"done: {len(results)} files in {time.time() - t0:.1f}s")
    return 0


if __name__ == "__main__":
    sys.exit(main())
