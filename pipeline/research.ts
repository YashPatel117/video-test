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
import {extractJson, runClaude} from './lib/claude';
import {ROOT, createLogger, parseArgs, resolveRun} from './lib/cli';
import {env} from './lib/env';
import type {TopicFile} from './topic';

const Src = z.string().min(1);
export const ResearchSchema = z.object({
  topic: z.string().min(1),
  angle: z.string().default(''),
  summary: z.string().min(1),
  /** The narrative arc the video should follow (hook → context → turning points → payoff). */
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
};

function prompt(topic: TopicFile, contentType: string, lang: string): string {
  const src = topic.source;
  return `Research this ${contentType} video topic thoroughly with WebSearch and WebFetch (read 5-10 good sources; open the pages, do not rely on snippets).

TOPIC: ${topic.topic}
${topic.angle ? `ANGLE: ${topic.angle}\n` : ''}${src ? `STARTING POINT: ${src.title} (${src.url})\n` : ''}${topic.pickedBy === 'manual' ? 'The topic was typed by the channel owner as a scenario: work out the most interesting, accurate story it points to.\n' : ''}
${STYLE[contentType] ?? ''}
The final video is narrated in ${lang === 'hi' ? 'Hindi for an Indian audience (still research in English; note what matters to Indian viewers)' : 'English'}.

Reply with ONLY a JSON object (no markdown fences), all text in English:
{
  "topic": "short title of the story",
  "angle": "the specific question / story the video answers",
  "summary": "5-8 sentence factual summary",
  "storyBeats": ["hook: the most surprising true moment", "context", "turning point 1", "...", "payoff / why it matters today"],
  "keyFacts": [{"fact": "one verifiable fact", "source": "<url>"}],          // 12-25 facts
  "timeline": [{"date": "1453-05-29", "event": "...", "source": "<url>"}],
  "numbers": [{"value": "53 days", "label": "length of the siege", "source": "<url>"}],
  "quotes": [{"quote": "exact words", "who": "speaker", "source": "<url>"}],   // only real, sourced quotes
  "people": [{"name": "...", "role": "..."}],
  "places": [{"name": "...", "lat": 41.01, "lon": 28.98}],
  "disputed": ["claims that are uncertain / contested — the script must not state these as fact"],
  "imageIdeas": [{"query": "2-4 concrete English nouns for Wikimedia Commons / museum search", "shows": "what the image shows"}],   // 10-20
  "sources": [{"title": "...", "url": "...", "publisher": "...", "date": "YYYY-MM-DD"}]
}`;
}

async function main() {
  const args = parseArgs();
  const {runDir, meta, key} = resolveRun(args);
  const log = createLogger(path.join(runDir, 'log.txt'));
  const out = path.join(runDir, 'research.json');
  if (fs.existsSync(out) && !args.force) {
    log.info(`research: kept existing ${path.relative(ROOT, out)} (--force to redo)`);
    return;
  }
  const topicFile = path.join(runDir, 'topic.json');
  if (!fs.existsSync(topicFile)) throw new Error(`No topic yet. Run: npm run stage:topic -- --run ${key}`);
  const topic = JSON.parse(fs.readFileSync(topicFile, 'utf8')) as TopicFile;

  log.info(`research: "${topic.topic}" (${meta.contentType}, ${meta.lang}) → claude -p with web search`);
  const opts = {tools: ['WebSearch', 'WebFetch'], model: env('RESEARCH_MODEL') ?? 'sonnet', timeoutMs: 20 * 60_000};
  const t0 = Date.now();
  let res = await runClaude(prompt(topic, meta.contentType, meta.lang), opts);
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
  fs.writeFileSync(out, JSON.stringify(r, null, 2) + '\n');
  log.info(
    `research: wrote ${path.relative(ROOT, out)} in ${((Date.now() - t0) / 1000).toFixed(0)} s — ${r.keyFacts.length} facts, ${r.timeline.length} dates, ` +
      `${r.quotes.length} quotes, ${r.sources.length} sources, ${r.disputed.length} disputed`,
  );
}

main().catch((e) => {
  console.error(`research failed: ${(e as Error).message}`);
  process.exit(1);
});
