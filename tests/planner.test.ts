import assert from 'node:assert/strict';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import {test} from 'node:test';
import {catalogueLines} from '../pipeline/lib/catalogue';
import {loadPlan} from '../pipeline/lib/cli';
import {longVideoResource} from '../pipeline/lib/metadata';
import {translatedLines} from '../pipeline/lib/hindi';
import {applyPlanPatch} from '../pipeline/lib/plan-patch';
import {CONTENT_TYPES} from '../pipeline/lib/runs';
import {nicheConfig} from '../pipeline/niches';
import {searchCommons} from '../pipeline/providers/commons';
import {PlanSchema} from '../pipeline/schema';

const plan = {topic: 't', long: {title: 'A', tags: ['x']}, scenes: [{id: 's1', n: 1}, {id: 's2', n: 2}, {id: 's3', n: 3}], shorts: [{id: 'a'}, {id: 'b'}]};

test('applyPlanPatch: changes only what the correction names, in place', () => {
  const out = applyPlanPatch(plan, {scenes: [{id: 's2', n: 20}], insertAfter: {s1: [{id: 's1b', n: 9}]}, removeScenes: ['s3'], removeShorts: ['b'], long: {title: 'B'}}) as typeof plan;
  assert.deepEqual(out.scenes, [{id: 's1', n: 1}, {id: 's1b', n: 9}, {id: 's2', n: 20}]);
  assert.deepEqual(out.shorts, [{id: 'a'}]);
  assert.deepEqual(out.long, {title: 'B', tags: ['x']});
  assert.equal(plan.scenes.length, 3, 'the original is untouched');
});

test('applyPlanPatch: a complete plan sent instead of a correction still works; junk is refused', () => {
  assert.deepEqual((applyPlanPatch(plan, plan) as typeof plan).scenes, plan.scenes);
  assert.throws(() => applyPlanPatch(plan, [1]));
});

test('every content type has sources and passes the plan schema enum', () => {
  for (const t of CONTENT_TYPES) {
    assert.ok(nicheConfig(t).evergreen.length > 3, t);
    assert.ok(PlanSchema.shape.contentType.safeParse(t).success, t);
  }
});

test('catalogueLines: id, readable title, size', () => {
  const c = {provider: 'commons', id: '7', text: 'Colosseum in Rome jpg', width: 900, height: 600} as Parameters<typeof catalogueLines>[0][string];
  assert.equal(catalogueLines({'commons-7': c}), 'commons-7 | Colosseum in Rome | 900x600');
});

test('searchCommons: "too busy" is retried and never returned as an empty result', async () => {
  let calls = 0;
  const server = http.createServer((req, res) => {
    calls++;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(req.url === '/down' || calls < 3 ? {error: {code: 'cirrussearch-too-busy-error'}} : {query: {pages: {}}}));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    assert.deepEqual(await searchCommons(`${base}/x`, {}, [1, 1]), {query: {pages: {}}});
    assert.equal(calls, 3);
    await assert.rejects(searchCommons(`${base}/down`, {}, [1]), /too-busy/);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test('description: every credit a licence requires survives the 5,000-byte limit', () => {
  const {plan} = loadPlan('samples/plan.sample.json');
  const item = (id: string, lic: string) => ({kind: 'image' as const, file: 'x.jpg', provider: 'commons', id, pageUrl: `https://c.org/${id}`, author: `A${id} (${lic})`, query: '', credits: [`Photo: A${id} (${lic}) via Wikimedia Commons - https://c.org/${id}`]});
  const items = Object.fromEntries(Array.from({length: 40}, (_, i) => [`s${i}`, item(String(1000 + i), i % 2 ? 'CC BY 3.0' : 'Public domain')]));
  const desc = longVideoResource({...plan, long: {...plan.long, description: 'लंबा विवरण '.repeat(400)}}, {items, missing: [], credits: []}).snippet.description;
  assert.ok(Buffer.byteLength(desc) <= 5000);
  for (let i = 1; i < 40; i += 2) assert.ok(desc.includes(`?curid=${1000 + i}`), `credit ${i}`);
});

test('translatedLines: flags English sentence patterns, in either spelling of ज़, and leaves natural Hindi alone', () => {
  const nukta = 'एक नज़रिए से, इसमें कुछ गलत भी नहीं।';
  const lines = [nukta.normalize('NFC'), nukta.replace(/\u095B/g, '\u091C\u093C'), nukta.replace(/\u091C\u093C/g, '\u095B'), 'और सच कहें, तो इसमें बुराई भी क्या है?', 'असली बात तो पहली लाइन में ही छुपी है।'];
  assert.deepEqual(translatedLines(lines.map((text, i) => ({id: `s${i}`, text}))).map((p) => p.slice(0, 2)), ['s0', 's1', 's2']);
});
