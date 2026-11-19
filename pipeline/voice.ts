/**
 * Stage — voice. Kokoro TTS (or, for Hindi runs with voiceEngine "parler", AI4Bharat Indic Parler-TTS in its own venv)
 * → <runDir>/audio/<key>.wav + audio/voice.json.
 * Unchanged lines (same text, voice and speed) are reused unless --force.
 *
 * Per-scene `pace` (slow / normal / fast) scales the speed; sentence pauses are added in py/tts_kokoro.py.
 * Hindi plans (language "hi") use Kokoro's Hindi pipeline (lang "h", voices hf_* / hm_*).
 *
 * Usage: npm run stage:voice -- --run <channel>/<id>   (or --plan path/to/plan.json) [--force]
 */
import fs from 'node:fs';
import path from 'node:path';
import {writeJsonAtomic} from './lib/fsx';
import {parlerPython, runPythonJob} from './lib/python';
import {readRunMeta} from './lib/runs';
import {PACE_SPEED} from './schema';
import {fileSafe, narrationItems, readJson, stageContext, voiceHash, voiceManifestPath, type VoiceManifest} from './lib/run';

type TtsResult = {sampleRate: number; items: {key: string; out: string; durationSec: number; peak: number}[]};

async function main() {
  const {args, runDir, log, plan} = stageContext('voice');
  const {voiceId, speed} = plan.voice;
  const audioDir = path.join(runDir, 'audio');
  fs.mkdirSync(audioDir, {recursive: true});

  const prev = args.force ? undefined : readJson<VoiceManifest>(voiceManifestPath(runDir));
  // Engine: run.json voiceEngine, else HINDI_TTS in .env for Hindi runs; Parler is used for Hindi only.
  const engine: 'kokoro' | 'parler' =
    plan.language === 'hi' && (readRunMeta(runDir).voiceEngine ?? process.env.HINDI_TTS ?? 'kokoro') === 'parler' ? 'parler' : 'kokoro';
  const manifest: VoiceManifest = {engine, voiceId, speed, items: {}};
  const todo: {key: string; text: string; out: string; hash: string; speed: number}[] = [];

  // Kokoro's Hindi voices read slowly and flatly: speak Hindi ~12 % faster, slow scenes only slightly slower,
  // and shorter pauses. TUNING is stored in voice.json; a change re-synthesizes the lines.
  const hi = plan.language === 'hi';
  const langSpeed = hi ? 1.12 : 1;
  const TUNING = engine === 'parler' ? 'parler-v1' : hi ? 'hi-v2' : 'v1';
  const reuse = prev && (prev.tuning ?? 'v1') === TUNING ? prev : undefined;
  manifest.tuning = TUNING;
  for (const {key, text, pace} of narrationItems(plan)) {
    const hash = voiceHash(text, voiceId, speed, pace);
    const file = `audio/${fileSafe(key)}.wav`;
    const cached = reuse?.items[key];
    // Parler writes <wav>.json per finished line, so lines done before a crash are kept (hash includes the tuning).
    const side = engine === 'parler' && !args.force ? readJson<{hash?: string; durationSec: number}>(path.join(runDir, `${file}.json`)) : undefined;
    if (cached && cached.hash === hash && fs.existsSync(path.join(runDir, cached.file))) {
      manifest.items[key] = cached;
    } else if (side && side.hash === `${hash}|${TUNING}` && fs.existsSync(path.join(runDir, file))) {
      manifest.items[key] = {file, durationSec: side.durationSec, hash};
    } else {
      const paceMult = hi && pace === 'slow' ? 0.97 : PACE_SPEED[pace];
      todo.push({key, text, out: path.join(runDir, file), hash, speed: Math.round(speed * langSpeed * paceMult * 100) / 100});
    }
  }
  const speaker = voiceId.startsWith('hf') ? 'Divya' : 'Rohit';
  log.info(`voice: ${todo.length} to synthesize, ${Object.keys(manifest.items).length} reused (${engine === 'parler' ? `Indic Parler-TTS, speaker ${speaker}` : `Kokoro ${voiceId}, speed ${speed}`})`);

  if (todo.length && engine === 'parler') {
    const paceOf = new Map(narrationItems(plan).map((n) => [n.key, n.pace]));
    const res = await runPythonJob<TtsResult>(
      'tts_parler.py',
      {speaker, pauseScale: 0.75, items: todo.map(({key, text, out, hash}) => ({key, text, out, hash: `${hash}|${TUNING}`, style: paceOf.get(key) ?? 'normal'}))},
      (line) => log.info(`  tts | ${line}`),
      parlerPython(),
    );
    for (const r of res.items) {
      const job = todo.find((t) => t.key === r.key)!;
      manifest.items[r.key] = {file: path.relative(runDir, r.out).split(path.sep).join('/'), durationSec: r.durationSec, hash: job.hash};
    }
  } else if (todo.length) {
    const res = await runPythonJob<TtsResult>(
      'tts_kokoro.py',
      // Kokoro lang codes: a = American English, b = British English, h = Hindi.
      {voice: voiceId, speed, pauseScale: hi ? 0.7 : 1, lang: plan.language === 'hi' ? 'h' : voiceId.startsWith('b') ? 'b' : 'a', items: todo.map(({key, text, out, speed: sp}) => ({key, text, out, speed: sp}))},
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
