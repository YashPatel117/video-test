/**
 * Validates a plan.json against the zod schema and prints editorial warnings.
 * Usage: npm run validate -- --plan samples/plan.sample.json   (or --date YYYY-MM-DD)
 */
import {loadPlan, parseArgs, resolvePlanPath} from './lib/cli';

try {
  const file = resolvePlanPath(parseArgs());
  const {plan, warnings} = loadPlan(file);
  console.log(`OK  ${file}`);
  console.log(`    ${plan.scenes.length} scenes, ${plan.shorts.length} shorts, palette=${plan.style.palette}`);
  for (const w of warnings) console.log(`    warn: ${w}`);
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
