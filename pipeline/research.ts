/**
 * Stage 2 — research. Turns the topic (picked or typed manually) into a sourced fact sheet:
 * runs/<channel>/<id>/research.json. The planner writes ONLY from these facts (accuracy matters most for
 * news and history).
 *
 * `claude -p` (RESEARCH_MODEL, default sonnet) with WebSearch + WebFetch reads 5-10 reports / articles and
 * returns JSON: summary, angle, story beats, key facts, timeline, numbers, quotes, people, places, disputed points,
 * image ideas (English search queries for public-domain / CC archives) and sources. zod-validated; one retry.
 *
 * Usage: npm run stage:research -- --run <channel>/<id> [--force]
 */
import fs from 'node:fs';
import path from 'node:path';
import {z} from 'zod';
import {extractJson, runClaude, usageText} from './lib/claude';
import {ROOT, createLogger, parseArgs, resolveRun} from './lib/cli';
import {buildCatalogue, cataloguePath} from './lib/catalogue';
import {env} from './lib/env';
import {writeJsonAtomic} from './lib/fsx';
import {findRepeat, recentRuns} from './lib/history';
import type {RunMeta} from './lib/runs';
import {openAreasFor} from './lib/variety';
import {nicheConfig} from './niches';
import type {TopicFile} from './topic';

const Src = z.string().min(1);
export const ResearchSchema = z.object({
  /** Auto topics: which candidate was chosen (index in topic.json) and why. */
  pick: z.object({index: z.number().int(), why: z.string().default('')}).optional(),
  topic: z.string().min(1),
  /** One of niches.ts `areas`: which part of life / subject the video is about. */
  area: z.string().default(''),
  angle: z.string().default(''),
  summary: z.string().min(1),
  /** Hindi runs: how Hindi media and speakers really name the key things. */
  hindiTerms: z.array(z.object({term: z.string(), hindi: z.string()})).default([]),
  /** English runs only: the narrative arc the video should follow (hook → context → turning points → payoff). */
  storyBeats: z.array(z.string()).default([]),
  keyFacts: z.array(z.object({fact: z.string(), source: Src})).min(5),
  timeline: z.array(z.object({date: z.string(), event: z.string(), source: Src.optional()})).default([]),
  numbers: z.array(z.object({value: z.string(), label: z.string(), source: Src.optional()})).default([]),
  quotes: z.array(z.object({quote: z.string(), who: z.string(), source: Src.optional()})).default([]),
  people: z.array(z.object({name: z.string(), role: z.string()})).default([]),
  places: z.array(z.object({name: z.string(), lat: z.number().optional(), lon: z.number().optional()})).default([]),
  disputed: z.array(z.string()).default([]),
  imageIdeas: z.array(z.object({query: z.string(), shows: z.string()})).default([]),
  sources: z.array(z.object({title: z.string(), url: z.string(), publisher: z.string().optional(), date: z.string().optional()})).min(3),
});
export type Research = z.output<typeof ResearchSchema>;

const STYLE: Record<string, string> = {
  space: 'Prefer NASA, ESA, ISRO, peer-reviewed papers and major science outlets.',
  history:
    'Prefer reputable histories, encyclopedias (Britannica), university / museum pages and Wikipedia (follow its citations for key claims). ' +
    'Flag legends and contested claims in "disputed". Give exact years. Look for human details (letters, eyewitness accounts) that make a story.',
  news:
    'Use the latest reports from at least 3 independent, reputable outlets (wire services, major newspapers, official statements) ' +
    'published in the last few days; note publication dates. Separate confirmed facts from claims ("X said…"). ' +
    'Put anything unconfirmed or disputed in "disputed". Include the background needed to understand it and what happens next.',
  society:
    'Three strands: (1) the phenomenon now: what it is, audience, money, format design, latest news, with dates; (2) the idea: the original ' +
    'text or thinker, exact wording, date and context, and what scholars say it did NOT mean; (3) the comparison: official or reputable data ' +
    'on real public issues, with year. Also find the best defence of the phenomenon. Mark opinion as opinion. No gossip or private lives.',
};

/** Auto runs: this one call also chooses the story, so no separate topic agent is needed. */
function pickBlock(topic: TopicFile, meta: RunMeta): string {
  const recent = recentRuns(12, meta.id, {channel: meta.channel, contentType: meta.contentType});
  const open = openAreasFor(nicheConfig(meta.contentType).areas, meta.id, {channel: meta.channel, contentType: meta.contentType});
  return `STEP 1. Choose ONE story from the candidates for a faceless channel (${nicheConfig(meta.contentType).label}):
${nicheConfig(meta.contentType).pickRules}
- VARIETY comes first: this channel must not feel like the same video again. The story must belong to one of these areas (others were
  used recently): ${open.join(' · ')}
- recent videos: ${recent.length ? recent.map((r) => `${r.title}${r.area ? ` [${r.area}]` : ''}`).join(' · ') : 'none yet'}
  Do not build on the same show, event, person, company, thinker or central idea as any of them, even from a new angle.
- if a headline is thin, use it as the doorway to the wider habit or question behind it
${topic.candidates.slice(0, 40).map((c, i) => `${i}. [${c.source}] ${c.title}`).join('\n')}
Put your choice in "pick". STEP 2. Research that story.`;
}

const choosing = (t: TopicFile) => t.pickedBy === 'score' && t.candidates.length > 1;

function prompt(topic: TopicFile, meta: RunMeta): string {
  const {contentType, lang} = meta;
  const all = nicheConfig(contentType).areas;
  const areas = choosing(topic) ? openAreasFor(all, meta.id, {channel: meta.channel, contentType}) : all;
  const src = choosing(topic) ? undefined : topic.source;
  return `Research a ${contentType} video topic with WebSearch and WebFetch. Be economical: at most 6 searches and 6 page reads; open the pages that matter, do not rely on snippets for numbers or quotes.

${choosing(topic) ? pickBlock(topic, meta) : `TOPIC: ${topic.topic}`}
${topic.angle && !choosing(topic) ? `ANGLE: ${topic.angle}\n` : ''}${src ? `STARTING POINT: ${src.title} (${src.url})\n` : ''}${topic.pickedBy === 'manual' ? 'The topic was typed by the channel owner as a scenario: work out the most interesting, accurate story it points to.\n' : ''}
${STYLE[contentType] ?? ''}
The final video is narrated in ${lang === 'hi' ? 'Hindi for an Indian audience. The writer plans the story in Hindi, so do NOT write a story: leave storyBeats empty and give bare facts, each with one concrete everyday detail where a source has it. Also look at Hindi reporting when it exists' : 'English'}.

Reply with ONLY a JSON object (no markdown fences), all text in English:
{
${choosing(topic) ? '  "pick": {"index": 0, "why": "1 sentence"},\n' : ''}  "topic": "short title of the story",
  "area": "one of: ${areas.join(' | ')}",
  "angle": "the specific question / story the video answers",
  "summary": "5-8 sentence factual summary",
${lang === 'hi' ? '  "storyBeats": [],\n  "hindiTerms": [{"term": "unemployment", "hindi": "बेरोज़गारी"}],   // 5-12 key words as Hindi speakers and Hindi media say them' : '  "storyBeats": ["hook: the most surprising true moment", "context", "turning point 1", "...", "payoff / why it matters today"],'}
  "keyFacts": [{"fact": "one verifiable fact", "source": "<url>"}],          // 12-25 facts
  "timeline": [{"date": "1453-05-29", "event": "...", "source": "<url>"}],
  "numbers": [{"value": "53 days", "label": "length of the siege", "source": "<url>"}],
  "quotes": [{"quote": "exact words", "who": "speaker", "source": "<url>"}],   // only real, sourced quotes
  "people": [{"name": "...", "role": "..."}],
  "places": [{"name": "...", "lat": 41.01, "lon": 28.98}],
  "disputed": ["claims that are uncertain / contested — the script must not state these as fact"],
  "imageIdeas": [{"query": "2-4 words", "shows": "..."}],   // 14-20 searches for Wikimedia Commons: exact names of people, places, events, objects and artworks in this story ("Dandi March", "Colosseum Rome interior"); or "Category:<exact Commons category>" when you know it exists
  "sources": [{"title": "...", "url": "...", "publisher": "...", "date": "YYYY-MM-DD"}]
}`;
}

async function main() {
  const args = parseArgs();
  const {runDir, meta, key} = resolveRun(args);
  const log = createLogger(path.join(runDir, 'log.txt'));
  const out = path.join(runDir, 'research.json');
  const collectImages = async (r: Research) => {
    if (meta.contentType === 'space') return;
    const cat = await buildCatalogue(runDir, meta.contentType, r.imageIdeas.map((i) => i.query), log.info);
    log.info(`research: ${Object.keys(cat).length} real images in the catalogue`);
  };
  if (fs.existsSync(out) && !args.force) {
    if (!fs.existsSync(cataloguePath(runDir))) await collectImages(ResearchSchema.parse(JSON.parse(fs.readFileSync(out, 'utf8'))));
    log.info(`research: kept existing ${path.relative(ROOT, out)} (--force to redo)`);
    return;
  }
  const topicFile = path.join(runDir, 'topic.json');
  if (!fs.existsSync(topicFile)) throw new Error(`No topic yet. Run: npm run stage:topic -- --run ${key}`);
  const topic = JSON.parse(fs.readFileSync(topicFile, 'utf8')) as TopicFile;
  // A resumed run may hold an old list: drop stories that another run has taken since.
  if (choosing(topic)) {
    const open = topic.candidates.filter((c) => !findRepeat(c.title, 120, 0.6, meta.contentType, meta.id));
    if (open.length > 1) topic.candidates = open;
  }

  log.info(`research: "${topic.topic}" (${meta.contentType}, ${meta.lang}) → claude -p with web search`);
  const opts = {tools: ['WebSearch', 'WebFetch'], model: env('RESEARCH_MODEL') ?? 'sonnet', timeoutMs: 20 * 60_000};
  const t0 = Date.now();
  let res = await runClaude(prompt(topic, meta), opts);
  fs.writeFileSync(path.join(runDir, 'research.raw.txt'), res.text);
  let parsed = ResearchSchema.safeParse((() => {
    try {
      return extractJson(res.text);
    } catch {
      return undefined;
    }
  })());
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).slice(0, 15);
    log.warn(`research: reply invalid (${problems.length} issues) — asking for a fix`);
    res = await runClaude(`Your research JSON has these problems:\n${problems.map((p) => `- ${p}`).join('\n')}\nReply again with ONLY the complete corrected JSON object.`, {
      ...opts,
      resume: res.sessionId,
    });
    fs.writeFileSync(path.join(runDir, 'research.raw.txt'), res.text);
    parsed = ResearchSchema.safeParse(extractJson(res.text));
    if (!parsed.success) throw new Error(`research JSON still invalid: ${parsed.error.issues.map((i) => i.path.join('.') + ': ' + i.message).join('; ').slice(0, 500)}`);
  }
  const r = parsed.data;
  const autoPick = choosing(topic);
  if (choosing(topic)) {
    const c = topic.candidates[r.pick?.index ?? -1];
    Object.assign(topic, {topic: r.topic, angle: r.angle, why: r.pick?.why ?? '', pickedBy: 'claude', source: c});
    writeJsonAtomic(topicFile, topic);
    log.info(`research: chose "${r.topic}"${c ? ` (from ${c.source})` : ''}`);
    const rep = findRepeat(`${r.topic} ${r.angle}`, 120, 0.6, meta.contentType, meta.id);
    if (rep) log.warn(`research: similar to ${rep.date} "${rep.title}"`);
  }
  const areas = nicheConfig(meta.contentType).areas;
  topic.area = areas.find((a) => a.toLowerCase() === r.area.trim().toLowerCase());
  if (!topic.area) log.warn(`research: unknown area "${r.area}"`);
  else if (autoPick && !openAreasFor(areas, meta.id, {channel: meta.channel, contentType: meta.contentType}).includes(topic.area)) log.warn(`research: "${topic.area}" was used recently`);
  writeJsonAtomic(topicFile, topic);
  log.info(`research: ${usageText(res.usage)}, ${res.turns ?? '?'} turns`);
  fs.writeFileSync(out, JSON.stringify(r, null, 2) + '\n');
  log.info(
    `research: wrote ${path.relative(ROOT, out)} in ${((Date.now() - t0) / 1000).toFixed(0)} s — ${r.keyFacts.length} facts, ${r.timeline.length} dates, ` +
      `${r.quotes.length} quotes, ${r.sources.length} sources, ${r.disputed.length} disputed`,
  );
  await collectImages(r);
}

main().catch((e) => {
  console.error(`research failed: ${(e as Error).message}`);
  process.exit(1);
});
