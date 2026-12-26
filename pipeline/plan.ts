/**
 * Stage 2 — plan. topic.json → `claude -p` with the scene-planner skill → plan.json,
 * validated with zod + the planner checks below. On problems, the same Claude
 * session is resumed with the exact list of issues (up to --attempts).
 *
 * Claude may use WebSearch / WebFetch (fact checks) and Read (project docs) only.
 * Every reply is kept in runs/<date>/planner/ for review.
 *
 * Usage: npm run stage:plan -- [--date YYYY-MM-DD] [--force] [--attempts 3]
 * Env:   PLANNER_MODEL (default opus), PLANNER_EFFORT (optional)
 */
import fs from 'node:fs';
import path from 'node:path';
import {extractJson, runClaude, type ClaudeOptions} from './lib/claude';
import {ROOT, createLogger, loadPlan, parseArgs, resolveRun} from './lib/cli';
import {env} from './lib/env';
import {recentRuns} from './lib/history';
import {defaultSpeaker, voiceIdOf} from './lib/supertonic';
import {PALETTES, PlanSchema, countWords, lintPlan, type Plan} from './schema';
import type {TopicFile} from './topic';
import type {RunMeta} from './lib/runs';

export const FORMATS = ['top-N', 'explainer', 'story', 'myth-vs-fact', 'comparison', 'timeline'];

const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const stripFrontmatter = (s: string) => s.replace(/^---[\s\S]*?---\s*/, '');

/** Seconds a short will run, estimated from words (2.6 words/s + per-segment padding). */
function estimateShortSec(plan: Plan, i: number): number {
  const sh = plan.shorts[i];
  const segs = [sh.hook, sh.extraNarration ?? '', ...sh.sceneIds.map((id) => plan.scenes.find((s) => s.id === id)?.narration ?? '')].filter(Boolean);
  return segs.reduce((t, s) => t + countWords(s) / 2.6 + 0.9, 0);
}

/** Problems worth another attempt (structure + editorial targets). */
export function planProblems(plan: Plan): string[] {
  const p: string[] = [];
  const words = plan.scenes.reduce((n, s) => n + countWords(s.narration), 0);
  if (plan.scenes.length < 25 || plan.scenes.length > 60) p.push(`long video has ${plan.scenes.length} scenes; need 25-60`);
  if (words < 950 || words > 1600) p.push(`long video narration is ${words} words; need 1,000-1,500`);
  if (plan.long.title.length > 70) p.push(`long.title is ${plan.long.title.length} chars; max 70`);
  if (plan.shorts.length < 3 || plan.shorts.length > 4) p.push(`plan has ${plan.shorts.length} shorts; need 3-4`);
  const voice = voiceIdOf(defaultSpeaker());
  if (plan.voice.voiceId !== voice) p.push(`voice.voiceId is "${plan.voice.voiceId}"; it must be "${voice}"`);
  if (plan.language === 'hi') {
    const latin = plan.scenes.filter((s) => /[A-Za-z]{2,}/.test(s.narration)).map((s) => s.id);
    if (latin.length) p.push(`Hindi narration must be all Devanagari (write English names/terms in Devanagari) — Latin letters in: ${latin.slice(0, 10).join(', ')}`);
    const noDeva = plan.scenes.filter((s) => !/[\u0900-\u097F]/.test(s.narration)).map((s) => s.id);
    if (noDeva.length) p.push(`scenes without Hindi narration: ${noDeva.slice(0, 10).join(', ')}`);
  }
  const paced = plan.scenes.filter((s) => s.pace && s.pace !== 'normal').length;
  if (paced < 3) p.push(`only ${paced} scenes set "pace"; mark the hook, big reveals and the closing line "slow" and quick lists "fast" (see narration rules)`);
  const cued = plan.scenes.filter((s) => s.music && s.music !== 'normal').length;
  if (cued < 3) p.push(`only ${cued} scenes set "music"; use "off" or "low" for solemn or key lines and "swell" for the biggest moments`);
  if (plan.scenes.length && plan.scenes.every((s) => s.music === 'off')) p.push('every scene has music "off"; keep music under most of the video');
  if (plan.format && !FORMATS.includes(plan.format)) p.push(`format "${plan.format}" is not one of ${FORMATS.join(', ')}`);

  let run = 1;
  plan.scenes.forEach((s, i) => {
    const v = s.visual;
    if (i > 0) {
      run = v.type === plan.scenes[i - 1].visual.type ? run + 1 : 1;
      if (run === 4) p.push(`scenes ending at ${s.id}: more than 3 consecutive "${v.type}" scenes`);
    }
    const sec = countWords(s.narration) / 2.6;
    if (sec > 12) p.push(`scene ${s.id} narration is ~${sec.toFixed(0)} s; split it (3-10 s per scene)`);
    if (v.type === 'ai_image' && !v.query) p.push(`scene ${s.id}: ai_image also needs a stock fallback "query"`);
    if (v.type === 'stat' && typeof v.params?.value !== 'number') p.push(`scene ${s.id}: stat needs numeric params.value`);
    if (v.type === 'three' && v.template === 'bar3d') {
      if (!Array.isArray(v.params?.values)) p.push(`scene ${s.id}: bar3d needs params.values (number[])`);
      const labels = Array.isArray(v.params?.labels) ? (v.params.labels as unknown[]).map(String) : [];
      const long = labels.filter((l) => l.length > 12);
      if (long.length) p.push(`scene ${s.id}: bar3d labels must be <= 12 chars (${long.map((l) => `"${l}"`).join(', ')})`);
      if (typeof v.params?.unit === 'string' && v.params.unit.length > 6) p.push(`scene ${s.id}: bar3d unit "${v.params.unit}" must be <= 6 chars (put scale in narration)`);
    }
    const stars = (s.onScreenText ?? '').match(/\*/g)?.length ?? 0;
    if (stars % 2) p.push(`scene ${s.id}: onScreenText has an unmatched "*"`);
    if (v.type === 'text' && !s.onScreenText) p.push(`scene ${s.id}: text scene needs onScreenText`);
    if ((v.type === 'stock_video' || v.type === 'stock_image' || v.type === 'ai_image') && v.query) {
      const n = v.query.trim().split(/\s+/).length;
      if (n < 2 || n > 5) p.push(`scene ${s.id}: query "${v.query}" should be 2-4 concrete nouns`);
    }
  });
  const chapterCount = plan.scenes.filter((s) => s.chapter).length;
  if (chapterCount < 4) p.push(`only ${chapterCount} scenes have "chapter"; mark the first scene of each section (5-8 chapters)`);
  if (plan.long.description.split('\n').some((l) => /^\s*(?:\d+:)?\d{1,2}:\d{2}\s/.test(l))) {
    p.push('long.description contains timestamps; remove them (chapters come from scene "chapter" fields)');
  }
  plan.shorts.forEach((sh, i) => {
    const sec = estimateShortSec(plan, i);
    if (sec < 28 || sec > 62) p.push(`short ${sh.id} is ~${sec.toFixed(0)} s; need 30-60 s (change sceneIds / extraNarration)`);
    if (sh.title.length > 60) p.push(`short ${sh.id} title is ${sh.title.length} chars; max 60`);
  });
  return p;
}

function buildPrompt(topic: TopicFile, meta: RunMeta, research: string | undefined): string {
  const date = meta.date;
  const recent = recentRuns(10, meta.id, {channel: meta.channel, contentType: meta.contentType});
  const insightsFile = path.join(ROOT, 'data', 'insights.md');
  const insights = fs.existsSync(insightsFile) ? fs.readFileSync(insightsFile, 'utf8').replace(/<!--[\s\S]*?-->/g, '').trim() : '';
  const lastPalettes = recent.slice(0, 2).map((r) => r.palette).filter(Boolean);
  const style = (f: string) => (fs.existsSync(path.join(ROOT, 'docs', 'styles', f)) ? read(`docs/styles/${f}`) : '');
  const src = topic.source;

  return `You are running headless inside the auto video pipeline. Follow the scene-planner skill below and produce this run's plan.

# This run
- date: ${date}
- content type: ${meta.contentType}
- language: ${meta.lang === 'hi' ? 'HINDI — all narration, hooks, on-screen text and metadata in Hindi (Devanagari); see "Hindi narration" below' : 'English'}
- topic: ${topic.topic}
${topic.angle ? `- angle: ${topic.angle}\n` : ''}${src ? `- source story: ${src.title} (${src.url})${src.summary ? `\n  ${src.summary}` : ''}\n` : ''}${meta.topicMode === 'manual' ? `- the channel owner chose this topic manually: "${meta.topicInput}"\n` : ''}
${research ? `# Research fact sheet (research.json) — write ONLY from these facts
Every factual claim in the narration must be supported by keyFacts / timeline / numbers / quotes below. Anything in "disputed"
must be attributed or left out. Use storyBeats as the backbone of the structure and imageIdeas for visual queries.
Copy the source URLs you used into "sources".
${research}
` : ''}
# Recent ${meta.contentType} videos (vary format, hook, palette, caption style, music mood and voice from these)
${recent.length ? recent.map((r) => `- ${r.date} | ${r.lang ?? 'en'} | ${r.format ?? '?'} | "${r.title}" | palette=${r.palette} captions=${r.captionStyle} music=${r.musicMood} voice=${r.voiceId} | hook: ${r.hook ?? ''}`).join('\n') : '- none yet'}
${insights ? `\n# Channel insights (from analytics — data/insights.md)\n${insights}\n\nApply these insights where they are backed by data, and run the "Next experiment" if one is given. Describe what this plan tests in the top-level "experiment" field (one sentence, e.g. "shorts: 2 question hooks vs 1 statement hook"). Never break the content rules or the variety rules to follow an insight.\n` : ''}
# Narration — the most important part (docs/styles/narration.md)
${style('narration.md')}

# ${meta.contentType} style (docs/styles/${meta.contentType}.md)
${style(`${meta.contentType}.md`)}
${meta.lang === 'hi' ? `\n# Hindi narration (docs/styles/hindi.md)\n${style('hindi.md')}\n` : ''}
# Pipeline constraints (in addition to the skill)
- ${research ? 'The research is done: use WebSearch / WebFetch only if a needed detail is missing from the fact sheet.' : 'Use WebSearch / WebFetch to verify key facts and numbers before using them (a few searches are enough).'} List the URLs you relied on in "sources".
- "date" must be "${date}", "niche" must be "${topic.niche}", "contentType" must be "${meta.contentType}", "language" must be "${meta.lang}".
- "format": one of ${FORMATS.join(', ')}.
- voice: exactly {"engine": "supertonic", "voiceId": "${voiceIdOf(defaultSpeaker())}", "speed": 1.0} (the channel's one narrator).
- Set "pace" on scenes: "slow" for the hook, big reveals, solemn moments and the closing line; "fast" for quick lists; otherwise omit (normal).
- Set "music" on scenes where the level should change: "off" (silence behind the voice: a shocking fact, a death, a quote, the beat before a reveal; 1-3 scenes in a row at most), "low" (dense explanations, numbers, sober news), "swell" (the reveal itself, a chapter opening, the closing line; 2-4 scenes in total). Omit it for normal. It applies to that scene only, and each short reuses its scenes' cues, so never build a short mostly from "off" scenes.
- style.palette: one of ${PALETTES.join(', ')}${lastPalettes.length ? ` — not ${lastPalettes.join(' or ')} (used in the last runs)` : ''}.
- 30-45 scenes; 1,100-1,400 narration words in total; every scene 3-10 s of speech (8-25 words).
- Each short: 30-60 s total (hook + extraNarration + its scenes at ~2.6 words/s), 4-8 scenes, its own hook.
- Narration is read by a TTS voice: write numbers the way they should be spoken when ambiguous, no symbols like ~ or ≈, no abbreviations without expansion on first use, no emojis.
- visual.query is always ENGLISH (2-4 concrete nouns the image archives use)${meta.contentType === 'space' ? '' : ', e.g. a painting / photo / map title — images come from Wikimedia Commons, museum open-access collections and Openverse'}.
- bar3d: labels <= 12 characters, unit <= 6 characters (e.g. "x", "%", " km"); keep values on a readable scale.
- onScreenText emphasis: wrap single words as *word* (one pair per word); max 2 emphasized words.
- Chapters: set "chapter": "<title, <= 40 chars>" on the FIRST scene of each section (5-8 chapters, scene 1 included, each >= 30 s apart). Do NOT write timestamps or a chapter list in long.description — chapters are added from the real audio timings at upload.
- Every "text" scene needs onScreenText. Every "stat" scene needs numeric params.value. Every ai_image also needs a "query".
- Do not write any files. Your FINAL reply must be ONLY the plan JSON object — no markdown fences, no commentary.

# Skill: scene-planner
${stripFrontmatter(read('.claude/skills/scene-planner/SKILL.md'))}

# docs/SCENE_SCHEMA.md
${read('docs/SCENE_SCHEMA.md')}

# docs/CONTENT_RULES.md
${read('docs/CONTENT_RULES.md')}

# Example of a valid (but too short) plan, for shape only — do not copy its content or its style
${read('samples/live/plan.json').slice(0, 6000)}
...`;
}

type Attempt = {plan?: Plan; problems: string[]};

function check(text: string, date: string, niche: string, meta: RunMeta): Attempt {
  let raw: unknown;
  try {
    raw = extractJson(text);
  } catch (e) {
    return {problems: [`reply was not valid JSON: ${(e as Error).message}. Reply with ONLY the JSON object.`]};
  }
  if (raw && typeof raw === 'object') Object.assign(raw, {date, niche, contentType: meta.contentType, language: meta.lang});
  const res = PlanSchema.safeParse(raw);
  if (!res.success) return {problems: res.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)};
  return {plan: res.data, problems: planProblems(res.data)};
}

async function main() {
  const args = parseArgs();
  const {date, runDir, meta, key} = resolveRun(args);
  const log = createLogger(path.join(runDir, 'log.txt'));
  const planFile = path.join(runDir, 'plan.json');
  const topicFile = path.join(runDir, 'topic.json');

  if (fs.existsSync(planFile) && !args.force) {
    loadPlan(planFile); // throws if it no longer validates
    log.info(`plan: kept existing ${path.relative(ROOT, planFile)} (--force to regenerate)`);
    return;
  }
  if (!fs.existsSync(topicFile)) throw new Error(`No topic for ${key}. Run: npm run stage:topic -- --run ${key}`);
  const topic = JSON.parse(fs.readFileSync(topicFile, 'utf8')) as TopicFile;
  const maxAttempts = Number(args.attempts ?? 3);
  const workDir = path.join(runDir, 'planner');
  fs.mkdirSync(workDir, {recursive: true});

  const opts: ClaudeOptions = {
    tools: ['WebSearch', 'WebFetch', 'Read'],
    // Always a fixed model: without one, `claude -p` uses whatever /model was last picked in a chat on this PC.
    model: env('PLANNER_MODEL') ?? 'opus',
    effort: env('PLANNER_EFFORT'),
    timeoutMs: 25 * 60_000,
  };
  log.info(`plan: "${topic.topic}" → claude -p${opts.model ? ` (${opts.model})` : ''}, up to ${maxAttempts} attempts`);

  const researchFile = path.join(runDir, 'research.json');
  const research = fs.existsSync(researchFile) ? fs.readFileSync(researchFile, 'utf8') : undefined;
  if (!research) log.warn('plan: no research.json — the planner will research on its own (run stage:research first for better accuracy)');
  let prompt = buildPrompt(topic, meta, research);
  fs.writeFileSync(path.join(workDir, 'prompt.md'), prompt);
  let best: Attempt | undefined;
  let session: string | undefined;
  let cost = 0;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const t0 = Date.now();
    let res;
    try {
      res = await runClaude(prompt, {...opts, resume: session});
    } catch (e) {
      if (!session) throw e;
      // Resume failed (e.g. session gone): start over with the full prompt.
      log.warn(`plan: resume failed (${(e as Error).message.slice(0, 160)}); starting a fresh session`);
      session = undefined;
      res = await runClaude(buildPrompt(topic, meta, research), opts);
    }
    session = res.sessionId;
    cost += res.costUsd ?? 0;
    fs.writeFileSync(path.join(workDir, `attempt-${attempt}.txt`), res.text);
    const a = check(res.text, date, topic.niche, meta);
    log.info(`plan: attempt ${attempt} in ${((Date.now() - t0) / 1000).toFixed(0)} s, ${res.turns ?? '?'} turns → ${a.plan ? 'valid' : 'INVALID'}, ${a.problems.length} problem(s)`);
    for (const p of a.problems.slice(0, 12)) log.info(`    - ${p}`);
    if (a.plan && (!best?.plan || a.problems.length <= best.problems.length)) best = a;
    if (a.plan && a.problems.length === 0) break;
    prompt =
      `Your plan has these problems:\n${a.problems.map((p) => `- ${p}`).join('\n')}\n\n` +
      'Fix every one of them (keep everything else that was fine) and reply again with ONLY the complete corrected plan JSON object.';
  }

  if (!best?.plan) throw new Error(`no valid plan after ${maxAttempts} attempts — see ${path.relative(ROOT, workDir)}/`);
  fs.writeFileSync(planFile, JSON.stringify(best.plan, null, 2) + '\n');
  const p = best.plan;
  const words = p.scenes.reduce((n, s) => n + countWords(s.narration), 0);
  log.info(`plan: wrote ${path.relative(ROOT, planFile)} — "${p.long.title}" (${p.format ?? '?'}, ${p.scenes.length} scenes, ${words} words, ${p.shorts.length} shorts)`);
  for (const w of [...new Set([...best.problems, ...lintPlan(p)])]) log.warn(`plan: ${w}`);
  if (cost) log.info(`plan: claude usage ≈ $${cost.toFixed(2)} at API list price (covered by a Claude subscription when logged in with one)`);
}

main().catch((e) => {
  console.error(`plan failed: ${(e as Error).message}`);
  process.exit(1);
});
