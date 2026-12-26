import assert from 'node:assert/strict';
import {test} from 'node:test';
import {cueGainAt, cuePoints} from '../remotion/src/lib/music';

const scenes = [{from: 0}, {from: 200, music: 'off' as const}, {from: 400, music: 'off' as const}, {from: 600, music: 'swell' as const}, {from: 800}];

test('music cues: no cues = unchanged level', () => {
  const p = cuePoints([{from: 0}, {from: 200}]);
  assert.equal(p.length, 1);
  for (const f of [0, 199, 200, 5000]) assert.equal(cueGainAt(p, f), 1);
});

test('music cues: off, swell and back to normal, settled before the narration starts', () => {
  const p = cuePoints(scenes);
  assert.equal(p.length, 4, 'consecutive equal cues are merged');
  assert.equal(cueGainAt(p, 100), 1);
  assert.equal(cueGainAt(p, 207), 0);
  assert.equal(cueGainAt(p, 410), 0);
  assert.equal(cueGainAt(p, 607), 1.5);
  assert.equal(cueGainAt(p, 807), 1);
});

test('music cues: changes fade, never jump', () => {
  const p = cuePoints(scenes);
  for (let f = 1; f < 1000; f++) assert.ok(Math.abs(cueGainAt(p, f) - cueGainAt(p, f - 1)) < 0.1, `jump at frame ${f}`);
});
