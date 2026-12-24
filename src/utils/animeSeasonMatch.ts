const ROMAN_SEASON_MAP: Record<string, number> = {
  i: 1,
  ii: 2,
  iii: 3,
  iv: 4,
  v: 5,
  vi: 6,
  vii: 7,
  viii: 8,
  ix: 9,
  x: 10,
};

export function cleanAnimeSearchTitle(raw: string): string {
  return (raw || '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\((?:19|20)\d{2}\)/g, ' ')
    .replace(/\((?:sub|dub|subbed|dubbed|english|hindi|uncensored|tv)\)/gi, ' ')
    .replace(/\bseasons?\s*\d+\s*(?:[-–—to]+|&)\s*\d+\b/gi, ' ')
    .replace(/\bs\d+\s*[-–—to]+\s*s?\d+\b/gi, ' ')
    .replace(
      /\b(?:Hindi|English|Tamil|Telugu|Dubbed|Subbed|Sub|Dub|Season\s*\d+|S\d+|Complete|4K|1080p|720p)\b/gi,
      ' '
    )
    .replace(/(?:^|\s)[-–—:|]+(?:\s|$)/g, ' ')
    .replace(/[:\-–|]+$/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractExplicitSeasonNumber(text: string): number | null {
  const s = (text || '').trim();
  if (!s) return null;

  const patterns = [
    /\bseason\s*0?(\d{1,2})\b/i,
    /\bs0?(\d{1,2})\b(?![a-z0-9-]*\d)/i,
    /\b(\d{1,2})(?:st|nd|rd|th)\s+season\b/i,
    /\bpart\s*0?(\d{1,2})\b/i,
  ];
  for (const re of patterns) {
    const m = s.match(re);
    if (m?.[1]) {
      const n = Number(m[1]);
      if (n >= 1 && n <= 20) return n;
    }
  }

  // Roman numeral season marker like "Classroom of the Elite IV" or "Overlord III"
  const romanEnd = s.match(/(?:^|\s)(II|III|IV|VI|VII|VIII|IX|X|V)(?=$|\s*[:\-–(|[])/);
  if (romanEnd?.[1]) {
    const val = ROMAN_SEASON_MAP[romanEnd[1].toLowerCase()];
    if (val) return val;
  }

  // Trailing standalone digit season marker like "Anime Title 2" or "Anime Title 4"
  const numEnd = s.match(/\s([2-9]|1[0-5])(?=$|\s*[:\-–(|[])/);
  if (numEnd?.[1]) {
    const n = Number(numEnd[1]);
    if (n >= 2 && n <= 15) return n;
  }

  return null;
}

export function buildSeasonSearchQueries(cleanedTitle: string, se: number): string[] {
  const clean = cleanedTitle.trim();
  if (!clean) return [];
  if (se <= 1) return [clean];
  return [clean, `${clean} Season ${se}`];
}

export function scoreAnimeHitForSeason(
  hitTitle: string,
  cleanedBaseTitle: string,
  targetSeason: number
): { score: number; matchesSeparateSeasonPage: boolean } {
  const title = (hitTitle || '').trim();
  const baseLower = cleanedBaseTitle.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const hitLower = title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (!hitLower) return { score: -1000, matchesSeparateSeasonPage: false };

  let score = 0;
  const baseTokens = baseLower.split(/\s+/).filter((t) => t.length >= 2);
  if (baseTokens.length > 0) {
    const matched = baseTokens.filter((t) => hitLower.includes(t)).length;
    score += Math.round((matched / baseTokens.length) * 60);
    if (matched === 0) return { score: -1000, matchesSeparateSeasonPage: false };
  }

  if (/\b(?:movie|film|ova|ona|special|recap)\b/i.test(title) && !/\b(?:movie|ova|special)\b/i.test(cleanedBaseTitle)) {
    score -= 90;
  }

  const hitSe = extractExplicitSeasonNumber(title);
  if (targetSeason <= 1) {
    if (hitSe === 1) return { score: score + 120, matchesSeparateSeasonPage: true };
    if (hitSe === null) return { score: score + 95, matchesSeparateSeasonPage: false };
    return { score: score - 220, matchesSeparateSeasonPage: false };
  }

  if (hitSe === targetSeason) {
    return { score: score + 200, matchesSeparateSeasonPage: true };
  }
  if (hitSe === null) {
    return { score: score + 40, matchesSeparateSeasonPage: false };
  }
  return { score: score - 250, matchesSeparateSeasonPage: false };
}

export function pickSeasonLinkGroup<T extends { title?: string; quality?: string }>(
  linkGroups: T[],
  se: number
): T | null {
  if (!Array.isArray(linkGroups) || linkGroups.length === 0) return null;
  if (se <= 0) return linkGroups[0];

  const explicitMatches = linkGroups.filter((g) => {
    const label = `${g.title || ''} ${g.quality || ''}`;
    return extractExplicitSeasonNumber(label) === se;
  });
  if (explicitMatches.length > 0) {
    return explicitMatches[0];
  }

  // If linkGroups carries fewer seasons than requested (e.g. only S1-S2 when S4 is asked),
  // NEVER silently fall back to Season 1 (`linkGroups[0]`).
  if (se > linkGroups.length) {
    return null;
  }

  const indexed = linkGroups[se - 1];
  const indexedLabel = `${indexed?.title || ''} ${indexed?.quality || ''}`;
  const indexedExplicit = extractExplicitSeasonNumber(indexedLabel);
  if (indexedExplicit !== null && indexedExplicit !== se) {
    return null;
  }
  return indexed || null;
}

export function pickEpisodeFromList<T extends { title?: string }>(
  list: T[],
  ep: number
): T | null {
  if (!Array.isArray(list) || list.length === 0) return null;
  const targetEp = ep > 0 ? ep : 1;

  const exactByLabel = list.find((item) => {
    const t = (item?.title || '').trim();
    if (!t) return false;
    const m =
      t.match(/\b(?:episode|ep\.?|e)\s*0?(\d{1,4})\b/i) ||
      t.match(/^\s*0?(\d{1,4})\s*$/);
    return m ? Number(m[1]) === targetEp : false;
  });
  if (exactByLabel) return exactByLabel;

  if (targetEp <= list.length) {
    return list[targetEp - 1];
  }
  return null;
}
