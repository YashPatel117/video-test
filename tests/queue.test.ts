import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {capacity, enterLane, exclusively, holds, laneOf} from '../pipeline/lib/lanes';
import {openAreas} from '../pipeline/lib/variety';
import {NICHES} from '../pipeline/niches';
import {decide, editQueue, mixRound, newItem, parseMix, readQueue, removeItem, resumeStage, retryItems, type Queue} from '../pipeline/lib/queue';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'avc-queue-'));
const ok = {today: '2026-12-26', freeGb: 50, waitingReview: 0};
const queue = (o: Partial<Queue> = {}): Queue => ({...readQueue('/nonexistent/queue.json'), ...o});
const item = (o = {}) => ({...newItem({type: 'society', lang: 'hi'}), ...o});

test('lanes: only one CPU-heavy stage at a time, two internet stages', () => {
  assert.equal(laneOf('render'), 'heavy');
  assert.equal(laneOf('voice'), 'heavy');
  assert.equal(laneOf('plan'), 'web');
  assert.equal(capacity('heavy'), 1);
  assert.equal(capacity('web'), 2);
});

test('lanes: the second run waits, and the oldest run goes first', async () => {
  const dir = tmp();
  const order: string[] = [];
  const first = await enterLane('heavy', {run: 'a', order: '0'}, {dir, pollMs: 10});
  let waited = false;
  const young = enterLane('heavy', {run: 'young', order: '2'}, {dir, pollMs: 10, onWait: () => (waited = true)}).then((r) => (order.push('young'), r()));
  const old = enterLane('heavy', {run: 'old', order: '1'}, {dir, pollMs: 10}).then((r) => (order.push('old'), r()));
  await new Promise((r) => setTimeout(r, 60));
  assert.ok(waited);
  assert.deepEqual(order, []);
  first();
  await Promise.all([young, old]);
  assert.deepEqual(order, ['old', 'young']);
  assert.deepEqual(fs.readdirSync(dir), []);
  fs.rmSync(dir, {recursive: true});
});

test('lanes: a place held by a dead process, or from before a restart, is free', async () => {
  const dir = tmp();
  const dead = spawn(process.execPath, ['-e', '']);
  await new Promise((r) => dead.on('exit', r));
  fs.writeFileSync(path.join(dir, 'heavy.0.json'), JSON.stringify({pid: dead.pid, run: 'x', at: new Date().toISOString()}));
  (await enterLane('heavy', {run: 'a', order: '0'}, {dir, pollMs: 10}))();
  assert.equal(holds({pid: process.pid, run: 'x', at: '2001-01-01T00:00:00Z'}), false);
  fs.rmSync(dir, {recursive: true});
});

test('exclusively: several processes changing one file lose nothing', async () => {
  const dir = tmp();
  const f = path.join(dir, 'n.json');
  fs.writeFileSync(f, '0');
  const code = `import fs from 'node:fs'; import {exclusively} from ${JSON.stringify(path.resolve('pipeline/lib/lanes.ts'))};
for (let i = 0; i < 40; i++) exclusively(${JSON.stringify(f)}, () => fs.writeFileSync(${JSON.stringify(f)}, String(Number(fs.readFileSync(${JSON.stringify(f)}, 'utf8')) + 1)));`;
  const script = path.join(dir, 'w.mts');
  fs.writeFileSync(script, code);
  const codes = await Promise.all([1, 2, 3].map(() => new Promise((r) => spawn(process.execPath, ['--import', 'tsx', script], {stdio: 'inherit'}).on('exit', r))));
  assert.deepEqual(codes, [0, 0, 0]);
  assert.equal(fs.readFileSync(f, 'utf8'), '120');
  exclusively(f, () => undefined);
  fs.rmSync(dir, {recursive: true});
});

test('queue: starts, fills up to three, holds and finishes', () => {
  const a = item();
  assert.deepEqual(decide(queue({items: [a]}), ok), {do: 'start', item: a});
  assert.equal(decide(queue(), ok).do, 'finished');
  assert.equal(decide(queue({mix: parseMix('society:hi')}), ok).do, 'refill');
  const three = [1, 2, 3].map(() => item({state: 'running'}));
  assert.equal(decide(queue({items: [...three, a]}), ok).do, 'wait');
  assert.equal(decide(queue({items: [a]}), {...ok, freeGb: 2}).do, 'hold');
  assert.equal(decide(queue({items: [a]}), {...ok, waitingReview: 4}).do, 'hold');
  assert.equal(decide(queue({items: [a], stop: 'finish'}), ok).do, 'finished');
  assert.equal(decide(queue({items: [three[0], a], stop: 'finish'}), ok).do, 'wait');
});

test('queue: the daily number counts new videos, not resumed ones', () => {
  const full = {startedToday: {date: ok.today, count: 2}};
  const begun = item({run: 'main/x'});
  assert.equal(decide(queue({...full, items: [item()]}), ok).do, 'hold');
  assert.equal(decide(queue({...full, items: [item()]}), {...ok, today: '2026-12-27'}).do, 'start');
  assert.deepEqual(decide(queue({...full, items: [item(), begun]}), {...ok, waitingReview: 9}), {do: 'start', item: begun});
});

test('queue: mix alternates and bad mixes are refused', () => {
  assert.deepEqual(mixRound(parseMix('society:hi:2,history:hi:1')).map((m) => m.type), ['society', 'history', 'society']);
  assert.deepEqual(parseMix('off'), []);
  assert.throws(() => parseMix('cooking:hi:1'));
  assert.throws(() => parseMix('news:hi:0'));
});

test('queue: file edits, retry, remove, resume point', () => {
  const dir = tmp();
  const f = path.join(dir, 'q.json');
  const bad = item({state: 'failed', error: 'x'});
  const busy = item({state: 'running'});
  editQueue((q) => void q.items.push(bad, busy), f);
  assert.equal(editQueue((q) => retryItems(q), f), 1);
  assert.equal(readQueue(f).items[0].state, 'queued');
  assert.equal(editQueue((q) => removeItem(q, busy.id), f), false);
  assert.equal(editQueue((q) => removeItem(q, bad.id), f), true);
  assert.equal(resumeStage({stages: {topic: {state: 'done'}, research: {state: 'failed'}}}), 'research');
  assert.equal(resumeStage({stages: {}}), 'topic');
  fs.rmSync(dir, {recursive: true});
});

test('variety: a used area rests, and there is always something left to choose', () => {
  const areas = NICHES.society.areas;
  assert.deepEqual(openAreas(areas, []), areas);
  assert.ok(!openAreas(areas, ['screens and fame', undefined]).includes('screens and fame'));
  const latest = areas.slice(0, 6);
  assert.ok(openAreas(areas, latest).includes(areas[5]), 'after five other videos an area is open again');
  for (const n of Object.values(NICHES)) {
    assert.ok(openAreas(n.areas, n.areas).length >= 2);
    for (const f of n.feeds) if (f.area) assert.ok(n.areas.includes(f.area), f.id);
  }
});
