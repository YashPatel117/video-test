/**
 * Topic sources + selection rules per content type (space / history / news), see lib/runs.ts.
 * All sources need no API key; YouTube mostPopular is added when YT_API_KEY is set (space, news).
 */
import type {ContentType} from './lib/runs';

export type FeedSource = {
  id: string;
  url: string;
  /** Niche feeds are on-topic by definition; general feeds must match a keyword (if the profile has keywords). */
  niche: boolean;
  weight: number;
  /** rss (default) or Wikipedia "On this day" JSON. */
  kind?: 'rss' | 'onthisday';
  /** The part of life this feed is about (one of `areas`): skipped while that area rests. */
  area?: string;
  /** Max age of items to keep (days). Default 7. */
  maxAgeDays?: number;
};

export type NicheConfig = {
  label: string;
  feeds: FeedSource[];
  /** Lowercase words/phrases that mark an item as on-niche ("word*" = prefix match). Empty = accept everything. */
  keywords: string[];
  /** YouTube videoCategoryId for chart=mostPopular (28 = Science & Technology, 25 = News & Politics). */
  youtubeCategory?: string;
  /** Extra rules for Claude's pick (what makes a good video of this type). */
  pickRules: string;
  /** Every video belongs to one area; an area rests after it was used (lib/variety.ts), so topics keep changing. */
  areas: string[];
  /** Keep at most this many stories per feed, so no single source fills the list. */
  perFeed?: number;
  /** Used when every feed fails or nothing new is found. */
  evergreen: string[];
};

/** Google News search (India, last week) for one area of life. */
const news = (area: string, query: string): FeedSource => ({
  id: `news:${area}`,
  url: `https://news.google.com/rss/search?q=${encodeURIComponent(`${query} when:7d`)}&hl=en-IN&gl=IN&ceid=IN:en`,
  niche: true,
  weight: 1.2,
  maxAgeDays: 8,
  area,
});

const reddit = (sub: string, weight = 1): FeedSource => ({
  id: `reddit:r/${sub}`,
  url: `https://www.reddit.com/r/${sub}/top/.rss?t=day&limit=40`,
  niche: true,
  weight,
});

export const NICHES: Record<ContentType, NicheConfig> = {
  space: {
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
    pickRules: `- strong curiosity for a general audience (not only enthusiasts); a clear question the video can answer
- enough solid, verifiable facts for ~1,200 words; avoid thin, speculative, personal, political or celebrity stories
- visualizable with space agency footage / 3D (rockets, planets, telescopes, sky), not depending on one copyrighted photo`,
    areas: ['planets and moons', 'stars and black holes', 'galaxies and the universe', 'missions and rockets', 'telescopes and discoveries', 'the Sun and Earth', 'life beyond Earth'],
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
  history: {
    label: 'history (world and Indian history: empires, wars, inventions, mysteries, remarkable people and turning points)',
    feeds: [
      // Anniversaries are the "trend" of history content.
      {id: 'wikipedia:on-this-day', url: 'https://en.wikipedia.org/api/rest_v1/feed/onthisday/events/{MM}/{DD}', niche: true, weight: 1.3, kind: 'onthisday'},
      reddit('history+AskHistorians+todayilearned', 0.9),
      {id: 'google-trends:IN', url: 'https://trends.google.com/trending/rss?geo=IN', niche: false, weight: 1.2},
      {id: 'google-trends:US', url: 'https://trends.google.com/trending/rss?geo=US', niche: false, weight: 1.1},
    ],
    keywords: [
      'history', 'historic', 'ancient', 'empire', 'emperor', 'king', 'queen', 'dynasty', 'mughal', 'maurya', 'gupta', 'chola',
      'maratha', 'rajput', 'sultan', 'ottoman', 'roman', 'rome', 'greek', 'egypt', 'pharaoh', 'pyramid', 'war', 'battle',
      'revolution', 'independence', 'freedom struggle', 'partition', 'colonial', 'british raj', 'medieval', 'century',
      'archaeolog*', 'excavat*', 'discovered', 'anniversary', 'born', 'assassinat*', 'treaty', 'civilization', 'harappa',
      'indus valley', 'temple', 'fort', 'palace', 'world war', 'cold war', 'invention', 'explorer',
    ],
    pickRules: `- advertiser-friendly: avoid genocides, massacres, atrocities and other tragedies as the main subject (YouTube limits ads
  on them) unless no good alternative exists; prefer empires, inventions, explorers, rulers, battles told strategically, mysteries
- a STORY with people, stakes and a turning point (not a dry list of dates); works as a 6-10 minute narrative
- well documented (Wikipedia + reliable histories); avoid contested nationalist/religious claims, conspiracy theories and gore
- great if tied to today's anniversary or a current trend; mix world and Indian history over time
- visualizable with public-domain paintings, photos, maps and documents (Wikimedia Commons, museums)`,
    areas: ['ancient India', 'medieval India', 'modern India', 'world empires', 'wars and strategy', 'inventions and science', 'explorers and trade', 'everyday life in the past', 'mysteries'],
    evergreen: [
      'How the East India Company, a trading firm, ended up ruling India',
      'The fall of Constantinople in 1453: the day the medieval world ended',
      'Why the Indus Valley Civilization vanished',
      'Ashoka: the conqueror who gave up war',
      'The Library of Alexandria: what was really lost',
      'How the Dandi March shook the British Empire',
      'The Cuban Missile Crisis: 13 days at the edge of nuclear war',
      'The rise and fall of the Mughal Empire',
      'Who built the pyramids, and how',
      'The Partition of India in 1947: how it happened so fast',
    ],
  },
  news: {
    label: 'news and current affairs (world + India): what happened, why it matters, what comes next',
    feeds: [
      {id: 'google-news:IN', url: 'https://news.google.com/rss?hl=en-IN&gl=IN&ceid=IN:en', niche: true, weight: 1.3, maxAgeDays: 2},
      {id: 'google-news:IN-hi', url: 'https://news.google.com/rss?hl=hi&gl=IN&ceid=IN:hi', niche: true, weight: 1.2, maxAgeDays: 2},
      {id: 'google-news:world', url: 'https://news.google.com/rss?hl=en-US&gl=US&ceid=US:en', niche: true, weight: 1.2, maxAgeDays: 2},
      // Trends are bare search terms (often sports / games); weight them below real headlines.
      {id: 'google-trends:IN', url: 'https://trends.google.com/trending/rss?geo=IN', niche: true, weight: 0.8, maxAgeDays: 2},
      {id: 'google-trends:US', url: 'https://trends.google.com/trending/rss?geo=US', niche: true, weight: 0.7, maxAgeDays: 2},
      reddit('worldnews+india+news', 0.9),
    ],
    keywords: [], // everything is on-niche; the pick rules decide
    youtubeCategory: '25',
    pickRules: `- the story most people are searching for / talking about right now (prefer stories carried by several sources)
- explainable and factual: what happened, the background, why it matters (especially for Indian viewers), what happens next
- AVOID: unverified breaking claims, graphic violence or tragedies told for shock, celebrity gossip, partisan takes,
  ongoing court cases where facts are unclear, anything needing footage we cannot legally use
- visualizable with maps, public-domain / government photos, charts and text (no news-agency photos)`,
    areas: ['money and economy', 'government and law', 'technology', 'world affairs', 'climate and environment', 'science and health', 'jobs and education', 'sport and culture'],
    evergreen: [
      'Explained: how India’s Union Budget affects your money',
      'Explained: how elections work in the world’s largest democracy',
      'Explained: why oil prices move and what it means for petrol prices',
      'Explained: what the RBI repo rate is and why it matters',
      'Explained: how the G20 works and who decides the agenda',
    ],
  },
  society: {
    label: 'society and ideas (what popular culture, media and everyday habits reveal about us, through philosophy, psychology and history)',
    feeds: [
      news('screens and fame', '"reality show" OR influencer OR OTT OR "screen time"'),
      news('work and ambition', '"work life balance" OR burnout OR "long working hours" OR "quiet quitting" OR "hustle culture"'),
      news('money and shopping', '"online shopping" OR "quick commerce" OR EMI OR "impulse buying" OR "luxury spending" India'),
      news('school and exams', '"coaching centre" OR "exam pressure" OR "entrance exam" OR "board exams" students India'),
      news('love and family', '"wedding season" OR "big fat wedding" OR "dating apps" OR "joint family" OR parenting India'),
      news('food and body', '"street food" OR "junk food" OR "weight loss" OR fitness OR sleep Indians survey'),
      news('city life', '"traffic jam" OR "civic sense" OR commute OR loneliness OR "housing society" India'),
      news('technology and AI', '"AI chatbot" OR "AI companion" OR smartphone OR UPI people habit India'),
      news('sport and fans', 'cricket fans OR stadium crowd OR superstition OR "fan culture" India'),
      news('festivals and beliefs', 'festival tradition OR astrology OR ritual OR "new year resolution" India'),
      {id: 'google-trends:IN', url: 'https://trends.google.com/trending/rss?geo=IN', niche: true, weight: 0.9, maxAgeDays: 2},
      reddit('india+philosophy+psychology+sociology', 0.9),
    ],
    areas: ['screens and fame', 'work and ambition', 'money and shopping', 'school and exams', 'love and family', 'food and body', 'city life', 'technology and AI', 'sport and fans', 'festivals and beliefs'],
    perFeed: 4,
    keywords: [],
    youtubeCategory: '24',
    pickRules: `- something millions of people are watching, doing or arguing about now, that opens onto one strong idea (philosophy, psychology, history)
- the target is a system or habit, never a person, community, party or religion; no gossip, no private lives, no court cases
- enough sourced facts (audience, money, design, research) for ~1,200 words, and an honest counter-argument exists
- visualizable with freely licensed photos, historical art, charts and text`,
    evergreen: [
      'Why we take reality shows so seriously',
      'What endless scrolling is doing to boredom',
      'Why outrage spreads faster than good news',
      'Why we feel we know celebrities we never met',
      'How advertising taught us to feel incomplete',
      'Why being busy became a status symbol',
      'Why we spend more when we do not see the cash',
      'What exam ranks do to the way we see children',
      'Why weddings became performances',
      'Why we queue in some places and push in others',
      'Why cricket fans believe their seat changes the match',
    ],
  },
};

export function nicheConfig(type: ContentType): NicheConfig {
  const cfg = NICHES[type];
  if (!cfg) throw new Error(`Unknown content type "${type}" (known: ${Object.keys(NICHES).join(', ')})`);
  return cfg;
}

/** Number of niche keywords found in `text` (word-boundary match). */
export function keywordHits(cfg: NicheConfig, text: string): string[] {
  if (!cfg.keywords.length) return ['*'];
  const t = ` ${text.toLowerCase().replace(/[^a-z0-9\- ]+/g, ' ')} `;
  return cfg.keywords.filter((k) => (k.endsWith('*') ? t.includes(` ${k.slice(0, -1)}`) : t.includes(` ${k} `) || t.includes(` ${k}s `)));
}
