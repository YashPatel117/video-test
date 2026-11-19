import fs from 'node:fs';
import path from 'node:path';

/** Loads <repo>/.env into process.env once (existing env vars win). */
let loaded = false;
export function loadEnv() {
  if (loaded) return;
  loaded = true;
  const file = path.join(process.cwd(), '.env');
  if (!fs.existsSync(file)) return;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
    if (process.env[key] === undefined) {
      process.env[key] = val;
      fromFile.set(key, val);
    }
  }
}

/**
 * Re-reads .env and overwrites values that came from it — for long-running processes (the dashboard) after a
 * helper wrote a new value (e.g. a fresh YouTube refresh token). Variables set outside .env are left alone.
 */
const fromFile = new Map<string, string>();
export function reloadEnv() {
  const file = path.join(process.cwd(), '.env');
  if (!fs.existsSync(file)) return;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
    if (process.env[key] === undefined || fromFile.get(key) === process.env[key]) {
      process.env[key] = val;
      fromFile.set(key, val);
    }
  }
}

export function env(name: string): string | undefined {
  loadEnv();
  const v = process.env[name];
  return v && v.trim() ? v.trim() : undefined;
}
