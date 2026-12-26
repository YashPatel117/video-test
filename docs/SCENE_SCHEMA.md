# Scene Plan Schema (`plan.json`)

Produced by the `scene-planner` skill, validated with zod in `pipeline/schema.ts`.

```jsonc
{
  "date": "2026-11-13",
  "niche": "space-science",
  "topic": "Why Saturn's rings are disappearing",
  "language": "en",
  "long": {
    "title": "string (<= 70 chars, curiosity, no clickbait lies)",
    "description": "string (2-4 paragraphs + hashtags; NO timestamps — chapters are added at upload)",
    "tags": ["string"],
    "thumbnailText": "2-4 words",
    "thumbnailPrompt": "image prompt for thumbnail background"
  },
  "voice": { "engine": "supertonic", "voiceId": "supertonic-0", "speed": 1.0 },
  "music": { "mood": "ambient|epic|upbeat|mysterious", "volume": 0.12 },
  "scenes": [
    {
      "id": "s1",
      "role": "hook|intro|point|stat|story|outro|cta",
      "narration": "Exact spoken text for this scene (1-4 sentences).",
      "onScreenText": "optional short headline",
      "chapter": "optional: set on the first scene of each section (YouTube chapter title)",
      "visual": {
        "type": "stock_video|stock_image|ai_image|three|stat|text",
        "pick": "optional: image id from <run>/images.json (exact catalogue photo; query is the backup)",
        "query": "for stock_*: search query; for ai_image: stock fallback query",
        "prompt": "for ai_image: detailed image prompt",
        "template": "for three: planet|globe|particles|model|bar3d|camera_flythrough",
        "params": { "any": "template-specific params" },
        "motion": "zoom_in|zoom_out|pan_left|pan_right|parallax|none"
      },
      "transition": "cut|fade|slide|zoom|whip",
      "sfx": "optional: whoosh|pop|riser",
      "music": "optional: off|low|normal|swell (music level under this scene, default normal)"
    }
  ],
  "shorts": [
    {
      "id": "short1",
      "title": "string (<= 60 chars)",
      "hook": "first line spoken, must grab in < 2s",
      "sceneIds": ["s3", "s4"],
      "extraNarration": "optional standalone intro/outro so the short makes sense alone",
      "caption": "IG caption + hashtags"
    }
  ]
}
```

Rules:
- Long video: 25–60 scenes, ~1,000–1,500 spoken words (6–10 min).
- Each scene's narration ≈ 3–10 s of speech.
- Shorts: 30–60 s, must be understandable without the long video.
- Mix visual types: no more than 3 consecutive scenes of the same type.

## Fields added in Phase 1 (filled by later stages, all optional)
Defined in `pipeline/schema.ts`; the planner does not need to write them.

**Paths:** every local path (in the plan or a stage manifest) is relative to the run dir — the folder
holding `plan.json` (`runs/<date>/`). Render hard-links exactly the referenced files into
`<runDir>/.render-public/` and serves that to Remotion.

**plan.json stays planner-only.** Stages write their own manifests and render merges them:
`assets/assets.json` (assets: files, credits, AI flags), `audio/voice.json` (voice), `captions.json` + `captions.qa.json`
(captions), `audio/music.json` (music). A `src` written in the plan by hand always wins over the assets stage.
If narration text / voice / speed changed after the voice stage, render refuses (stale audio).

| Field | Written by | Meaning |
|---|---|---|
| `style.palette` | planner | `nebula \| ember \| ocean \| aurora \| mono`. Rotate it so days don't look identical (default `nebula`). |
| `style.captionStyle` | planner | `pop \| box \| underline` (default `pop`). |
| `scenes[].visual.src` | planner (optional) or render (from `assets/assets.json`) | Local file (image / mp4 / glb), **relative to the run dir** (e.g. `assets/clip1.mp4`). |
| `scenes[].visual.srcPortrait` | render (from `assets/assets.json`) | Vertical version of the same subject for Shorts (only for scenes in `shorts[]`, when the library has one); otherwise Shorts center-crop `src`. |
| `scenes[].visual.credit` | render (from `assets/assets.json`) | Attribution line (author / provider). |
| `scenes[].visual.params.src` | assets stage | For `three` + `model`: GLB/GLTF file. Without it, a procedural placeholder is shown. |
| `scenes[].audio` / `durationSec` | render (from `audio/voice.json`) | Narration WAV + exact length. Without them, length is estimated at ~2.6 words/s. |
| `shorts[].hookAudio` / `hookDurationSec`, `extraAudio` / `extraDurationSec` | render (from `audio/voice.json`) | Same, for the short-only hook and outro lines. |
| `music.src` | render (from `audio/music.json`) | Background track (loops, ducked under narration). |
| `format` | planner | Format name used (top-N, explainer, ...), for history / variety checks. |
| `experiment` | planner | One sentence: what this run deliberately tests (from `data/insights.md` "Next experiment"). Stored in history for the learning loop. |

`transition` describes how a scene **enters** (the first scene's value is ignored). Each segment lasts
`0.25 s lead + speech + 0.45 s tail + the outgoing transition`, so narration never overlaps a transition.

### `three` template params
| template | params |
|---|---|
| `planet` | `bands?: string[]` (hex), `rings?: bool`, `ringFade?: bool`, `tilt?: deg`, `spin?: number` |
| `globe` | `arcs?: number`, `color?: hex` |
| `particles` | `count?: number` (≤60k), `arms?: number`, `spin?: number` |
| `bar3d` | `values: number[]`, `labels?: string[]`, `unit?: string`, `highlight?: index` |
| `camera_flythrough` | `speed?: number`, `rings?: number` |
| `model` | `src?: string` (GLB in public dir), `scale?: number` |

### `stat` params
`value: number`, `prefix?`, `suffix?`, `decimals?`, `label?`, `context?` (small source line),
`bars?: [{label, value, highlight?}]`. Without `bars`, the number gets an animated ring.

### On-screen text emphasis
Wrap single words in `*asterisks*` in `onScreenText` to draw them in the accent gradient
(one pair per word: `"Saturn's rings have an *expiry* *date*"`).

## `captions.json`
Word timings per segment, **relative to that segment's audio start**, in the `@remotion/captions`
`Caption` shape. Keys are scene ids, plus `<shortId>:hook` / `<shortId>:extra` for short-only lines.
Missing keys fall back to evenly spread estimated timings.

```jsonc
{
  "s1": [
    { "text": "Saturn's", "startMs": 0, "endMs": 420, "timestampMs": 210, "confidence": 0.98 },
    { "text": " rings", "startMs": 420, "endMs": 760, "timestampMs": 590, "confidence": 0.97 }
  ]
}
```
