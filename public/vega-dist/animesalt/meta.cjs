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

async function getMeta({ link, providerContext }) {
  const { axios, cheerio } = providerContext;
  const empty = { title: "", synopsis: "", image: "", imdbId: "", type: "series", linkList: [] };
  try {
    const res = await axios.get(link, { headers: HEADERS });
    const $ = cheerio.load(res.data || "");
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
    out.image = unwrapImg(rawImg, link);

    out.synopsis =
      $(".description p").text().trim() ||
      $(".entry-content p").first().text().trim() ||
      $("meta[name='description']").attr("content")?.trim() ||
      "";

    if (link.includes("/movies/") || link.includes("/movie/") || link.includes("/episode/")) {
      out.type = link.includes("/episode/") ? "series" : "movie";
      out.linkList.push({
        title: out.title || "Play",
        quality: link.includes("/episode/") ? "Episode" : "Movie",
        directLinks: [{ title: "Play", link, type: out.type }],
        episodesLink: `watchanimeworld://movie?url=${encodeURIComponent(link)}`,
      });
      return out;
    }

    out.type = "series";
    const seasons = new Set();
    $(".season-buttons a.season-btn, .choose-season .aa-cnt li a").each((_, el) => {
      const s = parseInt($(el).attr("data-season") || "", 10);
      if (!isNaN(s) && s > 0 && s < 100) seasons.add(s);
    });
    $("#episode_by_temp .post.episodes h2.entry-title").each((_, el) => {
      const m = $(el).text().trim().match(/(\d+)x(\d+)/);
      if (m) {
        const s = parseInt(m[1], 10);
        if (s > 0 && s < 100) seasons.add(s);
      }
    });
    $("a[href*='/episode/']").each((_, el) => {
      const m = ($(el).attr("href") || "").match(/\/episode\/(\d+)x(\d+)/i);
      if (m) {
        const s = parseInt(m[1], 10);
        seasons.add(s >= 100 ? 1 : s);
      }
    });

    const sortedSeasons = Array.from(seasons).sort((a, b) => a - b);
    if (sortedSeasons.length === 0) {
      out.linkList.push({
        title: out.title || "Season 1",
        quality: "S1",
        episodesLink: `watchanimeworld://season?url=${encodeURIComponent(link)}&season=1`,
        directLinks: [],
      });
    } else {
      for (const s of sortedSeasons) {
        out.linkList.push({
          title: `Season ${s}`,
          quality: `S${s}`,
          episodesLink: `watchanimeworld://season?url=${encodeURIComponent(link)}&season=${s}`,
          directLinks: [],
        });
      }
    }
    return out;
  } catch (err) {
    console.log("Animesalt Meta error:", err?.message || err);
    return empty;
  }
}

module.exports = { getMeta };
