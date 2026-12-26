import type {ContentType} from '../lib/runs';

export type MediaKind = 'video' | 'image';
export type Orientation = 'landscape' | 'portrait';

export type MediaFile = {url: string; width: number; height: number; fps?: number; bytes?: number; ext: string};

/** A search hit, normalized across providers. */
export type Candidate = {
  provider: 'nasa' | 'commons' | 'pexels' | 'pixabay' | 'openverse' | 'met';
  id: string;
  kind: MediaKind;
  pageUrl: string;
  author: string;
  width: number;
  height: number;
  /** Seconds (videos). */
  duration?: number;
  /** Renditions, any order. */
  files: MediaFile[];
  /** Rank within its own search result (0 = most relevant; providers may add penalties). */
  rank: number;
  /** Seconds to skip at the start of a video (intro bumpers / title cards). */
  skipIntroSec?: number;
  /** Small video rendition used for the face/text check before downloading the full file. */
  previewUrl?: string;
  /** Title / tags / description, for the relevance guard. */
  text?: string;
  /** Faces disqualify a moment (true for NASA: talking heads); stock footage of people is fine. */
  rejectFaces?: boolean;
};

/** News and society videos comment on public figures and events; their free press photos are often small (shown framed). */
export const isEditorial = (t: ContentType) => t === 'news' || t === 'society';

export interface StockProvider {
  name: Candidate['provider'];
  available(): boolean;
  search(kind: MediaKind, query: string, orientation: Orientation): Promise<{hits: Candidate[]; cached: boolean}>;
}

/**
 * What the current run is about. Providers adapt their filters: space wants B-roll (no maps / portraits /
 * posters), history and news want exactly those (paintings, maps, portraits, documents).
 */
export const providerContext: {contentType: ContentType} = {contentType: 'space'};
