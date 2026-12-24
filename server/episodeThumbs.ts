import {
  cleanAnimeSearchTitle,
  scoreAnimeHitForSeason,
} from '../src/utils/animeSeasonMatch.ts';

export interface EpisodeThumbMeta {
  title: string | null;
  thumbnailUrl: string | null;
}

type SeasonThumbsMap = Record<number, Record<number, EpisodeThumbMeta>>;

const SHOW_THUMBS_CACHE = new Map<string, { data: SeasonThumbsMap; expiresAt: number }>();
const IN_FLIGHT_THUMBS = new Map<string, Promise<SeasonThumbsMap>>();
const MAX_THUMBS_CACHE = 250;
const POSITIVE_TTL_MS = 30 * 60 * 1000;
const NEGATIVE_TTL_MS = 5 * 60 * 1000;

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 3200): Promise<T | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Mozilla/5.0 (compatible; Netflex/2.9)',
      },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

async function fetchTvMazeThumbs(query: string): Promise<SeasonThumbsMap> {
  const out: SeasonThumbsMap = {};
  const show = await fetchJsonWithTimeout<{ id?: number }>(
    `https://api.tvmaze.com/singlesearch/shows?q=${encodeURIComponent(query)}`,
    3200
  );
  if (!show?.id) return out;

  const episodes = await fetchJsonWithTimeout<
    Array<{
      season?: number;
      number?: number;
      name?: string;
      image?: { medium?: string; original?: string } | null;
    }>
  >(`https://api.tvmaze.com/shows/${show.id}/episodes`, 3500);
  if (!Array.isArray(episodes)) return out;

  for (const ep of episodes) {
    const se = Number(ep.season || 0);
    const num = Number(ep.number || 0);
    if (se <= 0 || num <= 0) continue;
    const thumb = ep.image?.medium || ep.image?.original || null;
    const epTitle = ep.name?.trim() || null;
    if (!thumb && !epTitle) continue;
    if (!out[se]) out[se] = {};
    out[se][num] = { title: epTitle, thumbnailUrl: thumb };
  }
  return out;
}

async function fetchKitsuThumbs(
  query: string,
  targetSeason = 1,
  baseCleanTitle = query
): Promise<SeasonThumbsMap> {
  const out: SeasonThumbsMap = {};
  const searchQuery = targetSeason > 1 ? `${baseCleanTitle} Season ${targetSeason}` : query;
  const search = await fetchJsonWithTimeout<{
    data?: Array<{
      id?: string;
      attributes?: { canonicalTitle?: string; titles?: { en?: string; en_jp?: string } };
    }>;
  }>(
    `https://kitsu.io/api/edge/anime?filter[text]=${encodeURIComponent(searchQuery)}&page[limit]=5`,
    3200
  );
  const candidates = Array.isArray(search?.data) ? search.data : [];
  if (candidates.length === 0) return out;

  const picked =
    candidates
      .map((item) => {
        const title =
          item.attributes?.canonicalTitle ||
          item.attributes?.titles?.en ||
          item.attributes?.titles?.en_jp ||
          '';
        return {
          item,
          ...scoreAnimeHitForSeason(title, baseCleanTitle, targetSeason),
        };
      })
      .sort((a, b) => b.score - a.score)[0]?.item || candidates[0];

  const animeId = picked?.id;
  if (!animeId) return out;

  const eps = await fetchJsonWithTimeout<{
    data?: Array<{
      attributes?: {
        number?: number;
        seasonNumber?: number;
        canonicalTitle?: string;
        titles?: { en_us?: string; en?: string };
        thumbnail?: { original?: string; large?: string; medium?: string } | null;
      };
    }>;
  }>(`https://kitsu.io/api/edge/anime/${animeId}/episodes?page[limit]=20&sort=number`, 3500);
  if (!Array.isArray(eps?.data)) return out;

  for (const item of eps.data) {
    const attr = item?.attributes;
    if (!attr) continue;
    const num = Number(attr.number || 0);
    const se = targetSeason > 1 ? targetSeason : Number(attr.seasonNumber || 1) || 1;
    if (num <= 0) continue;
    const thumb =
      attr.thumbnail?.medium || attr.thumbnail?.large || attr.thumbnail?.original || null;
    const title = attr.canonicalTitle || attr.titles?.en_us || attr.titles?.en || null;
    if (!thumb && !title) continue;
    if (!out[se]) out[se] = {};
    out[se][num] = { title: title?.trim() || null, thumbnailUrl: thumb };
  }
  return out;
}

function mergeSeasonMaps(base: SeasonThumbsMap, overlay: SeasonThumbsMap): SeasonThumbsMap {
  const merged: SeasonThumbsMap = { ...base };
  for (const [seStr, eps] of Object.entries(overlay)) {
    const se = Number(seStr);
    if (!merged[se]) {
      merged[se] = { ...eps };
      continue;
    }
    const nextSeason: Record<number, EpisodeThumbMeta> = { ...merged[se] };
    for (const [epStr, meta] of Object.entries(eps)) {
      const epNum = Number(epStr);
      const existing = nextSeason[epNum];
      nextSeason[epNum] = {
        title: existing?.title || meta.title,
        thumbnailUrl: existing?.thumbnailUrl || meta.thumbnailUrl,
      };
    }
    merged[se] = nextSeason;
  }
  return merged;
}

export async function getSeriesEpisodeThumbs(
  rawTitle: string,
  targetSeason = 1
): Promise<SeasonThumbsMap> {
  const cleaned = cleanAnimeSearchTitle(rawTitle);
  if (!cleaned || cleaned.length < 2) return {};
  const se = targetSeason > 0 ? targetSeason : 1;
  const key = `${cleaned.toLowerCase()}`;

  const cached = SHOW_THUMBS_CACHE.get(key);
  const existingData = cached && cached.expiresAt > Date.now() ? cached.data : null;
  if (
    existingData &&
    existingData[se] &&
    Object.values(existingData[se]).some((e) => Boolean(e.thumbnailUrl))
  ) {
    return existingData;
  }

  const inflightKey = `${key}:${se}`;
  const existing = IN_FLIGHT_THUMBS.get(inflightKey);
  if (existing) return existing;

  const task = (async (): Promise<SeasonThumbsMap> => {
    const [tvMazeRes, kitsuRes] = await Promise.allSettled([
      existingData && Object.keys(existingData).length > 0
        ? Promise.resolve(existingData)
        : fetchTvMazeThumbs(cleaned),
      fetchKitsuThumbs(cleaned, se, cleaned),
    ]);

    const tvData = tvMazeRes.status === 'fulfilled' ? tvMazeRes.value : {};
    const kitsuData = kitsuRes.status === 'fulfilled' ? kitsuRes.value : {};
    const merged = mergeSeasonMaps(tvData, kitsuData);

    const hasAny = Object.keys(merged).length > 0;
    if (SHOW_THUMBS_CACHE.size >= MAX_THUMBS_CACHE) {
      const oldest = SHOW_THUMBS_CACHE.keys().next().value;
      if (oldest) SHOW_THUMBS_CACHE.delete(oldest);
    }
    SHOW_THUMBS_CACHE.set(key, {
      data: merged,
      expiresAt: Date.now() + (hasAny ? POSITIVE_TTL_MS : NEGATIVE_TTL_MS),
    });
    return merged;
  })().finally(() => {
    IN_FLIGHT_THUMBS.delete(inflightKey);
  });

  IN_FLIGHT_THUMBS.set(inflightKey, task);
  return task;
}

export function getCachedSeriesEpisodeThumbs(rawTitle: string): SeasonThumbsMap | null {
  const key = cleanAnimeSearchTitle(rawTitle).toLowerCase();
  if (!key) return null;
  const cached = SHOW_THUMBS_CACHE.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.data;
  return null;
}
