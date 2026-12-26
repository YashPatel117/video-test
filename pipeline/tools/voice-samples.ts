/**
 * Hear the Supertonic speakers before choosing one: every speaker says the same line.
 *   npm run voice:samples                                  Hindi, all 10 speakers
 *   npm run voice:samples -- --lang en --speakers 0,4 --text "Your own line."
 * Writes samples/voices/<lang>-<speaker>.wav. Then put the one you like in .env: SUPERTONIC_SPEAKER=4
 */
import fs from 'node:fs';
import path from 'node:path';
import {ROOT, parseArgs} from '../lib/cli';
import {runPythonJob} from '../lib/python';
import {MODEL_DIR, SPEAKERS, STEPS, ensureModel} from '../lib/supertonic';

const TEXT = {
  hi: 'सोचिए, एक रात में पूरा शहर बदल गया। लेकिन असल में हुआ क्या था? करीब तीन सौ साल पुराना राज़… और उसका जवाब, एक छोटी सी चिट्ठी में छुपा था!',
  en: 'Imagine a whole city changing in a single night. But what really happened? The secret was almost three hundred years old… and the answer was hidden in one small letter!',
};

async function main() {
  const args = parseArgs();
  const lang = args.lang === 'en' ? 'en' : 'hi';
  const text = typeof args.text === 'string' ? args.text : TEXT[lang];
  const speakers = typeof args.speakers === 'string' ? args.speakers.split(',').map(Number) : Array.from({length: SPEAKERS}, (_, i) => i);
  if (speakers.some((s) => !Number.isInteger(s) || s < 0 || s >= SPEAKERS)) throw new Error(`--speakers takes numbers 0-${SPEAKERS - 1}, e.g. 0,4`);
  fs.mkdirSync(path.join(ROOT, 'samples', 'voices'), {recursive: true});
  await ensureModel(console.log);
  for (const speaker of speakers) {
    const out = path.join(ROOT, 'samples', 'voices', `${lang}-${speaker}.wav`);
    const res = await runPythonJob<{items: {durationSec: number}[]}>('tts_supertonic.py', {modelDir: MODEL_DIR, speaker, lang, steps: STEPS, items: [{key: String(speaker), text, out}]}, () => undefined);
    fs.rmSync(`${out}.json`, {force: true});
    console.log(`speaker ${speaker}  ${res.items[0].durationSec.toFixed(1)}s  ${path.relative(ROOT, out)}`);
  }
}

main().catch((e) => {
  console.error(`voice samples failed: ${(e as Error).message}`);
  process.exit(1);
});
