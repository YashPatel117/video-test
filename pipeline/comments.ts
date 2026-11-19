/**
 * Reply to every unanswered comment on the channel's videos (dashboard button "💬 reply to comments").
 *
 * 1. commentThreads.list for the channel → comments without a reply from the channel and not handled before
 *    (data/comments.json keeps what was replied to / skipped).
 * 2. One `claude -p` call (COMMENTS_MODEL, default sonnet, no tools) drafts replies using each video's own
 *    script + research facts, in the commenter's language (English / Hindi / Hinglish). It skips spam,
 *    abuse, self-promotion and anything needing a human (those stay for manual review).
 * 3. Posts the replies (comments.insert, 50 quota units each; capped by --max, default 40 per run).
 *
 * Usage: npm run comments -- [--dry-run] [--max 40] [--channel main]
 */
import fs from 'node:fs';
import path from 'node:path';
import {extractJson, runClaude} from './lib/claude';
import {ROOT, parseArgs} from './lib/cli';
import {myChannelId, recentThreads, reply, type Thread} from './lib/comments';
import {env} from './lib/env';
import {readJson} from './lib/run';
import {channel, listRuns, runDirOf} from './lib/runs';
import {canComment, useYoutubeChannel, youtubeConfigured} from './lib/youtube';

const STORE = path.join(ROOT, 'data', 'comments.json');
const LOG = path.join(ROOT, 'data', 'comments.log');

type Handled = {videoId: string; author: string; comment: string; action: 'replied' | 'skipped'; reply?: string; reason?: string; at: string};
type Store = {handled: Record<string, Handled>; lastRun?: string};

const log = (m: string) => {
  const line = `[${new Date().toISOString()}] ${m}`;
  console.log(m);
  fs.mkdirSync(path.dirname(LOG), {recursive: true});
  fs.appendFileSync(LOG, line + '\n');
};

/** What each uploaded video is about: title + the facts it states (for accurate replies). */
export function videoContext(): Map<string, {title: string; lang: string; context: string}> {
  const map = new Map<string, {title: string; lang: string; context: string}>();
  for (const meta of listRuns()) {
    const dir = runDirOf(meta.channel, meta.id);
    const up = readJson<{youtube?: Record<string, {videoId: string}>}>(path.join(dir, 'upload.json'));
    const plan = readJson<{long: {title: string}; scenes: {id: string; narration: string}[]; shorts: {id: string; title: string; hook: string; sceneIds: string[]}[]}>(path.join(dir, 'plan.json'));
    if (!up?.youtube || !plan) continue;
    const research = readJson<{summary: string; keyFacts: {fact: string}[]}>(path.join(dir, 'research.json'));
    const script = plan.scenes.map((s) => s.narration).join(' ');
    const facts = research ? `${research.summary}\nFacts: ${research.keyFacts.slice(0, 15).map((f) => f.fact).join(' | ')}` : '';
    for (const [key, v] of Object.entries(up.youtube)) {
      const sh = plan.shorts.find((s) => s.id === key);
      const title = key === 'long' ? plan.long.title : sh?.title ?? plan.long.title;
      const longId = up.youtube.long?.videoId;
      map.set(v.videoId, {
        title,
        lang: meta.lang,
        context: `${facts}\nScript (excerpt): ${script.slice(0, 2500)}${longId && key !== 'long' ? `\nFull video: https://youtu.be/${longId}` : ''}`,
      });
    }
  }
  return map;
}

type Draft = {commentId: string; action: 'reply' | 'skip'; reply?: string; reason?: string};

export async function draft(todo: Thread[], ctx: Map<string, {title: string; lang: string; context: string}>): Promise<Draft[]> {
  const byVideo = new Map<string, Thread[]>();
  for (const t of todo) byVideo.set(t.videoId, [...(byVideo.get(t.videoId) ?? []), t]);
  const blocks = [...byVideo].map(([vid, ts]) => {
    const c = ctx.get(vid);
    return `### VIDEO ${vid}: ${c?.title ?? '(not made by the pipeline — title unknown)'}
${c ? `CONTEXT:\n${c.context}` : 'CONTEXT: none — only reply to simple thanks/praise; skip factual questions.'}
COMMENTS:
${ts.map((t) => `- id=${t.commentId} | ${t.author}: ${t.text.replace(/\s+/g, ' ').slice(0, 500)}`).join('\n')}`;
  });
  const prompt = `You reply to YouTube comments for a faceless explainer channel ("${channel().name}") about space, history and news, in English and Hindi.

For EACH comment decide "reply" or "skip" and write the reply.
Reply rules:
- Same language and script as the comment (English → English; Hindi/Devanagari → Hindi; Hinglish in Latin letters → Hinglish).
- 1-3 short sentences, warm and human, like a creator who cares. Answer questions accurately: use the video's CONTEXT first;
  for well-established science / history facts beyond it, answer confidently if you are certain. Only if it is genuinely
  unknown or disputed, say so briefly. No made-up numbers.
- Never mention "context", "excerpt", "script", prompts or that you are an AI — you speak as the channel.
- Thank praise briefly and add one interesting fact or a question back to keep the conversation going.
- Corrections: thank them; if they are right per the context, agree; if not, politely give the fact.
- No links except the "Full video" link from the context when someone asks for more. No hashtags. At most one emoji.
- Never argue about politics/religion; never reply to insults.
Skip: spam, scams, self-promotion, links, abuse/hate, sexual content, personal data, anything legal/medical/financial advice,
and anything that needs the owner personally (collaborations, business). Give a short reason for each skip.

${blocks.join('\n\n')}

Reply with ONLY a JSON array: [{"commentId": "...", "action": "reply", "reply": "..."} | {"commentId": "...", "action": "skip", "reason": "..."}]`;
  const res = await runClaude(prompt, {tools: [], model: env('COMMENTS_MODEL') ?? 'sonnet', timeoutMs: 8 * 60_000});
  const arr = extractJson(res.text);
  if (!Array.isArray(arr)) throw new Error('drafts were not a JSON array');
  return arr as Draft[];
}

async function main() {
  const args = parseArgs();
  const dry = Boolean(args['dry-run']);
  const max = Number(args.max ?? 40);
  const ch = channel(typeof args.channel === 'string' ? args.channel : undefined);
  useYoutubeChannel(ch.youtube);
  if (!youtubeConfigured()) throw new Error('YouTube is not connected (docs/UPLOADS.md)');
  if (!dry && !(await canComment())) throw new Error('YouTube permission for comments is missing — click "reconnect YouTube" in the dashboard (one time)');

  const store: Store = readJson<Store>(STORE) ?? {handled: {}};
  const channelId = await myChannelId();
  const threads = await recentThreads(channelId);
  const todo = threads.filter((t) => !t.answered && !store.handled[t.commentId]).slice(0, max);
  log(`comments: ${threads.length} recent comments, ${threads.filter((t) => !t.answered).length} without our reply, ${todo.length} new to handle${dry ? ' (dry run)' : ''}`);
  if (!todo.length) return;

  const drafts = await draft(todo, videoContext());
  let posted = 0;
  let skipped = 0;
  for (const t of todo) {
    const d = drafts.find((x) => x.commentId === t.commentId);
    const base = {videoId: t.videoId, author: t.author, comment: t.text.slice(0, 300), at: new Date().toISOString()};
    if (!d || d.action !== 'reply' || !d.reply?.trim()) {
      skipped++;
      log(`  skip  ${t.author}: "${t.text.slice(0, 80)}" — ${d?.reason ?? 'no draft'}`);
      if (!dry) store.handled[t.commentId] = {...base, action: 'skipped', reason: d?.reason ?? 'no draft'};
      continue;
    }
    const text = d.reply.trim().slice(0, 1500);
    if (dry) {
      log(`  [dry] ${t.author}: "${t.text.slice(0, 80)}"\n        → ${text}`);
      continue;
    }
    try {
      await reply(t.commentId, text);
      posted++;
      store.handled[t.commentId] = {...base, action: 'replied', reply: text};
      log(`  reply ${t.author}: "${t.text.slice(0, 80)}" → ${text}`);
    } catch (e) {
      log(`  ERROR replying to ${t.commentId}: ${(e as Error).message}`);
      if (/permission|scope|403/.test((e as Error).message)) break;
    }
    fs.writeFileSync(STORE, JSON.stringify(store, null, 2) + '\n');
  }
  store.lastRun = new Date().toISOString();
  if (!dry) fs.writeFileSync(STORE, JSON.stringify(store, null, 2) + '\n');
  log(`comments: done — ${posted} replied, ${skipped} skipped (left for you)`);
}

if (!process.env.COMMENTS_NO_MAIN)
  main().catch((e) => {
    log(`comments failed: ${(e as Error).message}`);
    process.exit(1);
  });
