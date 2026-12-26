/**
 * Corrections to a plan as a small patch, so fixing two scenes does not cost a second complete plan:
 *   {"scenes": [<complete scene>, …], "insertAfter": {"s4": [<scene>, …]}, "removeScenes": ["s9"],
 *    "shorts": [<complete short>, …], "removeShorts": ["short4"], "long": {…}, "style": {…}, …other top-level fields}
 */
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : []);

function mergeById(base: Obj[], changes: Obj[]): Obj[] {
  const out = base.map((b) => changes.find((c) => c.id === b.id) ?? b);
  return [...out, ...changes.filter((c) => !base.some((b) => b.id === c.id))];
}

export function applyPlanPatch(plan: unknown, patch: unknown): unknown {
  if (!isObj(patch)) throw new Error('correction is not a JSON object');
  if (!isObj(plan)) return patch;
  const {scenes, insertAfter, removeScenes, shorts, removeShorts, ...rest} = patch;
  const out: Obj = {...plan};
  for (const [k, v] of Object.entries(rest)) out[k] = isObj(v) && isObj(out[k]) ? {...(out[k] as Obj), ...v} : v;

  let sc = mergeById(list(plan.scenes), list(scenes));
  if (isObj(insertAfter)) sc = sc.flatMap((s) => [s, ...list(insertAfter[String(s.id)])]);
  if (Array.isArray(removeScenes)) sc = sc.filter((s) => !removeScenes.includes(s.id));
  out.scenes = sc;

  let sh = mergeById(list(plan.shorts), list(shorts));
  if (Array.isArray(removeShorts)) sh = sh.filter((s) => !removeShorts.includes(s.id));
  out.shorts = sh;
  return out;
}
