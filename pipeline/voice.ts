/**
 * Stage — voice. Supertonic 3 (local, CPU, Hindi + English), see lib/supertonic.ts and py/tts_supertonic.py.
 * → <runDir>/audio/<key>.wav + audio/voice.json.
 * Unchanged lines (same text, voice, speed and pace) are reused unless --force.
 *
 * Per-scene `pace` (slow / normal / fast) scales the speed; sentence pauses are added in py/tts_supertonic.py.
 *
 * Usage: npm run stage:voice -- --run <channel>/<id>   (or --plan path/to/plan.json) [--force]
 */
import fs from 'node:fs';
import path from 'node:path';
import {writeJsonAtomic} from './lib/fsx';
import {runPythonJob} from './lib/python';
import {MODEL_DIR, STEPS, ensureModel, speakerOf, voiceIdOf} from './lib/supertonic';
import {PACE_SPEED} from './schema';
import {fileSafe, narrationItems, readJson, stageContext, voiceHash, voiceManifestPath, type VoiceManifest} from './lib/run';

type TtsResult = {sampleRate: number; items: {key: string; out: string; durationSec: number; peak: number}[]};

async function main() {
  const {args, runDir, log, plan} = stageContext('voice');
  const {voiceId, speed} = plan.voice;
  const audioDir = path.join(runDir, 'audio');
  fs.mkdirSync(audioDir, {recursive: true});

  const speaker = speakerOf(voiceId);
  // Stored in voice.json; a change (other speaker, other delivery, audio of an older engine) re-synthesizes the lines.
  const tuning = `supertonic3-v1:${speaker}`;
  const prev = args.force ? undefined : readJson<VoiceManifest>(voiceManifestPath(runDir));
  const reuse = prev?.tuning === tuning ? prev : undefined;
  const manifest: VoiceManifest = {engine: 'supertonic', speaker: voiceIdOf(speaker), tuning, voiceId, speed, items: {}};
  const todo: {key: string; text: string; out: string; hash: string; speed: number}[] = [];

  for (const {key, text, pace} of narrationItems(plan)) {
    const hash = voiceHash(text, voiceId, speed, pace);
    const file = `audio/${fileSafe(key)}.wav`;
    const cached = reuse?.items[key];
    // <wav>.json is written with each finished line, so it wins over voice.json (older after a crash).
    const side = args.force ? undefined : readJson<{hash?: string; durationSec: number}>(path.join(runDir, `${file}.json`));
    if (side && side.hash === `${hash}|${tuning}` && fs.existsSync(path.join(runDir, file))) {
      manifest.items[key] = {file, durationSec: side.durationSec, hash};
    } else if (cached && cached.hash === hash && fs.existsSync(path.join(runDir, cached.file))) {
      manifest.items[key] = cached;
    } else {
      todo.push({key, text, out: path.join(runDir, file), hash, speed: Math.round(speed * PACE_SPEED[pace] * 100) / 100});
    }
  }
  log.info(`voice: ${todo.length} to synthesize, ${Object.keys(manifest.items).length} reused (Supertonic 3, speaker ${speaker}, speed ${speed})`);

  // Whatever these files held before no longer counts as finished.
  for (const t of todo) fs.rmSync(`${t.out}.json`, {force: true});
  // Another voice's voice.json would vouch for files this one is about to overwrite.
  if (!reuse) fs.rmSync(voiceManifestPath(runDir), {force: true});

  if (todo.length) {
    await ensureModel((l) => log.info(`  tts | ${l}`));
    const res = await runPythonJob<TtsResult>(
      'tts_supertonic.py',
      {modelDir: MODEL_DIR, speaker, lang: plan.language, steps: STEPS, items: todo.map((t) => ({...t, hash: `${t.hash}|${tuning}`}))},
      (line) => log.info(`  tts | ${line}`),
    );
    for (const r of res.items) {
      const job = todo.find((t) => t.key === r.key)!;
      manifest.items[r.key] = {file: path.relative(runDir, r.out).split(path.sep).join('/'), durationSec: r.durationSec, hash: job.hash};
    }
  }

  writeJsonAtomic(voiceManifestPath(runDir), manifest);
  const total = Object.values(manifest.items).reduce((a, b) => a + b.durationSec, 0);
  const longTotal = plan.scenes.reduce((a, s) => a + (manifest.items[s.id]?.durationSec ?? 0), 0);
  log.info(`voice: wrote ${path.relative(process.cwd(), voiceManifestPath(runDir))} (${Object.keys(manifest.items).length} lines, ${total.toFixed(1)}s audio; long-video narration ${(longTotal / 60).toFixed(1)} min)`);
}

main().catch((e) => {
  console.error(`voice failed: ${(e as Error).message}`);
  process.exit(1);
});
