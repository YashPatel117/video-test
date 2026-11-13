/**
 * Per-niche topic sources + keyword filter (CHANNEL_NICHE in .env).
 * All feeds need no API key; YouTube mostPopular is added when YT_API_KEY is set.
 */
export type FeedSource = {
  id: string;
  url: string;
  /** Niche feeds are on-topic by definition; general feeds must match a keyword. */
  niche: boolean;
  weight: number;
};

export type NicheConfig = {
  label: string;
  feeds: FeedSource[];
  /** Lowercase words/phrases that mark an item as on-niche ("word*" = prefix match). */
  keywords: string[];
  /** YouTube videoCategoryId for chart=mostPopular (28 = Science & Technology). */
  youtubeCategory?: string;
  /** Used when every feed fails or nothing new is found. */
  evergreen: string[];
};

const reddit = (sub: string, weight = 1): FeedSource => ({
  id: `reddit:r/${sub}`,
  url: `https://www.reddit.com/r/${sub}/top/.rss?t=day&limit=40`,
  niche: true,
  weight,
});

export const NICHES: Record<string, NicheConfig> = {
  'space-science': {
    label: 'space and astronomy science (planets, stars, missions, telescopes, cosmology)',
    feeds: [
      {id: 'nasa', url: 'https://www.nasa.gov/feed/', niche: true, weight: 1.1},
      {id: 'sciencedaily:space', url: 'https://www.sciencedaily.com/rss/space_time.xml', niche: true, weight: 1.2},
      // One multi-subreddit request: separate requests get HTTP 429.
      reddit('space+astronomy+nasa+spacex'),
      {id: 'google-trends:US', url: 'https://trends.google.com/trending/rss?geo=US', niche: false, weight: 1.4},
      {id: 'google-trends:IN', url: 'https://trends.google.com/trending/rss?geo=IN', niche: false, weight: 1.4},
    ],
    keywords: [
      'space', 'nasa', 'isro', 'esa', 'spacex', 'rocket', 'launch', 'orbit', 'satellite', 'astronaut', 'iss',
      'moon', 'lunar', 'artemis', 'mars', 'venus', 'mercury', 'jupiter', 'saturn', 'uranus', 'neptune', 'pluto',
      'planet', 'exoplanet', 'asteroid', 'comet', 'meteor', 'eclipse', 'aurora', 'solar', 'sun', 'star', 'galaxy',
      'nebula', 'black hole', 'supernova', 'telescope', 'webb', 'jwst', 'hubble', 'chandra', 'cosmic', 'universe',
      'cosmology', 'dark matter', 'gravity', 'light-year', 'astronom*', 'spacecraft', 'rover',
      'chandrayaan', 'gaganyaan', 'starship', 'blue origin', 'milky way',
    ],
    youtubeCategory: '28',
    evergreen: [
      'What would happen if you fell into a black hole',
      'Why Venus is the hottest planet even though Mercury is closer to the Sun',
      'How the James Webb Space Telescope sees the first galaxies',
      'Why the Moon is slowly drifting away from Earth',
      'The Voyager probes: humanity’s farthest journey',
      'How neutron stars squeeze a sun into a city',
      'Why Jupiter’s Great Red Spot is shrinking',
      'How we find planets around other stars',
      'What the Sun will do when it dies',
      'Why Mars lost its water',
    ],
  },
};

export function nicheConfig(niche: string): NicheConfig {
  const cfg = NICHES[niche];
  if (!cfg) throw new Error(`Unknown CHANNEL_NICHE "${niche}". Add it to pipeline/niches.ts (known: ${Object.keys(NICHES).join(', ')})`);
  return cfg;
}

/** Number of niche keywords found in `text` (word-boundary match). */
export function keywordHits(cfg: NicheConfig, text: string): string[] {
  const t = ` ${text.toLowerCase().replace(/[^a-z0-9\- ]+/g, ' ')} `;
  return cfg.keywords.filter((k) => (k.endsWith('*') ? t.includes(` ${k.slice(0, -1)}`) : t.includes(` ${k} `) || t.includes(` ${k}s `)));
}
