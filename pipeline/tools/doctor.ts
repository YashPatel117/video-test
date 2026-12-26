/**
 * npm run doctor            checks everything a run needs on this PC and prints the fix for each problem
 * npm run doctor -- --fix   also downloads any missing voice / caption models (with retries)
 * npm run doctor -- --quick only the fast checks (what `daily` runs before every run)
 * npm run doctor -- --no-claude   skip the Claude login test
 * Exit code 1 if anything is an ERROR.
 */
import {spawnSync} from 'node:child_process';
import {parseArgs} from '../lib/cli';
import {deepChecks, printChecks, quickChecks} from '../lib/doctor';
import {hfCached, pythonExe} from '../lib/python';
import {ensureModel} from '../lib/supertonic';

const MODELS = ['Systran/faster-whisper-base.en', `Systran/faster-whisper-${process.env.WHISPER_MODEL_HI || 'small'}`];

async function downloadModels() {
  await ensureModel(console.log).catch((e) => console.log((e as Error).message));
  for (const repo of MODELS) {
    if (hfCached(repo)) continue;
    for (let attempt = 1; attempt <= 6; attempt++) {
      console.log(`downloading ${repo} (attempt ${attempt}/6)…`);
      const r = spawnSync(pythonExe(), ['-X', 'utf8', '-c', `from huggingface_hub import snapshot_download; snapshot_download('${repo}')`], {stdio: 'inherit'});
      if (r.status === 0) break;
      if (attempt === 6) console.log(`could not download ${repo} — check the connection`);
    }
  }
}

async function main() {
  const args = parseArgs();
  if (args.fix) await downloadModels();
  const checks = quickChecks();
  if (!args.quick) checks.push(...(await deepChecks({claude: !args['no-claude']})));
  const {errors, warnings} = printChecks(checks);
  console.log(errors ? `\n${errors} problem(s) must be fixed before a run will work.` : warnings ? `\nReady. ${warnings} warning(s) — runs will work.` : '\nAll good — ready to make videos.');
  process.exit(errors ? 1 : 0);
}

main().catch((e) => {
  console.error(`doctor failed: ${(e as Error).message}`);
  process.exit(1);
});
