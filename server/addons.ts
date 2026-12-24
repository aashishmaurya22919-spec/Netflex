import type { CatalogItem, StremioAddon } from '../src/types.ts';

export function normalizeManifestUrl(raw: string): string {
  let url = raw.trim();
  if (url.startsWith('stremio://')) {
    url = `https://${url.slice('stremio://'.length)}`;
  } else if (!url.startsWith('http://') && !url.startsWith('https://')) {
    url = `https://${url}`;
  }
  const qIdx = url.indexOf('?');
  const base = qIdx !== -1 ? url.slice(0, qIdx) : url;
  const suffix = qIdx !== -1 ? url.slice(qIdx) : '';
  if (!base.endsWith('/manifest.json')) {
    return `${base.replace(/\/+$/, '')}/manifest.json${suffix}`;
  }
  return url;
}

export async function fetchAddonManifest(rawUrl: string): Promise<StremioAddon> {
  const manifestUrl = normalizeManifestUrl(rawUrl);
  const baseUrl = manifestUrl.replace(/\/manifest\.json.*$/, '');
  const res = await fetch(manifestUrl);
  if (!res.ok) {
    throw new Error(`Addon manifest returned HTTP ${res.status}`);
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const json = (await res.json()) as any;
  if (!json?.name) {
    throw new Error('Invalid Stremio addon manifest');
  }
  const catalogs = Array.isArray(json.catalogs)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ? json.catalogs.slice(0, 6).map((c: any) => ({
        type: String(c.type || 'movie'),
        id: String(c.id || 'top'),
        name: c.name ? String(c.name) : undefined,
      }))
    : [];

  return {
    id: String(json.id || baseUrl),
    name: String(json.name),
    description: json.description ? String(json.description) : undefined,
    version: json.version ? String(json.version) : undefined,
    manifestUrl,
    baseUrl,
    catalogs,
  };
}

export async function fetchAddonCatalog(
  baseUrl: string,
  type: string,
  catalogId: string
): Promise<CatalogItem[]> {
  const url = `${baseUrl.replace(/\/+$/, '')}/catalog/${encodeURIComponent(type)}/${encodeURIComponent(catalogId)}.json`;
  const res = await fetch(url);
  if (!res.ok) return [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const json = (await res.json()) as any;
  const metas = Array.isArray(json?.metas) ? json.metas : [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return metas.slice(0, 24).map((m: any): CatalogItem => ({
    id: String(m.id || ''),
    provider: 'addon',
    title: String(m.name || 'Untitled'),
    mediaType: m.type === 'series' ? 'series' : 'movie',
    year: m.releaseInfo ? String(m.releaseInfo).slice(0, 4) : null,
    posterUrl: m.poster || null,
    rating: m.imdbRating ? String(m.imdbRating) : null,
    genre: Array.isArray(m.genres) ? m.genres.join(', ') : null,
  }));
}
