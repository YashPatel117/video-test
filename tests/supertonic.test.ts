import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import path from 'node:path';
import {test} from 'node:test';
import {loadPlan} from '../pipeline/lib/cli';
import {longVideoResource, reelCaption, shortVideoResource} from '../pipeline/lib/metadata';
import {defaultSpeaker, download, speakerOf} from '../pipeline/lib/supertonic';
import {classifyFailure} from '../pipeline/lib/recovery';
import {PlanSchema} from '../pipeline/schema';

const sample = path.join(process.cwd(), 'samples', 'plan.sample.json');
const py = process.platform === 'win32' ? path.join('py', '.venv', 'Scripts', 'python.exe') : path.join('py', '.venv', 'bin', 'python');

test('speaker: plan voice, else SUPERTONIC_SPEAKER, else 0', () => {
  const before = process.env.SUPERTONIC_SPEAKER;
  try {
    process.env.SUPERTONIC_SPEAKER = '';
    assert.equal(defaultSpeaker(), 0);
    assert.equal(speakerOf('hf_alpha'), 0, 'a plan from an older engine gets the channel speaker');
    process.env.SUPERTONIC_SPEAKER = '7';
    assert.equal(speakerOf('hf_alpha'), 7);
    assert.equal(speakerOf('supertonic-3'), 3);
    process.env.SUPERTONIC_SPEAKER = '12';
    assert.throws(() => defaultSpeaker(), /0-9/);
  } finally {
    if (before === undefined) delete process.env.SUPERTONIC_SPEAKER;
    else process.env.SUPERTONIC_SPEAKER = before;
  }
});

test('plans written for an older engine still load', () => {
  const raw = JSON.parse(fs.readFileSync(sample, 'utf8'));
  raw.voice = {engine: 'kokoro', voiceId: 'hf_alpha', speed: 1};
  const plan = PlanSchema.parse(raw);
  assert.equal(plan.voice.engine, 'supertonic');
  assert.equal(plan.voice.voiceId, 'hf_alpha', 'kept, so audio already made for that run is not stale');
});

test('every upload says the voice is AI-generated (licence condition)', () => {
  const {plan} = loadPlan(sample);
  for (const language of ['en', 'hi'] as const) {
    const p = {...plan, language};
    for (const text of [longVideoResource(p).snippet.description, shortVideoResource(p, p.shorts[0].id, undefined).snippet.description, reelCaption(p, p.shorts[0].id)]) assert.match(text, /AI-generated/);
  }
});

test('tts_supertonic: sentence splitting, clean-up, broken audio is rejected', {skip: !fs.existsSync(py) && 'py/.venv not installed'}, () => {
  const code = `
import sys, json, numpy as np
sys.path.insert(0, 'py')
from tts_supertonic import split_sentences, normalize_text, usable
print(json.dumps({
  'one_word_first': [s for s, _ in split_sentences('सोचिए! इसी कंपनी के चिप्स दुनिया चलाते हैं।')],
  'one_word_last': [s for s, _ in split_sentences('एक लंबा वाक्य यहाँ है। बस!')],
  'only': [s for s, _ in split_sentences('बस!')],
  'pauses': split_sentences('यह पहला वाक्य है। और फिर… कुछ नहीं हुआ!'),
  'punctuation_only': split_sentences(' … '),
  'clean': normalize_text('यह *बड़ा* राज़ है।'),
  'ellipsis': normalize_text('और फिर…'),
  'silent': usable(np.zeros(44100, dtype=np.float32), 44100),
  'empty': usable(np.zeros(0, dtype=np.float32), 44100),
  'real': usable(np.full(44100, 0.2, dtype=np.float32), 44100),
}))`;
  const r = spawnSync(py, ['-X', 'utf8', '-c', code], {encoding: 'utf8'});
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout.trim().split(/\r?\n/).pop()!);
  assert.equal(out.one_word_first.length, 1);
  assert.equal(out.one_word_last.length, 1);
  assert.deepEqual(out.only, ['बस!']);
  assert.deepEqual(out.pauses, [['यह पहला वाक्य है।', 0.32], ['और फिर…', 0.55], ['कुछ नहीं हुआ!', 0.4]]);
  assert.deepEqual(out.punctuation_only, []);
  assert.equal(out.clean, 'यह बड़ा राज़ है.');
  assert.equal(out.ellipsis, 'और फिर.');
  assert.deepEqual([out.silent, out.empty, out.real], [false, false, true]);
});

test('model download: reports progress; a stalled or refused download fails as a retryable network problem', async () => {
  const body = Buffer.alloc(300_000, 7);
  const server = http.createServer((req, res) => {
    if (req.url === '/busy') return void res.writeHead(503).end();
    res.writeHead(200, {'content-length': body.length});
    if (req.url === '/ok') res.end(body);
    else res.write(body.subarray(0, 1000)); // then silence
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const lines: string[] = [];
    assert.ok((await download(`${base}/ok`, (l) => lines.push(l))).equals(body));
    assert.match(lines.at(-1) ?? '', /100 %/);
    for (const p of ['/stall', '/busy'])
      await assert.rejects(download(`${base}${p}`, () => undefined, 300), (e: Error) => classifyFailure(`voice failed: ${e.message}`).kind === 'network');
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
