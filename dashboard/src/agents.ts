import type {Stage} from './api';

export type Agent = {stage: Stage; name: string; step: number; role: string; packet: string; gx: number; gy: number};

/** The factory floor: a 3x3 snake of rooms, one robot per pipeline stage. */
export const AGENTS: Agent[] = [
  {stage: 'topic', name: 'SCOUT', step: 1, role: 'scans trends / news / anniversaries, picks the story', packet: 'topic', gx: 0, gy: 0},
  {stage: 'research', name: 'RESEARCHER', step: 2, role: 'picks the story, reads sources, builds the fact sheet + image list', packet: 'facts', gx: 1, gy: 0},
  {stage: 'plan', name: 'WRITER', step: 3, role: 'writes the narration + scene plan from the facts', packet: 'plan.json', gx: 2, gy: 0},
  {stage: 'assets', name: 'COLLECTOR', step: 4, role: 'finds images & footage (archives, AI fallback)', packet: 'assets', gx: 3, gy: 0},
  {stage: 'voice', name: 'NARRATOR', step: 5, role: 'speaks every line (Supertonic 3)', packet: 'voice.wav', gx: 3, gy: 1},
  {stage: 'captions', name: 'CAPTIONER', step: 6, role: 'times every word (Whisper)', packet: 'captions', gx: 2, gy: 1},
  {stage: 'music', name: 'COMPOSER', step: 7, role: 'lays the music bed', packet: 'music.wav', gx: 1, gy: 1},
  {stage: 'render', name: 'RENDERER', step: 8, role: 'Remotion renders long + shorts', packet: 'mp4 ×4', gx: 0, gy: 1},
  {stage: 'qa', name: 'INSPECTOR', step: 9, role: 'checks picture, sound, loudness', packet: 'qa ✓', gx: 0, gy: 2},
  {stage: 'upload', name: 'PUBLISHER', step: 10, role: 'uploads to YouTube (private)', packet: 'videos', gx: 1, gy: 2},
  // The learning loop: reads YouTube analytics and sends insights back to the Scout + Writer.
  {stage: 'learn', name: 'ANALYST', step: 11, role: 'reads YouTube analytics, writes insights', packet: 'insights', gx: 2, gy: 2},
];

// ---- isometric projection ----
export const S = 12.6; // px per unit
export const R = 11; // room size (units)
// A wall hides the floor up to ~2·H behind it, so the gap between rooms (P - R) must be about 2·H
// or the next row's walls cover each room's floor label.
export const P = 21; // room pitch
export const H = 5.5; // wall height
const C = Math.cos(Math.PI / 6);
const SN = Math.sin(Math.PI / 6);

// View box fitted to the rooms (so the layout can grow without hand-tuning offsets).
const raw = (x: number, y: number, z = 0) => ({x: (x - y) * C * S, y: (x + y) * SN * S - z * S});
const corners = AGENTS.flatMap((a) => {
  const ox = a.gx * P;
  const oy = a.gy * P;
  return [raw(ox, oy, H), raw(ox + R, oy, H), raw(ox, oy + R, H), raw(ox + R, oy + R), raw(ox, oy + R), raw(ox + R, oy)];
});
const minX = Math.min(...corners.map((c) => c.x));
const maxX = Math.max(...corners.map((c) => c.x));
const minY = Math.min(...corners.map((c) => c.y));
const maxY = Math.max(...corners.map((c) => c.y));
const PAD = 40;
export const OFF = {x: PAD - minX, y: PAD + 30 - minY};
export const VIEW = {w: Math.ceil(maxX - minX + PAD * 2), h: Math.ceil(maxY - minY + PAD * 2 + 30 + 50)};

export const iso = (x: number, y: number, z = 0) => ({x: (x - y) * C * S + OFF.x, y: (x + y) * SN * S - z * S + OFF.y});
export const pts = (...p: {x: number; y: number}[]) => p.map((q) => `${q.x.toFixed(1)},${q.y.toFixed(1)}`).join(' ');

export function roomGeom(a: Agent) {
  const ox = a.gx * P;
  const oy = a.gy * P;
  const f = [iso(ox, oy), iso(ox + R, oy), iso(ox + R, oy + R), iso(ox, oy + R)];
  const wallX = [iso(ox, oy), iso(ox + R, oy), iso(ox + R, oy, H), iso(ox, oy, H)]; // back-right wall (along x)
  const wallY = [iso(ox, oy), iso(ox, oy + R), iso(ox, oy + R, H), iso(ox, oy, H)]; // back-left wall (along y)
  // Local→screen matrices: (u, v) pixels with u along the wall, v downward from the top edge.
  const mX = `matrix(${C},${SN},0,1,${((ox - oy) * C * S + OFF.x).toFixed(1)},${((ox + oy) * SN * S - H * S + OFF.y).toFixed(1)})`;
  const mY = `matrix(${C},${-SN},0,1,${((ox - oy - R) * C * S + OFF.x).toFixed(1)},${((ox + oy + R) * SN * S - H * S + OFF.y).toFixed(1)})`;
  const mFloor = `matrix(${C},${SN},${-C},${SN},${((ox - oy) * C * S + OFF.x).toFixed(1)},${((ox + oy) * SN * S + OFF.y).toFixed(1)})`;
  const center = iso(ox + R * 0.56, oy + R * 0.56);
  return {ox, oy, f, wallX, wallY, mX, mY, mFloor, center, wPx: R * S, hPx: H * S};
}
