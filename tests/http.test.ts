import assert from 'node:assert/strict';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import {test} from 'node:test';
import {HttpError, getJson} from '../pipeline/lib/http';

test('getJson: a short Retry-After is waited out, a very long one is refused at once', async () => {
  let calls = 0;
  const server = http.createServer((req, res) => {
    calls++;
    if (req.url === '/day') res.writeHead(429, {'retry-after': '84686'}).end('{}');
    else if (calls === 1) res.writeHead(429, {'retry-after': '1'}).end('{}');
    else res.writeHead(200).end('{"ok":true}');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  assert.deepEqual((await getJson(`${base}/short`)).data, {ok: true});
  calls = 0;
  const t0 = Date.now();
  await assert.rejects(getJson(`${base}/day`), (e) => e instanceof HttpError && e.status === 429);
  assert.equal(calls, 1);
  assert.ok(Date.now() - t0 < 1000);
  server.close();
});
