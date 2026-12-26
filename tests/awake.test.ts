import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {test} from 'node:test';
import {keepAwake} from '../pipeline/lib/awake';
import {alive} from '../pipeline/lib/proc';

test('keepAwake: blocks idle sleep while the process lives, and ends with it', {skip: process.platform !== 'darwin'}, async () => {
  const job = spawn('sleep', ['30']);
  const guard = keepAwake(job.pid)!;
  const until = async (ok: () => boolean) => {
    for (let i = 0; i < 50 && !ok(); i++) await new Promise((r) => setTimeout(r, 100));
    return ok();
  };
  const holds = () => new RegExp(`pid ${guard}\\(caffeinate\\).*PreventUserIdleSystemSleep`).test(spawnSync('pmset', ['-g', 'assertions'], {encoding: 'utf8'}).stdout);
  assert.ok(await until(holds));
  job.kill();
  assert.ok(await until(() => !alive(guard)));
});
