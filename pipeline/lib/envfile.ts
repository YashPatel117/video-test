/**
 * Writes KEY=value into <repo>/.env (adds or replaces the line) so OAuth helpers
 * can store tokens without ever printing them.
 */
import fs from 'node:fs';
import path from 'node:path';
import {writeFileAtomic} from './fsx';

export function setEnvValue(key: string, value: string) {
  const file = path.join(process.cwd(), '.env');
  const lines = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split(/\r?\n/) : [];
  const line = `${key}=${value}`;
  const i = lines.findIndex((l) => l.trim().startsWith(`${key}=`));
  if (i >= 0) lines[i] = line;
  else {
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    lines.push(line, '');
  }
  writeFileAtomic(file, lines.join('\n'));
  process.env[key] = value;
}
