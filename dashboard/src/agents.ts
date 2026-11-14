import type {Stage} from './api';

export type Agent = {stage: Stage; name: string; step: number; role: string; packet: string; gx: number; gy: number};

/** The factory floor: a 3x3 snake of rooms, one robot per pipeline stage. */
export const AGENTS: Agent[] = [
  {stage: 'topic', name: 'SCOUT', step: 1, role: 'scans trends + news, picks the story', packet: 'topic.json', gx: 0, gy: 0},
  {stage: 'plan', name: 'WRITER', step: 2, role: 'researches + writes script & scene plan', packet: 'plan.json', gx: 1, gy: 0},
  {stage: 'assets', name: 'COLLECTOR', step: 3, role: 'finds NASA / Commons footage', packet: 'assets', gx: 2, gy: 0},
  {stage: 'voice', name: 'NARRATOR', step: 4, role: 'speaks every line (Kokoro)', packet: 'voice.wav', gx: 2, gy: 1},
  {stage: 'captions', name: 'CAPTIONER', step: 5, role: 'times every word (Whisper)', packet: 'captions', gx: 1, gy: 1},
  {stage: 'music', name: 'COMPOSER', step: 6, role: 'lays the music bed', packet: 'music.wav', gx: 0, gy: 1},
  {stage: 'render', name: 'RENDERER', step: 7, role: 'Remotion renders long + shorts', packet: 'mp4 ×4', gx: 0, gy: 2},
  {stage: 'qa', name: 'INSPECTOR', step: 8, role: 'checks picture, sound, loudness', packet: 'qa ✓', gx: 1, gy: 2},
  {stage: 'upload', name: 'PUBLISHER', step: 9, role: 'uploads to YouTube (private)', packet: 'videos', gx: 2, gy: 2},
  // The learning loop: reads YouTube analytics and sends insights back to the Scout + Writer.
  {stage: 'learn', name: 'ANALYST', step: 10, role: 'reads YouTube analytics, writes insights', packet: 'insights', gx: 3, gy: 1},
];

// ---- isometric projection ----
export const S = 12.6; // px per unit (fits 10 rooms incl. the Analyst in the view box)
export const R = 11; // room size (units)
// A wall hides the floor up to ~2·H behind it, so the gap between rooms (P - R) must be about 2·H
// or the next row's walls cover each room's floor label.
export const P = 21; // room pitch
export const H = 5.5; // wall height
const C = Math.cos(Math.PI / 6);
const SN = Math.sin(Math.PI / 6);
export const OFF = {x: 600, y: 112};
export const VIEW = {w: 1260, h: 880};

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
