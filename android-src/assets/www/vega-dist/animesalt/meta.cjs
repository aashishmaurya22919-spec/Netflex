"use strict";

const HEADERS = {
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "Cache-Control": "no-store",
  "Accept-Language": "en-US,en;q=0.9",
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
};

function unwrapImg(src, baseUrl) {
  if (!src) return "";
  try {
    if (src.includes("/_next/image")) {
      const u = new URL(src, baseUrl);
      const inner = u.searchParams.get("url");
      if (inner) return inner.startsWith("http") ? inner : new URL(inner, baseUrl).href;
    }
    if (src.startsWith("//")) return "https:" + src;
    return src.startsWith("http") ? src : new URL(src, baseUrl).href;
  } catch {
    return src;
  }
}

async function resolveSlug404(link, axios, cheerio) {
  try {
    const parsed = new URL(link);
    const m = parsed.pathname.match(/\/(series|movies?)\/([^/]+)\/?$/i);
    if (!m || /^\d+$/.test(m[2])) return null;
    const kind = m[1].toLowerCase().startsWith("movie") ? "movies" : "series";
    const query = decodeURIComponent(m[2]).replace(/[-_]+/g, " ").trim();
    if (!query) return null;
    const searchUrl = `${parsed.origin}/search?q=${encodeURIComponent(query)}`;
    const sRes = await axios.get(searchUrl, { headers: HEADERS, timeout: 8000 });
    const $$ = cheerio.load(sRes.data || "");
    const firstHref =
      $$(`a[href^='/${kind}/']`).first().attr("href") ||
      $$("a[href^='/series/'], a[href^='/movies/']").first().attr("href") ||
      "";
    if (!firstHref) return null;
    const resolved = firstHref.startsWith("http") ? firstHref : new URL(firstHref, parsed.origin).href;
    const rRes = await axios.get(resolved, { headers: HEADERS, timeout: 8000 });
    return { url: resolved, data: rRes.data };
  } catch {
    return null;
  }
}

async function getMeta({ link, providerContext }) {
  const { axios, cheerio } = providerContext;
  const empty = { title: "", synopsis: "", image: "", imdbId: "", type: "series", linkList: [] };
  try {
    let pageUrl = link;
    let htmlData = "";
    try {
      const res = await axios.get(link, { headers: HEADERS });
      htmlData = res.data || "";
    } catch (fetchErr) {
      if (fetchErr?.response?.status === 404) {
        const recovered = await resolveSlug404(link, axios, cheerio);
        if (!recovered) return empty;
        pageUrl = recovered.url;
        htmlData = recovered.data || "";
      } else {
        throw fetchErr;
      }
    }

    const $ = cheerio.load(htmlData);
    const out = { title: "", synopsis: "", image: "", imdbId: "", type: "series", linkList: [] };

    out.title =
      $("h1").first().text().trim() ||
      $(".dfxb.alg-cr .entry-title").text().trim() ||
      $("h1.entry-title, h1.post-title").first().text().trim() ||
      $("meta[property='og:title']").attr("content")?.replace(/^Watch\s+/i, "").replace(/\s+Free in .*$/i, "").trim() ||
      $("title").text().replace(/^Watch\s+/i, "").replace(/\s+Free in .*$/i, "").trim();

    const rawImg =
      $("meta[property='og:image']").attr("content") ||
      $(".dfxb.alg-cr img[alt]").attr("src") ||
      $("figure img").first().attr("src") ||
      $("img[alt]").filter((_, el) => $(el).attr("alt") === out.title).first().attr("src") ||
      "";
    out.image = unwrapImg(rawImg, pageUrl);

    out.synopsis =
      $(".description p").text().trim() ||
      $(".entry-content p").first().text().trim() ||
      $("meta[name='description']").attr("content")?.trim() ||
      "";

    if (pageUrl.includes("/movies/") || pageUrl.includes("/movie/") || pageUrl.includes("/episode/")) {
      out.type = pageUrl.includes("/episode/") ? "series" : "movie";
      out.linkList.push({
        title: out.title || "Play",
        quality: pageUrl.includes("/episode/") ? "Episode" : "Movie",
        directLinks: [{ title: "Play", link: pageUrl, type: out.type }],
        episodesLink: `watchanimeworld://movie?url=${encodeURIComponent(pageUrl)}`,
      });
      return out;
    }

    out.type = "series";
    const seriesIdMatch = pageUrl.match(/\/series\/(\d+)/i);
    const seriesId = seriesIdMatch ? parseInt(seriesIdMatch[1], 10) : 0;
    const seasons = new Set();
    $(".season-buttons a.season-btn, .choose-season .aa-cnt li a").each((_, el) => {
      const s = parseInt($(el).attr("data-season") || "", 10);
      if (!isNaN(s) && s > 0 && s < 100) seasons.add(s);
    });
    $("#episode_by_temp .post.episodes h2.entry-title").each((_, el) => {
      const m = $(el).text().trim().match(/(\d+)x(\d+)/);
      if (m) {
        const s = parseInt(m[1], 10);
        if (s > 0 && s < 100 && s !== seriesId) seasons.add(s);
      }
    });
    $("a[href*='/episode/']").each((_, el) => {
      const m = ($(el).attr("href") || "").match(/\/episode\/(\d+)x(\d+)/i);
      if (m) {
        const s = parseInt(m[1], 10);
        seasons.add(s >= 100 || (seriesId > 0 && s === seriesId) ? 1 : s);
      }
    });

    const sortedSeasons = Array.from(seasons).sort((a, b) => a - b);
    if (sortedSeasons.length === 0) {
      out.linkList.push({
        title: out.title || "Season 1",
        quality: "S1",
        episodesLink: `watchanimeworld://season?url=${encodeURIComponent(pageUrl)}&season=1`,
        directLinks: [],
      });
    } else {
      for (const s of sortedSeasons) {
        out.linkList.push({
          title: `Season ${s}`,
          quality: `S${s}`,
          episodesLink: `watchanimeworld://season?url=${encodeURIComponent(pageUrl)}&season=${s}`,
          directLinks: [],
        });
      }
    }
    return out;
  } catch (err) {
    if (err?.response?.status !== 404) {
      console.log("Animesalt Meta error:", err?.message || err);
    }
    return empty;
  }
}

module.exports = { getMeta };
