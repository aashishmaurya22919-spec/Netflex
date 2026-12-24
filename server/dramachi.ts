import type {
  AudioDubOption,
  CatalogItem,
  MediaDetails,
  MediaType,
  SeasonInfo,
  StreamRelease,
} from '../src/types.ts';

const BASE_URL = 'https://api.nodeobjects.com/';
const IMAGE_CDN_BASE = 'https://static.nodeobjects.com/thumbnail/';

let trendingCache: { items: CatalogItem[]; expiresAt: number } | null = null;

function extractLeadingSeasonNumber(name: string): number | null {
  const m = name.toLowerCase().match(/^season\s+(\d+)/);
  return m ? parseInt(m[1], 10) : null;
}

function parseEpisodeNumber(title: string): number | null {
  const upper = title.toUpperCase();
  const match = upper.match(/(?:EPISODE|EP\.?|E)\s*[-._]?\s*(\d+)/);
  if (match) return parseInt(match[1], 10);
  const lastToken = title.trim().split(/\s+/).pop();
  if (lastToken && /^\d+$/.test(lastToken)) return parseInt(lastToken, 10);
  return null;
}

function tokenizeQuery(q: string): string[] {
  return q
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !['the', 'part', 'movie', 'full', 'hindi'].includes(w));
}

export async function searchDramachi(query: string): Promise<CatalogItem[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  // api.nodeobjects.com filters on &q= (it ignores &keyword= and returns unfiltered page 1)
  const url = `${BASE_URL}?interface=search&q=${encodeURIComponent(trimmed)}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const json = (await res.json()) as any;
    const items = Array.isArray(json?.data) ? json.data : [];

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const mapped: CatalogItem[] = items.map((item: any): CatalogItem => {
      const isMovie =
        String(item.content || '').toLowerCase() === 'movies' ||
        String(item.content || '').toLowerCase() === 'movie';
      const mediaType: MediaType = isMovie ? 'movie' : 'series';
      return {
        id: String(item.id),
        provider: 'dramachi',
        title: String(item.title || 'Unknown'),
        mediaType,
        year: item.year ? String(item.year) : null,
        posterUrl: item.thumb ? `${IMAGE_CDN_BASE}${String(item.thumb).trim()}` : null,
      };
    });

    const tokens = tokenizeQuery(trimmed);
    if (tokens.length === 0) return mapped;
    return mapped.filter((it) => {
      const tl = it.title.toLowerCase();
      return tokens.some((tok) => tl.includes(tok));
    });
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchDramachiTrending(): Promise<CatalogItem[]> {
  if (trendingCache && Date.now() < trendingCache.expiresAt) {
    return trendingCache.items;
  }
  const queries = ['love', 'queen', 'king', 'doctor'];
  const results = await Promise.allSettled(queries.map((q) => searchDramachi(q)));
  const seen = new Set<string>();
  const combined: CatalogItem[] = [];
  for (const r of results) {
    if (r.status === 'fulfilled') {
      for (const item of r.value) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          combined.push(item);
        }
      }
    }
  }
  const finalItems = combined.slice(0, 24);
  if (finalItems.length > 0) {
    trendingCache = { items: finalItems, expiresAt: Date.now() + 10 * 60 * 1000 };
  }
  return finalItems;
}

async function safeFetchJson(url: string): Promise<Record<string, unknown> | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return null;
    const text = await res.text();
    if (!text.trim()) return null;
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchDramachiDetails(id: string): Promise<MediaDetails> {
  const [titleId, targetRip] = id.includes('::')
    ? id.split('::').map((s) => s.trim())
    : [id.trim(), undefined];

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const data = (await safeFetchJson(`${BASE_URL}?interface=title_v2&id=${encodeURIComponent(titleId)}`)) as any;
  const album = Array.isArray(data?.album) ? data.album[0] : null;
  if (!album) throw new Error('Dramachi title not found');

  const isMovie =
    String(album.content || '').toLowerCase() === 'movies' ||
    String(album.content || '').toLowerCase() === 'movie';
  const mediaType: MediaType = isMovie ? 'movie' : 'series';

  const dubs: AudioDubOption[] = [];
  const seasons: SeasonInfo[] = [];

  if (data.seasons && typeof data.seasons === 'object') {
    const seasonKeys = Object.keys(data.seasons).sort((a, b) => {
      const na = extractLeadingSeasonNumber(a) ?? 999;
      const nb = extractLeadingSeasonNumber(b) ?? 999;
      return na - nb;
    });

    for (const key of seasonKeys) {
      const group = data.seasons[key];
      const versions = Array.isArray(group?.versions) ? group.versions : [];
      for (const v of versions) {
        dubs.push({
          subjectId: `${titleId}::${v.rip}`,
          language: String(v.version_name || ''),
          label: seasonKeys.length > 1 ? `${key}: ${v.version_name}` : String(v.version_name),
        });
      }
      if (mediaType === 'series') {
        const chosenVersion =
          versions.find((v: { rip: string }) => v.rip === targetRip) || versions[0];
        const seNum = extractLeadingSeasonNumber(key) ?? 1;
        let episodes = [{ season: seNum, number: 1, title: 'Episode 1' }];
        if (chosenVersion?.rip) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const epJson = (await safeFetchJson(
            `${BASE_URL}?interface=eplist&id=${encodeURIComponent(titleId)}&rip=${encodeURIComponent(chosenVersion.rip)}`
          )) as any;
          const epList = Array.isArray(epJson?.episode_list) ? epJson.episode_list : [];
          if (epList.length > 0) {
            const seen = new Set<number>();
            episodes = [];
            epList.forEach((ep: { f_title: string }, idx: number) => {
              const num = parseEpisodeNumber(ep.f_title || '') ?? idx + 1;
              if (!seen.has(num)) {
                seen.add(num);
                episodes.push({
                  season: seNum,
                  number: num,
                  title: ep.f_title || `Episode ${num}`,
                });
              }
            });
            episodes.sort((a, b) => a.number - b.number);
          }
        }
        seasons.push({ number: seNum, episodes });
      }
    }
  }

  const stars = Array.isArray(data.cast)
    ? data.cast.map((c: { name?: string }) => c.name).filter(Boolean).join(', ')
    : null;

  return {
    id: targetRip ? `${titleId}::${targetRip}` : titleId,
    provider: 'dramachi',
    title: String(album.title || 'Unknown'),
    mediaType,
    year: album.year || null,
    description: album.storyline || null,
    imdbRating: null,
    director: album.director || null,
    stars: stars || null,
    posterUrl: album.thumb ? `${IMAGE_CDN_BASE}${String(album.thumb).trim()}` : null,
    backdropUrl: album.thumb ? `${IMAGE_CDN_BASE}${String(album.thumb).trim()}` : null,
    duration: null,
    genres: album.genres
      ? String(album.genres)
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : [],
    country: album.category || null,
    seasons,
    dubs,
  };
}

export async function fetchDramachiStreams(
  id: string,
  season = 1,
  episode = 1
): Promise<StreamRelease[]> {
  const [titleId, targetRip] = id.includes('::')
    ? id.split('::').map((s) => s.trim())
    : [id.trim(), undefined];

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const data = (await safeFetchJson(
    `${BASE_URL}?interface=title_v2&id=${encodeURIComponent(titleId)}`
  )) as any;
  const seasonsMap = data?.seasons || {};
  let chosenRip = targetRip;

  if (!chosenRip) {
    const keys = Object.keys(seasonsMap);
    const matchedKey =
      keys.find((k) => extractLeadingSeasonNumber(k) === season) || keys[0];
    chosenRip = seasonsMap[matchedKey]?.versions?.[0]?.rip;
  }
  if (!chosenRip) return [];

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const epJson = (await safeFetchJson(
    `${BASE_URL}?interface=eplist&id=${encodeURIComponent(titleId)}&rip=${encodeURIComponent(chosenRip)}`
  )) as any;
  const epList = Array.isArray(epJson?.episode_list) ? epJson.episode_list : [];
  if (epList.length === 0) return [];

  const matching = epList.filter((ep: { f_title?: string }, idx: number) => {
    if (episode === 0) return true;
    const num = parseEpisodeNumber(ep.f_title || '') ?? idx + 1;
    return num === episode;
  });

  const targetEps = matching.length > 0 ? matching : epList.slice(0, 1);
  const releases: StreamRelease[] = [];

  for (const ep of targetEps) {
    if (!ep.fid || !ep.disk) continue;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const fJson = (await safeFetchJson(
      `${BASE_URL}?interface=file_info&fid=${encodeURIComponent(ep.fid)}&disk=${encodeURIComponent(ep.disk)}`
    )) as any;
    const host = fJson?.hostInfo?.host;
    const files = Array.isArray(fJson?.fileInfo) ? fJson.fileInfo : [];
    for (const f of files) {
      const rawUrl = f.url || (host && f.filename ? `${host}/${f.filename}` : null);
      if (!rawUrl) continue;
      const fullUrl = rawUrl.startsWith('http') ? rawUrl : `https://${rawUrl.replace(/^\/+/, '')}`;
      releases.push({
        id: String(f.fid || ep.fid),
        filename: String(f.f_title || ep.f_title || 'Dramachi Stream'),
        quality: String(ep.quality || '720p'),
        codec: f.ext || null,
        sizeBytes: null,
        season: season > 0 ? season : null,
        episode: episode > 0 ? episode : null,
        mirrors: [
          {
            label: `${ep.quality || 'HD'} Direct`,
            url: fullUrl,
            headers: {},
            format: fullUrl.includes('.m3u8') ? 'hls' : 'mp4',
          },
        ],
      });
    }
  }

  return releases;
}
