"""
Finds clean stretches in a video (no faces, no big burned-in text), so B-roll never shows a
talking head or a title card that would fight our own captions.

Usage:
    python py/frame_check.py <jobs.json> <result.json>

jobs.json:   {"step": 1.0, "faceModel": "assets/models/face_detection_yunet_2023mar.onnx",
              "textModel": "assets/models/text_detection_en_ppocrv3_2023may.onnx",
              "items": [{"key": "nasa:ID", "path": "D:/cache/preview.mp4"}]}
result.json: {"items": [{"key": "...", "duration": 104.2, "faceRatio": 0.4, "textRatio": 0.2,
                         "clean": [[0.0, 12.0], [31.0, 58.0]]}]}

`clean` = [start, end) windows (seconds) where no sampled frame had a face or large text.
Faces: OpenCV YuNet (MIT, ~230 KB). Faces under ~6% of frame height are ignored (distant crowds).
Text: PP-OCRv3 detector via cv2.dnn (Apache-2.0, ~2.4 MB). A frame is "texty" if any text line
is taller than 3.5% of the frame or text covers more than 1% of it (small date stamps pass).
Long videos are sampled at most ~240 times.
"""
from __future__ import annotations

import json
import sys

import cv2

ANALYSIS_WIDTH = 640
SCORE_THRESHOLD = 0.8
MAX_SAMPLES = 240
TEXT_LINE_H = 0.035
TEXT_AREA = 0.01


def log(msg: str) -> None:
    print(msg, file=sys.stderr, flush=True)


def text_model(path: str):
    m = cv2.dnn.TextDetectionModel_DB(path)
    m.setBinaryThreshold(0.3).setPolygonThreshold(0.5).setMaxCandidates(200).setUnclipRatio(2.0)
    m.setInputParams(1.0 / 255.0, (736, 416), (122.67891434, 116.66876762, 104.00698793), True)
    return m


def texty(model, frame) -> bool:
    h, w = frame.shape[:2]
    boxes, _ = model.detect(frame)
    if not len(boxes):
        return False
    tallest = max(cv2.boundingRect(b)[3] for b in boxes) / h
    area = sum(cv2.contourArea(b) for b in boxes) / (w * h)
    return tallest > TEXT_LINE_H or area > TEXT_AREA


def analyze(path: str, step: float, face_model: str, txt, check_faces: bool = True) -> dict:
    cap = cv2.VideoCapture(path)
    if not cap.isOpened():
        raise RuntimeError(f"cannot open {path}")
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    duration = frames / fps if frames else 0.0
    detector = None
    samples: list[tuple[float, bool, bool]] = []
    if duration:
        step = max(step, duration / MAX_SAMPLES)
    every = max(1, int(round(step * fps)))
    idx = 0
    # Sequential grab() is much faster than seeking for every sample.
    while True:
        ok = cap.grab()
        if not ok:
            break
        if idx % every == 0:
            ok, frame = cap.retrieve()
            if not ok:
                break
            h, w = frame.shape[:2]
            scale = ANALYSIS_WIDTH / w
            small = cv2.resize(frame, (ANALYSIS_WIDTH, max(1, int(h * scale))))
            sh, sw = small.shape[:2]
            if detector is None:
                detector = cv2.FaceDetectorYN.create(face_model, "", (sw, sh), SCORE_THRESHOLD, 0.3, 5000)
            _, faces = detector.detect(small)
            big = [f for f in (faces if faces is not None else []) if f[3] >= sh * 0.06]
            samples.append((idx / fps, bool(big) and check_faces, texty(txt, small)))
        idx += 1
    cap.release()
    if not duration and samples:
        duration = samples[-1][0] + step

    clean: list[list[float]] = []
    start = None
    for ts, face, text in samples:
        bad = face or text
        if not bad and start is None:
            start = ts
        if bad and start is not None:
            clean.append([round(start, 2), round(max(start, ts - step / 2), 2)])
            start = None
    if start is not None:
        clean.append([round(start, 2), round(duration, 2)])
    n = max(1, len(samples))
    return {
        "duration": round(duration, 2),
        "faceRatio": round(sum(1 for s in samples if s[1]) / n, 3),
        "textRatio": round(sum(1 for s in samples if s[2]) / n, 3),
        "clean": [c for c in clean if c[1] - c[0] > 0],
    }


def main() -> int:
    with open(sys.argv[1], encoding="utf-8") as f:
        jobs = json.load(f)
    step = float(jobs.get("step", 1.0))
    face_model = jobs.get("faceModel", "assets/models/face_detection_yunet_2023mar.onnx")
    txt = text_model(jobs.get("textModel", "assets/models/text_detection_en_ppocrv3_2023may.onnx"))
    out = []
    for item in jobs["items"]:
        try:
            r = analyze(item["path"], step, face_model, txt, bool(item.get("faces", True)))
        except Exception as e:  # noqa: BLE001 - report and continue
            log(f"  {item['key']}: {e}")
            r = {"duration": 0, "faceRatio": 1.0, "textRatio": 1.0, "clean": [], "error": str(e)}
        out.append({"key": item["key"], **r})
        longest = max((c[1] - c[0] for c in r["clean"]), default=0)
        log(f"  {item['key']}: {r['duration']}s, faces {r['faceRatio']:.0%} / text {r['textRatio']:.0%} of samples, longest clean window {longest:.1f}s")
    with open(sys.argv[2], "w", encoding="utf-8") as f:
        json.dump({"items": out}, f)
    return 0


if __name__ == "__main__":
    sys.exit(main())
