"use strict";

const HEADERS = {
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
};

async function getEpisodes({ url, providerContext }) {
  const { axios, cheerio } = providerContext;
  let pageUrl = url;
  let targetSeason = 0;
  let isMovie = false;

  if (url.startsWith("watchanimeworld://movie")) {
    try {
      const u = new URL(url);
      pageUrl = decodeURIComponent(u.searchParams.get("url") || "");
      isMovie = true;
    } catch {
      return [];
    }
  } else if (url.startsWith("watchanimeworld://season")) {
    try {
      const u = new URL(url);
      pageUrl = decodeURIComponent(u.searchParams.get("url") || "");
      targetSeason = parseInt(u.searchParams.get("season") || "0", 10) || 1;
    } catch {
      return [];
    }
  } else if (url.includes("/movies/") || url.includes("/movie/")) {
    isMovie = true;
  }

  if (!pageUrl) return [];

  try {
    const res = await axios.get(pageUrl, { headers: HEADERS });
    const $ = cheerio.load(res.data || "");
    const origin = new URL(pageUrl).origin;

    if (isMovie) {
      return [{ title: "Play", link: pageUrl }];
    }

    const eps = [];
    const seen = new Set();

    const postId =
      $(".season-buttons a.season-btn[data-post]").first().attr("data-post") ||
      $("a.season-btn[data-post]").first().attr("data-post") ||
      $("article.post").attr("id")?.replace("post-", "") ||
      "";

    const seriesIdMatch = pageUrl.match(/\/series\/(\d+)/i);
    const seriesId = seriesIdMatch ? parseInt(seriesIdMatch[1], 10) : 0;

    const parsePair = (str, fallbackEp) => {
      const m = (str || "").match(/(\d+)x(\d+)/);
      if (m) {
        const left = parseInt(m[1], 10);
        const right = parseInt(m[2], 10);
        return { season: left >= 100 || (seriesId > 0 && left === seriesId) ? 1 : left, episode: right };
      }
      const n = parseInt((fallbackEp || "").trim(), 10);
      return isNaN(n) ? null : { season: targetSeason || 1, episode: n };
    };

    if (postId && targetSeason) {
      try {
        const ajaxRes = await axios.get(`${origin}/wp-admin/admin-ajax.php`, {
          params: { action: "action_select_season", season: targetSeason, post: postId },
          headers: { ...HEADERS, Referer: pageUrl, "X-Requested-With": "XMLHttpRequest" },
        });
        let html = typeof ajaxRes.data === "string" ? ajaxRes.data : (ajaxRes.data?.data || ajaxRes.data?.html || "");
        if (typeof html === "string" && html.trim()) {
          const $$ = cheerio.load(html);
          $$("li article.episodes, li article.post.episodes").each((_, el) => {
            const card = $$(el);
            const href = card.find("a.lnk-blk").attr("href") || card.find("a").first().attr("href");
            if (!href) return;
            const p = parsePair(card.find("h2.entry-title").text().trim(), card.find(".num-epi").text().trim());
            if (p && (!targetSeason || p.season === targetSeason)) {
              const abs = href.startsWith("http") ? href : new URL(href, pageUrl).href;
              if (!seen.has(abs)) {
                seen.add(abs);
                eps.push({ title: `Episode ${p.episode}`, link: abs, episode: p.episode });
              }
            }
          });
        }
      } catch {}
    }

    if (eps.length === 0) {
      $("a[href*='/episode/']").each((_, el) => {
        const href = $(el).attr("href");
        if (!href) return;
        const abs = href.startsWith("http") ? href : new URL(href, pageUrl).href;
        if (seen.has(abs)) return;

        const m = abs.match(/\/episode\/(\d+)x(\d+)/i) || abs.match(/episode[/-](\d+)/i);
        let se = 1;
        let epNum = 0;
        if (m) {
          if (m[2] !== undefined) {
            const left = parseInt(m[1], 10);
            se = left >= 100 || (seriesId > 0 && left === seriesId) ? 1 : left;
            epNum = parseInt(m[2], 10);
          } else {
            epNum = parseInt(m[1], 10);
          }
        }
        if (targetSeason && targetSeason > 1 && se !== targetSeason) return;

        seen.add(abs);
        const label = epNum > 0 ? `Episode ${epNum}` : ($(el).text().trim() || "Episode");
        eps.push({ title: label, link: abs, episode: epNum || eps.length + 1 });
      });
    }

    eps.sort((a, b) => (a.episode || 0) - (b.episode || 0));
    return eps.map(({ title, link }) => ({ title, link }));
  } catch (err) {
    console.log("Animesalt getEpisodes error:", err?.message || err);
    return [];
  }
}

module.exports = { getEpisodes };
