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
import {catalogueLines, readCatalogue, type Catalogue} from './lib/catalogue';
import {extractJson, runClaude, usageText, type ClaudeOptions} from './lib/claude';
import {applyPlanPatch} from './lib/plan-patch';
import {ROOT, createLogger, loadPlan, parseArgs, resolveRun} from './lib/cli';
import {env} from './lib/env';
import {translatedLines} from './lib/hindi';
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
    p.push(...translatedLines([...plan.scenes.map((s) => ({id: s.id, text: s.narration})), ...plan.shorts.flatMap((s) => [{id: `${s.id} hook`, text: s.hook}, {id: `${s.id} extraNarration`, text: s.extraNarration ?? ''}])]));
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

/** The fact sheet without what the planner does not need (image searches became the catalogue). */
function factSheet(raw: string, hi: boolean): string {
  const {imageIdeas: _i, pick: _p, sources, ...all} = JSON.parse(raw) as Record<string, unknown> & {sources?: {url: string}[]};
  // Hindi: no English prose to translate, only facts. The story is planned in Hindi (docs/styles/hindi.md).
  const {summary: _s, storyBeats: _b, angle: _a, ...facts} = all;
  const r = hi ? facts : all;
  return JSON.stringify({...r, sources: (sources ?? []).map((s) => s.url)});
}

function buildPrompt(topic: TopicFile, meta: RunMeta, research: string | undefined, images: string): string {
  const recent = recentRuns(6, meta.id, {channel: meta.channel, contentType: meta.contentType});
  const insightsFile = path.join(ROOT, 'data', 'insights.md');
  // Only what a writer can act on; the statistics behind it stay in the file.
  const insights = fs.existsSync(insightsFile) ? (/## Next experiment[\s\S]*?(?=\n## |$)/.exec(fs.readFileSync(insightsFile, 'utf8'))?.[0] ?? '').trim().slice(0, 900) : '';
  const lastPalettes = recent.slice(0, 2).map((r) => r.palette).filter(Boolean);
  const style = (f: string) => (fs.existsSync(path.join(ROOT, 'docs', 'styles', f)) ? read(`docs/styles/${f}`).trim() : '');
  const hi = meta.lang === 'hi';

  return `${stripFrontmatter(read('.claude/skills/scene-planner/SKILL.md')).trim()}

${style('narration.md')}

${style(`${meta.contentType}.md`)}
${hi ? `\n${style('hindi.md')}\n` : ''}
# This run
- "date": "${meta.date}", "niche": "${topic.niche}", "contentType": "${meta.contentType}", "language": "${meta.lang}"${hi ? ' (narration, hooks, on-screen text, titles in Hindi; visual.query in English)' : ''}
- topic: ${topic.topic}${topic.angle && !hi ? `\n- angle: ${topic.angle}` : ''}${meta.topicMode === 'manual' ? `\n- the channel owner asked for: "${meta.topicInput}"` : ''}
- voice: exactly {"engine": "supertonic", "voiceId": "${voiceIdOf(defaultSpeaker())}", "speed": 1.0}
- palette: one of ${PALETTES.join(', ')}${lastPalettes.length ? `, not ${lastPalettes.join(' or ')}` : ''}
- recent videos to differ from: ${recent.length ? recent.map((r) => `\n  - "${r.title}"${r.area ? ` [${r.area}]` : ''} (${r.format ?? '?'}, ${r.captionStyle ?? '?'}, ${r.musicMood ?? '?'})${r.hook ? `; opened with: "${r.hook.slice(0, 90)}"` : ''}`).join('') : 'none yet'}
${insights ? `\n${insights}\nApply it only if it fits this video; say what the plan tests in "experiment".\n` : ''}
${research ? `# Fact sheet (the only source of facts; "disputed" items must be attributed or left out)\n${factSheet(research, hi)}` : '# No fact sheet\nVerify key facts with a few web searches and list the URLs in "sources".'}
${images ? `\n# Image catalogue (id | title | size). Real, licence-checked. Use ids in visual.pick\n${images}\n` : ''}
${hi ? 'The FIRST key of the JSON is "outline": 8-12 lines in Hindi telling the whole story to a friend, written before any scene. Then write the scenes from the outline, in Hindi, never from the English fact sheet wording.\n' : ''}Reply with ONLY the plan JSON object.`;
}

type Attempt = {plan?: Plan; raw?: unknown; problems: string[]};

/** Picks must exist in the catalogue and be used once. */
function pickProblems(plan: Plan, cat: Catalogue): string[] {
  const seen = new Map<string, string>();
  const p: string[] = [];
  for (const s of plan.scenes) {
    const id = s.visual.pick;
    if (!id) continue;
    if (!cat[id]) p.push(`scene ${s.id}: pick "${id}" is not in the image catalogue`);
    else if (seen.has(id)) p.push(`scene ${s.id}: pick "${id}" is already used by ${seen.get(id)}; choose another image or visual type`);
    seen.set(id, s.id);
  }
  return p;
}

function check(text: string, date: string, niche: string, meta: RunMeta, cat: Catalogue, before?: unknown): Attempt {
  let raw: unknown;
  try {
    raw = extractJson(text);
    // After the first valid JSON, replies are corrections to it.
    if (before) raw = applyPlanPatch(before, raw);
  } catch (e) {
    return {raw: before, problems: [`reply was not valid JSON: ${(e as Error).message}. Reply with ONLY the JSON object.`]};
  }
  if (raw && typeof raw === 'object') Object.assign(raw, {date, niche, contentType: meta.contentType, language: meta.lang});
  const res = PlanSchema.safeParse(raw);
  if (!res.success) return {raw, problems: res.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)};
  return {plan: res.data, raw, problems: [...planProblems(res.data), ...pickProblems(res.data, cat)]};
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

  log.info(`plan: "${topic.topic}", up to ${maxAttempts} attempts`);

  const researchFile = path.join(runDir, 'research.json');
  const research = fs.existsSync(researchFile) ? fs.readFileSync(researchFile, 'utf8') : undefined;
  if (!research) log.warn('plan: no research.json — the planner will research on its own (run stage:research first for better accuracy)');
  const opts: ClaudeOptions = {
    // With a fact sheet the plan is one reply: no web pages piling up in an expensive context.
    tools: research ? [] : ['WebSearch', 'WebFetch'],
    // Always a fixed model: without one, `claude -p` uses whatever /model was last picked in a chat on this PC.
    model: env('PLANNER_MODEL') ?? 'opus',
    effort: env('PLANNER_EFFORT'),
    timeoutMs: 25 * 60_000,
  };
  const catalogue = readCatalogue(runDir);
  const full = buildPrompt(topic, meta, research, catalogueLines(catalogue));
  let prompt = full;
  fs.writeFileSync(path.join(workDir, 'prompt.md'), prompt);
  let best: Attempt | undefined;
  let session: string | undefined;
  let cost = 0;
  let raw: unknown;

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
      raw = undefined;
      res = await runClaude(full, opts);
    }
    session = res.sessionId;
    cost += res.costUsd ?? 0;
    fs.writeFileSync(path.join(workDir, `attempt-${attempt}.txt`), res.text);
    const a = check(res.text, date, topic.niche, meta, catalogue, raw);
    raw = a.raw;
    log.info(`plan: attempt ${attempt} in ${((Date.now() - t0) / 1000).toFixed(0)} s, ${res.turns ?? '?'} turns → ${a.plan ? 'valid' : 'INVALID'}, ${a.problems.length} problem(s), ${usageText(res.usage)}`);
    for (const p of a.problems.slice(0, 12)) log.info(`    - ${p}`);
    if (a.plan && (!best?.plan || a.problems.length <= best.problems.length)) best = a;
    if (a.plan && a.problems.length === 0) break;
    prompt =
      `Your plan has these problems:\n${a.problems.map((p) => `- ${p}`).join('\n')}\n\n` +
      (raw
        ? 'Reply with ONLY a JSON object holding the corrections, not the whole plan. Allowed keys: "scenes" and "shorts" (complete objects, only the changed ones, matched by id), ' +
          '"insertAfter": {"s4": [new scenes with new ids]}, "removeScenes": [ids], "removeShorts": [ids], and changed top-level fields such as "long" or "style".'
        : 'Reply with ONLY the complete plan JSON object.');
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
