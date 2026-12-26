import assert from 'node:assert/strict';
import {test} from 'node:test';
import {MODEL_UNAVAILABLE} from '../pipeline/lib/claude';
import {classifyFailure, garbledLines, parseResetTime} from '../pipeline/lib/recovery';

const at = (h: number, m = 0) => new Date(2026, 10, 15, h, m, 0, 0);

test('parseResetTime: 12-hour, 24-hour and next-day times', () => {
  assert.equal(parseResetTime('resets 6:30pm (Asia/Kolkata)', at(17, 55))?.getHours(), 18);
  assert.equal(parseResetTime('resets 6:30pm', at(17, 55))?.getMinutes(), 30);
  assert.equal(parseResetTime('resets 7am', at(23, 0))?.getDate(), 16, 'already past today → tomorrow');
  assert.equal(parseResetTime('resets at 18:05', at(10))?.getHours(), 18);
  assert.equal(parseResetTime('resets 12am', at(22))?.getHours(), 0);
  assert.equal(parseResetTime('no time here'), undefined);
});

test('classifyFailure: the real Claude limit message → wait until reset + 2 min', () => {
  const f = classifyFailure("plan failed: claude -p failed (success): You've hit your 5-hour limit · resets 6:30pm (Asia/Kolkata)", at(18, 2));
  assert.equal(f.kind, 'limit');
  if (f.kind === 'limit') assert.deepEqual([f.resumeAt.getHours(), f.resumeAt.getMinutes()], [18, 32]);
});

test('classifyFailure: limit without a time → look again in ~30 min', () => {
  const f = classifyFailure('claude -p failed: You have reached your usage limit', at(10));
  assert.equal(f.kind, 'limit');
  if (f.kind === 'limit') assert.equal(f.resumeAt.getTime() - at(10).getTime(), 32 * 60_000);
});

test('classifyFailure: dropped connections are retried', () => {
  for (const line of [
    'httpx2.ConnectError: [WinError 10054] An existing connection was forcibly closed by the remote host',
    'huggingface_hub.errors.LocalEntryNotFoundError: Got: ConnectError',
    'httpx2.RemoteProtocolError: Server disconnected without sending a response.',
    'TypeError: fetch failed',
    'upload failed: HTTP 503 for https://www.googleapis.com/upload: backend error',
    'Error: read ECONNRESET',
    'claude -p timed out after 20 min',
  ])
    assert.equal(classifyFailure(`some log\n${line}\nstage failed`).kind, 'network', line);
});

test('classifyFailure: real problems are not retried', () => {
  for (const tail of [
    'qa: 5 error(s), 2 warning(s)\nqa failed: 5 QA error(s) — fix and re-render before uploading',
    'plan failed: no valid plan after 3 attempts — see runs/x/planner/',
    "ValueError: Calling nonzero on 0d arrays is not allowed.\nvoice failed: py/tts_supertonic.py exited with code 1",
    "ImportError: cannot import name 'runtime_version' from 'google.protobuf'",
  ])
    assert.equal(classifyFailure(tail).kind, 'fatal', tail);
});

test('classifyFailure: an early optional-source error does not count', () => {
  const early = ['topic: reddit failed: HTTP 429 for https://www.reddit.com', ...Array.from({length: 25}, (_, i) => `line ${i}`), 'plan failed: Plan failed validation'];
  assert.equal(classifyFailure(early.join('\n')).kind, 'fatal');
});

test('MODEL_UNAVAILABLE: the real "needs credits" message switches models, a usage limit does not', () => {
  assert.ok(MODEL_UNAVAILABLE.test('claude -p failed (success): Fable 5.2 requires usage credits. Switch to another model, or manage usage credits at https://claude.ai/settings/usage'));
  assert.ok(!MODEL_UNAVAILABLE.test("You've hit your 5-hour limit · resets 6:30pm (Asia/Kolkata)"));
});

test('garbledLines: far below the normal range only', () => {
  const qa = {s1: {match: 0.98}, s3: {match: 0.12}, s9: {match: 0.44}, s40: {match: 0.27}};
  assert.deepEqual(garbledLines(qa, 'hi'), ['s3', 's40']);
  assert.deepEqual(garbledLines(qa, 'en'), ['s3', 's9', 's40']);
  assert.deepEqual(garbledLines(undefined, 'hi'), []);
});
