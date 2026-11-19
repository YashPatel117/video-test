import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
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

const parlerPy = process.platform === 'win32' ? path.join('py', '.venv-parler', 'Scripts', 'python.exe') : path.join('py', '.venv-parler', 'bin', 'python');
test('tts_parler: short sentences are joined, broken audio is rejected', {skip: !fs.existsSync(parlerPy) && 'py/.venv-parler not installed'}, () => {
  const code = `
import sys, json, numpy as np
sys.path.insert(0, 'py')
from tts_parler import split_sentences, usable
print(json.dumps({
  'short_first': [s for s, _ in split_sentences('और आज? सोचिए, इसी कंपनी के चिप्स दुनिया चलाते हैं।')],
  'short_last': [s for s, _ in split_sentences('एक लंबा वाक्य यहाँ है। बस!')],
  'only_short': [s for s, _ in split_sentences('बस!')],
  'two': [s for s, _ in split_sentences('यह पहला पूरा वाक्य है। यह दूसरा पूरा वाक्य है।')],
  'scalar': bool(usable(np.atleast_1d(np.float32(0.3)), 44100)),
  'silent': bool(usable(np.zeros(44100, dtype=np.float32), 44100)),
  'real': bool(usable(np.full(44100, 0.2, dtype=np.float32), 44100)),
}))`;
  const r = spawnSync(parlerPy, ['-X', 'utf8', '-c', code], {encoding: 'utf8'});
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout.trim().split(/\r?\n/).pop()!);
  assert.equal(out.short_first.length, 1, 'a 2-word opener is spoken together with the next sentence');
  assert.equal(out.short_last.length, 1);
  assert.deepEqual(out.only_short, ['बस!']);
  assert.equal(out.two.length, 2);
  assert.deepEqual([out.scalar, out.silent, out.real], [false, false, true]);
});
