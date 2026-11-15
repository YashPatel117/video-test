/**
 * Stage 4 — captions. faster-whisper word timestamps for every narration WAV,
 * aligned to the script → <runDir>/captions.json (+ captions.qa.json).
 *
 * Usage: npm run stage:captions -- --date 2026-11-13   (or --plan ...) [--model small.en]
 */
import fs from 'node:fs';
import path from 'node:path';
import type {CaptionsFile} from './schema';
import {runPythonJob} from './lib/python';
import {captionsPath, narrationItems, readJson, stageContext, voiceManifestPath, type VoiceManifest} from './lib/run';

type TranscribeResult = {items: {key: string; match: number; heard: string; words: CaptionsFile[string]}[]};

/** Below this share of script words heard, warn (Hindi spelling / digits differ more, so it gets a lower bar). */
export const MIN_MATCH: Record<string, number> = {en: 0.85, hi: 0.45};

async function main() {
  const {args, runDir, log, plan} = stageContext('captions');
  const voice = readJson<VoiceManifest>(voiceManifestPath(runDir));
  if (!voice) throw new Error('No audio/voice.json — run the voice stage first.');
  // English: the fast English-only model; Hindi: multilingual "small" (base is too weak for Hindi).
  const language = plan.language;
  const model = typeof args.model === 'string' ? args.model : language === 'hi' ? process.env.WHISPER_MODEL_HI || 'small' : process.env.WHISPER_MODEL || 'base.en';

  const items = narrationItems(plan)
    .filter(({key}) => voice.items[key])
    .map(({key, text}) => ({key, text, wav: path.join(runDir, voice.items[key].file)}));
  log.info(`captions: transcribing ${items.length} clips with faster-whisper ${model} (${language})`);

  const res = await runPythonJob<TranscribeResult>('transcribe.py', {model, language, items}, (line) => log.info(`  whisper | ${line}`));

  const captions: CaptionsFile = {};
  const qa: Record<string, {match: number; heard: string}> = {};
  for (const r of res.items) {
    captions[r.key] = r.words;
    qa[r.key] = {match: r.match, heard: r.heard};
    if (r.match < (MIN_MATCH[language] ?? 0.85)) {
      log.warn(`captions: "${r.key}" only ${(r.match * 100).toFixed(0)}% of script words heard — check pronunciation. Heard: "${r.heard}"`);
    }
  }
  fs.writeFileSync(captionsPath(runDir), JSON.stringify(captions, null, 2));
  fs.writeFileSync(path.join(runDir, 'captions.qa.json'), JSON.stringify(qa, null, 2));
  const avg = res.items.reduce((a, r) => a + r.match, 0) / Math.max(1, res.items.length);
  log.info(`captions: wrote ${path.relative(process.cwd(), captionsPath(runDir))} (avg match ${(avg * 100).toFixed(1)}%)`);
}

main().catch((e) => {
  console.error(`captions failed: ${(e as Error).message}`);
  process.exit(1);
});
