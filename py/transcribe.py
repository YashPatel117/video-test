"""
Word timestamps for narration WAVs with faster-whisper, aligned back to the
script text (so captions keep the script's exact spelling and punctuation).

Usage:
    python py/transcribe.py <jobs.json> <result.json>

jobs.json:
    {"model": "base.en", "language": "en", "items": [{"key": "s1", "wav": "D:/.../s1.wav", "text": "script text"}]}
    language "hi" → multilingual model (default "small") + Devanagari consonant-skeleton matching

result.json:
    {"items": [{"key": "s1", "match": 0.97, "heard": "whisper transcript",
                "words": [{"text": "Saturn's", "startMs": 0, "endMs": 410, "timestampMs": 205, "confidence": 0.98}]}]}

`match` = share of script words found in the transcript (QA for skipped / mangled words).
"""
from __future__ import annotations

import difflib
import json
import re
import sys
import time


def log(msg: str) -> None:
    print(msg, file=sys.stderr, flush=True)


LANG = "en"  # set from the job file; "hi" switches to Devanagari matching

# Devanagari vowel signs, nukta, anusvara/chandrabindu/visarga, virama: dropped for matching, because Whisper and
# the script often disagree on them (दीवारें vs दिवारे, हज़ार vs हाजार) while the consonant skeleton agrees.
_DEVA_MARKS = re.compile(r"[\u0900-\u0903\u093A-\u094F\u0951-\u0957\u0962\u0963]")
_DEVA_VOWEL_LETTERS = {"\u0906": "\u0905", "\u0908": "\u0907", "\u090A": "\u0909", "\u0910": "\u090F", "\u0914": "\u0913"}


def _spell_hi(tok: str) -> str:
    tok = re.sub(r"[^\u0900-\u097F0-9]", "", tok)
    tok = _DEVA_MARKS.sub("", tok)
    return "".join(_DEVA_VOWEL_LETTERS.get(c, c) for c in tok)


def _spell(tok: str) -> str:
    if LANG == "hi":
        return _spell_hi(tok)
    tok = tok.lower().replace("’", "'")
    tok = re.sub(r"[^a-z0-9']", "", tok).strip("'")
    # British -> American so "metres" matches Whisper's "meters".
    tok = re.sub(r"(?<=[a-z])tre(s?)$", lambda m: "ter" + m.group(1), tok)
    tok = re.sub(r"isation", "ization", tok)
    return tok


def spoken(word: str) -> list[str]:
    """Normalized spoken sub-tokens: numbers expanded to words, hyphens split."""
    from num2words import num2words

    out: list[str] = []
    for part in re.split(r"[-–—/\s]+", word):
        digits = re.sub(r"[,$%]", "", part)
        m = re.fullmatch(r"(\d+(?:\.\d+)?)(st|nd|rd|th|s)?[.,!?;:]*", digits)
        if m and LANG != "en":
            # Hindi scripts spell numbers in words; Whisper often writes digits. Keep the digits as one token
            # (no match → the aligner interpolates its timing between neighbours).
            out.append(m.group(1))
            continue
        if m:
            n = float(m.group(1)) if "." in m.group(1) else int(m.group(1))
            if isinstance(n, int) and 1100 <= n <= 2099 and len(m.group(1)) == 4:
                text = num2words(n, to="year")
            elif m.group(2) in ("st", "nd", "rd", "th"):
                text = num2words(n, to="ordinal")
            else:
                text = num2words(n)
            out.extend(t for t in (_spell(x) for x in re.split(r"[\s-]+", text.replace(",", ""))) if t)
            if part.endswith("%"):
                out.append("percent")
        else:
            t = _spell(part)
            if t:
                out.append(t)
    return out


def merge_numeric(heard: list[dict]) -> list[dict]:
    """Whisper sometimes splits "270,000" into "270" + ",000"; glue them back."""
    merged: list[dict] = []
    for h in heard:
        if merged and re.fullmatch(r"[,.]\d{3}\S*", h["word"]) and re.search(r"\d$", merged[-1]["word"]):
            prev = merged[-1]
            merged[-1] = {**prev, "word": prev["word"] + h["word"], "end": h["end"], "probability": min(prev["probability"], h["probability"])}
        else:
            merged.append(dict(h))
    return merged


def load_16k(path: str):
    """Decode with soundfile and band-limit resample to 16 kHz mono (avoids PyAV,
    whose v17+ API breaks faster-whisper 1.2.1's decode_audio)."""
    import numpy as np
    import soundfile as sf

    audio, sr = sf.read(path, dtype="float32", always_2d=True)
    x = audio.mean(axis=1)
    if sr != 16000:
        n = int(round(len(x) * 16000 / sr))
        spec = np.fft.rfft(x)
        x = np.fft.irfft(spec[: n // 2 + 1], n) * (n / len(x))
    return x.astype(np.float32), len(audio) / sr * 1000


def align(script_words: list[str], heard: list[dict], duration_ms: float) -> tuple[list[dict], float]:
    """Give every script word a time span using the closest heard words.
    Matching runs on normalized spoken sub-tokens so "270,000" == "two hundred and seventy thousand"."""
    heard = merge_numeric(heard)
    a_tok: list[str] = []
    a_owner: list[int] = []
    for i, w in enumerate(script_words):
        for t in spoken(w):
            a_tok.append(t)
            a_owner.append(i)
    b_tok: list[str] = []
    b_time: list[tuple[float, float, float]] = []
    for h in heard:
        subs = spoken(h["word"]) or [""]
        start, end = h["start"] * 1000, h["end"] * 1000
        for k, t in enumerate(subs):
            b_tok.append(t)
            b_time.append((start + (end - start) * k / len(subs), start + (end - start) * (k + 1) / len(subs), h["probability"]))

    spans: list[list[tuple[float, float, float | None]]] = [[] for _ in script_words]
    sm = difflib.SequenceMatcher(a=a_tok, b=b_tok, autojunk=False)
    matched = 0
    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        if tag == "equal":
            for k in range(i2 - i1):
                spans[a_owner[i1 + k]].append(b_time[j1 + k])
                matched += 1
        elif tag == "replace" and j2 > j1:
            start, end = b_time[j1][0], b_time[j2 - 1][1]
            n = i2 - i1
            for k in range(n):
                spans[a_owner[i1 + k]].append((start + (end - start) * k / n, start + (end - start) * (k + 1) / n, None))

    times: list[tuple[float, float, float | None] | None] = []
    for sp in spans:
        if not sp:
            times.append(None)
        else:
            probs = [p for _, _, p in sp if p is not None]
            times.append((min(s for s, _, _ in sp), max(e for _, e, _ in sp), min(probs) if probs else None))

    # Fill words with no heard counterpart by interpolating between neighbours.
    i = 0
    while i < len(times):
        if times[i] is not None:
            i += 1
            continue
        j = i
        while j < len(times) and times[j] is None:
            j += 1
        left = times[i - 1][1] if i > 0 else 0.0  # type: ignore[index]
        right = times[j][0] if j < len(times) else duration_ms  # type: ignore[index]
        n = j - i
        for k in range(n):
            times[i + k] = (left + (right - left) * k / n, left + (right - left) * (k + 1) / n, None)
        i = j

    words = []
    prev_end = 0.0
    for idx, (w, t) in enumerate(zip(script_words, times)):
        start, end, prob = t  # type: ignore[misc]
        start = max(start, prev_end)
        end = max(end, start + 40)
        prev_end = end
        words.append(
            {
                "text": w if idx == 0 else " " + w,
                "startMs": round(start),
                "endMs": round(end),
                "timestampMs": round((start + end) / 2),
                "confidence": None if prob is None else round(float(prob), 3),
            }
        )
    score = matched / max(1, len(a_tok))
    return words, score


def main() -> int:
    if len(sys.argv) != 3:
        log(__doc__ or "")
        return 2
    with open(sys.argv[1], encoding="utf-8") as f:
        jobs = json.load(f)

    from faster_whisper import WhisperModel

    global LANG
    LANG = jobs.get("language", "en")
    model_name = jobs.get("model", "base.en" if LANG == "en" else "small")
    t0 = time.time()
    log(f"loading faster-whisper {model_name} (first run downloads the model)...")
    model = WhisperModel(model_name, device="cpu", compute_type="int8")
    log(f"model ready in {time.time() - t0:.1f}s")

    out = []
    for n, item in enumerate(jobs["items"], 1):
        started = time.time()
        audio, duration_ms = load_16k(item["wav"])
        segments, _ = model.transcribe(audio, language=LANG, word_timestamps=True, beam_size=5, vad_filter=False, condition_on_previous_text=False)
        heard = []
        for seg in segments:
            for w in seg.words or []:
                heard.append({"word": w.word.strip(), "start": w.start, "end": w.end, "probability": w.probability})
        script_words = item["text"].split()
        words, score = align(script_words, heard, duration_ms)
        out.append({"key": item["key"], "match": round(score, 3), "heard": " ".join(h["word"] for h in heard), "words": words})
        log(f"  [{n}/{len(jobs['items'])}] {item['key']}: {len(words)} words, match {score:.0%} ({time.time() - started:.1f}s)")

    with open(sys.argv[2], "w", encoding="utf-8") as f:
        json.dump({"items": out}, f, indent=2, ensure_ascii=False)
    log(f"done in {time.time() - t0:.1f}s")
    return 0


if __name__ == "__main__":
    sys.exit(main())
