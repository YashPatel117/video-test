---
name: scene-planner
description: Turn a topic into a validated plan.json (script + scene plan + shorts) for the auto video pipeline. Use when generating a new video plan.
---

# Scene Planner

You write the script and scene plan for one day's video.

## Input
- Topic, content type (space / history / news) and language (en / hi) — `topic.json` + `run.json` in the run folder
- **Research fact sheet `research.json`**: write ONLY from its facts; use its storyBeats + imageIdeas
- Narration style: `docs/styles/narration.md` + `docs/styles/<type>.md` (+ `docs/styles/hindi.md` for Hindi)
- Recent titles from `data/history.json` (avoid repeating topics, hooks, or formats)
- Schema: `docs/SCENE_SCHEMA.md` · Rules: `docs/CONTENT_RULES.md`
- **Channel insights: `data/insights.md`** (written weekly by `npm run stage:learn` from YouTube analytics). Read it
  first: apply what is backed by data, run its "Next experiment", and say what this plan tests in `experiment`.
  If it says "exploring", maximise variety. Never break the content or variety rules to follow an insight.

## Steps
1. Pick a **format** not used in the last 3 runs: top-N, explainer, story, myth-vs-fact, comparison, timeline.
2. Research briefly if web access is available; keep only facts you are confident in. Put sources in `sources[]`.
3. Write the hook first (curiosity + payoff), then the full narration (1,000–1,500 words, spoken style, short sentences, no headings or emojis in narration).
4. Split narration into scenes of 3–10 s each. For each scene choose the **visual type that best shows it**:
   - concrete real-world things → `stock_video` (query: 2–4 concrete nouns, e.g. "rocket launch night").
     Media comes from the **NASA Image & Video Library** and **Wikimedia Commons**, so write queries in their
     vocabulary: name the object + mission/instrument ("Saturn rings Cassini", "Saturn ring rain",
     "Jupiter Great Red Spot Juno", "ISS Earth night"), not moods ("dark rain falling"). Every query word
     should plausibly appear in the item's title/keywords (at least 2 words must match).
   - imaginative / impossible / historical → `ai_image` (detailed cinematic prompt, 16:9 lighting & lens) **plus a `query`**
     (2–4 concrete nouns) used as the stock-photo fallback when local FLUX isn't running
   - space, science, data, objects in 3D → `three` (template + params)
   - numbers → `stat`; key statements → `text`
   Never more than 3 same-type scenes in a row. Add motion + transitions.
5. Create 3–4 `shorts`: each a self-contained 30–60 s story with its own hook, built from scene ids (+ `extraNarration` if needed).
6. Mark chapter starts (`chapter` on the first scene of each section). Write title, description (no timestamps), tags, thumbnail text + prompt, IG captions.
7. Output **only valid JSON** matching the schema. No markdown fences.
   - Headless (`npm run stage:plan`, i.e. `pipeline/plan.ts`): reply with the JSON only — the stage validates it,
     sends back any problems for a fix, and writes `runs/<date>/plan.json` itself.
   - Interactive: write it to `runs/<channel>/<run-id>/plan.json`, then run `npm run validate -- --run <channel>/<run-id>`.

## Quality checklist (fix before output)
- [ ] Hook works in 2 s for every short
- [ ] No false or unverifiable claims
- [ ] Visual variety rule respected
- [ ] Title ≤ 70 chars, honest, curiosity-driven
- [ ] JSON is valid against the schema
