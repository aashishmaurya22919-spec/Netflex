"use strict";
const fs = require("fs");
const path = require("path");

const URLS_JSON = "https://raw.githubusercontent.com/Zenda-Cross/vega-providers/refs/heads/main/urls.json";
const TTL_MS = 3600 * 1000;
let baseCache = null;
try {
  const localPath = path.resolve(process.cwd(), "server", "vega-dist", "urls.json");
  if (fs.existsSync(localPath)) {
    baseCache = JSON.parse(fs.readFileSync(localPath, "utf8"));
  }
} catch {}
let cachedUrls = baseCache || undefined;
let urlsExpiry = 0;
let urlsPromise;

async function getUrls() {
  if (cachedUrls && Date.now() < urlsExpiry) return cachedUrls;
  if (urlsPromise) return urlsPromise;
  urlsPromise = (async () => {
    try {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 3500);
      const res = await fetch(URLS_JSON, { signal: ac.signal });
      clearTimeout(timer);
      if (res.ok) {
        const json = await res.json();
        cachedUrls = { ...(baseCache || {}), ...json };
        urlsExpiry = Date.now() + TTL_MS;
        return cachedUrls;
      }
    } catch {}
    if (cachedUrls) {
      urlsExpiry = Date.now() + 300 * 1000;
      return cachedUrls;
    }
    return baseCache || {};
  })().finally(() => {
    urlsPromise = undefined;
  });
  return urlsPromise;
}

const getBaseUrl = async (key) => (await getUrls())[key]?.url ?? "";

const HEADERS = {
  Referer: "https://www.google.com",
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
  Pragma: "no-cache",
  "Cache-Control": "no-cache",
};

function unwrapImage(rawImg, baseOrigin) {
  if (!rawImg) return "";
  try {
    if (rawImg.includes("/_next/image")) {
      const parsed = new URL(rawImg, baseOrigin);
      const real = parsed.searchParams.get("url");
      if (real) {
        return real.startsWith("http") ? real : new URL(real, baseOrigin).href;
      }
    }
    if (rawImg.startsWith("//")) return "https:" + rawImg;
    return rawImg.startsWith("http") ? rawImg : new URL(rawImg, baseOrigin).href;
  } catch {
    return rawImg;
  }
}

async function getPosts({ filter, page = 1, signal, providerContext }) {
  return fetchCatalog({ filter, page, query: "", signal, providerContext });
}

async function getSearchPosts({ searchQuery, page = 1, signal, providerContext }) {
  return fetchCatalog({ filter: "", page, query: searchQuery, signal, providerContext });
}

async function fetchCatalog({ filter, query, page = 1, signal, providerContext }) {
  try {
    if (page > 1) return [];
    const { axios, cheerio } = providerContext;
    const base = ((await getBaseUrl("animesalt").catch(() => "")) || "https://animesalt.in").replace(/\/+$/, "");
    let targetUrl = `${base}/browse/trending`;
    if (query && query.trim()) {
      targetUrl = `${base}/search?q=${encodeURIComponent(query.trim())}`;
    } else if (filter && /^https?:\/\//i.test(filter)) {
      targetUrl = filter;
    } else if (filter && /series/i.test(filter)) {
      targetUrl = `${base}/browse/tv`;
    } else if (filter && /movie/i.test(filter)) {
      targetUrl = `${base}/browse/movies`;
    }

    const res = await axios.get(targetUrl, { headers: HEADERS, signal });
    const $ = cheerio.load(res.data || "");
    const absUrl = (u) => {
      if (!u) return "";
      try {
        return u.startsWith("http") ? u : new URL(u, base).href;
      } catch {
        return u;
      }
    };

    let scope = $("body");
    if (!query && targetUrl === base) {
      if (filter && /series/i.test(filter)) {
        const sec = $("h2").filter((_, el) => /series/i.test($(el).text())).closest("section");
        if (sec.length) scope = sec;
      } else if (filter && /movie/i.test(filter)) {
        const sec = $("h2").filter((_, el) => /movie/i.test($(el).text())).closest("section");
        if (sec.length) scope = sec;
      } else {
        const sec = $("h2").filter((_, el) => /recent|trending/i.test($(el).text())).closest("section");
        if (sec.length) scope = sec;
      }
    }

    const seen = new Set();
    const out = [];
    const selectors = [
      ".group",
      ".anime-blog",
      "article",
      "li.post",
      ".swiper-slide li",
      ".latest-movies-series-swiper-slide li",
      "ul.post-lst li",
    ].join(",");

    scope.find(selectors).each((_, el) => {
      const card = $(el);
      let link =
        card.find(".action-overlay a[href]").attr("href") ||
        card.find("a.lnk-blk[href]").attr("href") ||
        card.find("a[href*='/series/'], a[href*='/movies/']").first().attr("href") ||
        card.find("a[href]").first().attr("href") ||
        "";
      if (!link) return;
      link = absUrl(link);
      if (!link || seen.has(link) || !/\/(series|movies?|episode)\//i.test(link)) return;

      let title =
        card.find("img").attr("alt")?.trim() ||
        card.find("h2.entry-title, h3, .entry-title").first().text().trim() ||
        card.find("p[style*='medium']").first().text().trim() ||
        card.find("a[href]").last().text().trim() ||
        "";
      title = title
        .replace(/^Play Now[\d.\s]*/i, "")
        .replace(/^Image\s+/i, "")
        .trim();
      if (!title) return;

      const rawImg =
        card.find("img").attr("data-src") ||
        card.find("img").attr("src") ||
        "";
      const image = unwrapImage(rawImg, base);

      seen.add(link);
      out.push({ title, link, image });
    });

    return out;
  } catch (err) {
    console.error("Animesalt fetchPosts error:", err instanceof Error ? err.message : String(err));
    return [];
  }
}

module.exports = { getPosts, getSearchPosts };
