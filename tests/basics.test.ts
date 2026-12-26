import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {extractJson} from '../pipeline/lib/claude';
import {loadPlan, parseArgs} from '../pipeline/lib/cli';
import {writeFileAtomic, writeJsonAtomic} from '../pipeline/lib/fsx';
import {layoutSegments, longSegments, shortSegments, FPS} from '../remotion/src/lib/timeline';

test('writeFileAtomic: replaces the file and leaves no temp file behind', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'avc-test-'));
  const f = path.join(dir, 'sub', 'state.json');
  writeJsonAtomic(f, {a: 1});
  writeJsonAtomic(f, {a: 2});
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), {a: 2});
  writeFileAtomic(f, 'plain');
  assert.equal(fs.readFileSync(f, 'utf8'), 'plain');
  assert.deepEqual(fs.readdirSync(path.dirname(f)), ['state.json']);
  fs.rmSync(dir, {recursive: true, force: true});
});

test('extractJson: fenced, wrapped in prose, arrays', () => {
  assert.deepEqual(extractJson('```json\n{"a": 1}\n```'), {a: 1});
  assert.deepEqual(extractJson('Here is the plan:\n{"a": {"b": [1, 2]}}\nHope it helps'), {a: {b: [1, 2]}});
  assert.deepEqual(extractJson('[1, 2, 3]'), [1, 2, 3]);
  assert.throws(() => extractJson('no json at all'));
});

test('parseArgs: values, flags, --no- flags', () => {
  assert.deepEqual(parseArgs(['--run', 'main/x', '--skip-upload', '--from=voice', '--no-auto-publish']), {run: 'main/x', 'skip-upload': true, from: 'voice', 'no-auto-publish': true});
});

test('sample plan validates and lays out a timeline for the long video and every Short', () => {
  const {plan} = loadPlan(path.join(process.cwd(), 'samples', 'plan.sample.json'));
  const long = layoutSegments(longSegments(plan), FPS);
  assert.ok(long.durationInFrames > FPS * 10, 'long video has a real length');
  assert.ok(plan.shorts.length >= 1);
  for (const s of plan.shorts) assert.ok(layoutSegments(shortSegments(plan, s.id), FPS).durationInFrames > 0, `short ${s.id}`);
});
