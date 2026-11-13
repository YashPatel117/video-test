/**
 * Stage 3 — voice. Kokoro TTS → <runDir>/audio/<key>.wav + audio/voice.json.
 * Unchanged lines (same text, voice and speed) are reused unless --force.
 *
 * Usage: npm run stage:voice -- --date 2026-11-13   (or --plan path/to/plan.json) [--force]
 */
import fs from 'node:fs';
import path from 'node:path';
import {runPythonJob} from './lib/python';
import {fileSafe, narrationItems, readJson, stageContext, voiceHash, voiceManifestPath, type VoiceManifest} from './lib/run';

type TtsResult = {sampleRate: number; items: {key: string; out: string; durationSec: number; peak: number}[]};

async function main() {
  const {args, runDir, log, plan} = stageContext('voice');
  const {voiceId, speed} = plan.voice;
  const audioDir = path.join(runDir, 'audio');
  fs.mkdirSync(audioDir, {recursive: true});

  const prev = args.force ? undefined : readJson<VoiceManifest>(voiceManifestPath(runDir));
  const manifest: VoiceManifest = {engine: 'kokoro', voiceId, speed, items: {}};
  const todo: {key: string; text: string; out: string; hash: string}[] = [];

  for (const {key, text} of narrationItems(plan)) {
    const hash = voiceHash(text, voiceId, speed);
    const file = `audio/${fileSafe(key)}.wav`;
    const cached = prev?.items[key];
    if (cached && cached.hash === hash && fs.existsSync(path.join(runDir, cached.file))) {
      manifest.items[key] = cached;
    } else {
      todo.push({key, text, out: path.join(runDir, file), hash});
    }
  }
  log.info(`voice: ${todo.length} to synthesize, ${Object.keys(manifest.items).length} reused (voice=${voiceId}, speed=${speed})`);

  if (todo.length) {
    const res = await runPythonJob<TtsResult>(
      'tts_kokoro.py',
      {voice: voiceId, speed, lang: voiceId.startsWith('b') ? 'b' : 'a', items: todo.map(({key, text, out}) => ({key, text, out}))},
      (line) => log.info(`  tts | ${line}`),
    );
    for (const r of res.items) {
      const job = todo.find((t) => t.key === r.key)!;
      manifest.items[r.key] = {file: path.relative(runDir, r.out).split(path.sep).join('/'), durationSec: r.durationSec, hash: job.hash};
    }
  }

  fs.writeFileSync(voiceManifestPath(runDir), JSON.stringify(manifest, null, 2));
  const total = Object.values(manifest.items).reduce((a, b) => a + b.durationSec, 0);
  const longTotal = plan.scenes.reduce((a, s) => a + (manifest.items[s.id]?.durationSec ?? 0), 0);
  log.info(`voice: wrote ${path.relative(process.cwd(), voiceManifestPath(runDir))} (${Object.keys(manifest.items).length} lines, ${total.toFixed(1)}s audio; long-video narration ${(longTotal / 60).toFixed(1)} min)`);
}

main().catch((e) => {
  console.error(`voice failed: ${(e as Error).message}`);
  process.exit(1);
});
