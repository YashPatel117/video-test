/**
 * Keeps the channel versatile. Every video belongs to one area of its content type (niches.ts `areas`); an area that was
 * used rests until several other areas had their turn. Runs still being made count too.
 */
import {recentRuns} from './history';

/** How many of the latest videos must all be from other areas: about half of the areas, 2 to 5. */
export const restLength = (areas: string[]) => Math.max(2, Math.min(5, Math.floor(areas.length / 2)));

/** The areas a new video may come from, given the areas of the latest videos (newest first). */
export function openAreas(areas: string[], latest: (string | undefined)[]): string[] {
  const resting = new Set(latest.slice(0, restLength(areas)));
  return areas.filter((a) => !resting.has(a));
}

export const openAreasFor = (areas: string[], runId: string, filter: {channel: string; contentType: string}) =>
  openAreas(areas, recentRuns(restLength(areas), runId, filter).map((r) => r.area));
