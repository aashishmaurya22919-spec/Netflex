"use strict";

const UA_MOBILE =
  "Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const UA_DESKTOP =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function getHydraxHeaders() {
  return {
    "User-Agent": UA_MOBILE,
    Accept: "*/*",
    "Accept-Language": "en-GB,en-US;q=0.9,en;q=0.8,hi;q=0.7",
    Referer: "https://playhydrax.com/",
  };
}

function toAbsoluteUrl(url, base) {
  if (!url) return "";
  if (url.startsWith("http://") || url.startsWith("https://")) return url;
  try {
    return new URL(url, base).href;
  } catch {
    return url;
  }
}

async function fetchAbyssCookie(axios) {
  try {
    const res = await axios.post(
      "https://meatusbyway.cfd/cuid/?f=https%3A%2F%2Fwatchanimeworld.one",
      "{}",
      {
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          Origin: "https://watchanimeworld.one",
          Referer: "https://watchanimeworld.one/",
          "User-Agent": UA_MOBILE,
        },
        timeout: 2800,
      }
    );
    const key = res?.data?.key;
    return key ? `a97fa794a0f9=${key}` : "";
  } catch {
    return "";
  }
}

function parseAbyssConfig(html) {
  const out = [];
  const match = html.match(/var CONFIG = (\{[\s\S]*?\});/);
  if (!match) return out;
  try {
    const cfg = JSON.parse(match[1]);
    const ready = cfg.ready || {};
    const lang = cfg.lang || {};
    for (const code of Object.keys(ready)) {
      const l = lang[code] || {};
      out.push({
        code,
        name: l.name || code,
        short: l.short || code.slice(0, 2).toUpperCase(),
        slug: ready[code],
      });
    }
  } catch {}
  return out;
}

async function decryptAbyssSlug(slug, cookie, axios) {
  const playerUrl = `https://player.abyssplayer.com/${slug}`;
  const res = await axios.get(playerUrl, {
    headers: {
      "User-Agent": UA_MOBILE,
      Referer: "https://watchanimeworld.one/",
      ...(cookie ? { Cookie: cookie } : {}),
    },
    timeout: 3500,
  });
  const m = String(res.data || "").match(/const\s+datas\s*=\s*["']([A-Za-z0-9+/=]+)["']/);
  if (!m) return [];

  const decRes = await axios
    .post(
      "https://enc-dec.app/api/dec-abyss",
      { text: m[1] },
      {
        headers: {
          "Content-Type": "application/json",
          "User-Agent": UA_MOBILE,
          Referer: "https://enc-dec.app/",
        },
        timeout: 3500,
      }
    )
    .catch(() => null);

  const payload = decRes?.data;
  if (!payload) return [];
  if (payload?.result && Array.isArray(payload.result.sources)) return payload.result.sources;
  if (Array.isArray(payload?.sources)) return payload.sources;
  if (Array.isArray(payload)) return payload;
  return [];
}

async function extractAbyssStreams(link, signal, axios) {
  const out = [];
  try {
    const url = link.startsWith("http") ? link : toAbsoluteUrl(link, "https://watchanimeworld.one/");
    const cookiePromise = fetchAbyssCookie(axios);
    let langs = [];
    if (url.includes("player.abyssplayer.com")) {
      langs = [{ code: "und", name: "Audio", short: "AU", slug: url.split("/").pop() || "" }];
    } else {
      const res = await axios.get(url, {
        headers: { "User-Agent": UA_MOBILE, Referer: "https://watchanimeworld.one/", Origin: "https://watchanimeworld.one" },
        signal,
        timeout: 4000,
      });
      langs = parseAbyssConfig(String(res.data || ""));
    }
    if (!langs.length) return [];

    const cookie = await cookiePromise;
    const settled = await Promise.allSettled(
      langs.slice(0, 4).map(async (lang) => {
        const sources = await decryptAbyssSlug(lang.slug, cookie, axios);
        return { lang, sources };
      })
    );

    const hydraxHeaders = getHydraxHeaders();
    for (const r of settled) {
      if (r.status !== "fulfilled") continue;
      const { lang, sources } = r.value;
      const validSources = sources.filter((s) => s?.url && s.status !== false);
      const hasH264 = validSources.some((s) => String(s.codec || "").toLowerCase() === "h264");
      const filteredSources = hasH264
        ? validSources.filter((s) => String(s.codec || "").toLowerCase() !== "av1")
        : validSources;

      filteredSources.sort((a, b) => {
        const ca = String(a.codec || "").toLowerCase() === "h264" ? 0 : 1;
        const cb = String(b.codec || "").toLowerCase() === "h264" ? 0 : 1;
        if (ca !== cb) return ca - cb;
        const ra = parseInt(String(a.type || "").replace(/[^\d]/g, "") || "0", 10);
        const rb = parseInt(String(b.type || "").replace(/[^\d]/g, "") || "0", 10);
        return rb - ra;
      });

      for (const src of filteredSources) {
        const langName = src.language || src.lang || src.audio_lang || lang.name || "Audio";
        const qMatch = String(src.type || "").match(/(\d{3,4}p?)/i);
        const cleanQ = qMatch ? `${qMatch[1].replace(/p$/i, "")}p` : src.type || "720p";
        const codecTag = src.codec ? ` · ${String(src.codec).toUpperCase()}` : "";
        out.push({
          server: `${langName}${codecTag}`,
          link: src.url,
          type: src.url.includes(".m3u8") ? "m3u8" : "mp4",
          headers: hydraxHeaders,
          subtitles: [],
          quality: cleanQ,
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

async function extractZypterStreams(link, signal, axios) {
  try {
    const m = link.match(/\/video\/([a-zA-Z0-9_-]+)/) || link.match(/\/([a-zA-Z0-9_-]+)\/?$/);
    const dataId = m ? m[1] : link.split("/").filter(Boolean).pop();
    if (!dataId) return [];
    const parsed = new URL(link);
    const origin = `${parsed.protocol}//${parsed.host}`;
    const apiUrl = `${origin}/player/index.php?data=${dataId}&do=getVideo`;
    const headers = {
      Accept: "*/*",
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      Origin: origin,
      Referer: link,
      "User-Agent": UA_DESKTOP,
      "X-Requested-With": "XMLHttpRequest",
    };
    const body = new URLSearchParams({ hash: dataId, r: origin });
    const res = await axios.post(apiUrl, body, { headers, signal, timeout: 6000 });
    const streamUrl = res?.data?.securedLink || res?.data?.videoSource;
    if (!streamUrl) return [];
    return [
      {
        server: "HLS (Multi-Audio)",
        link: streamUrl,
        type: streamUrl.includes(".m3u8") ? "m3u8" : "mp4",
        headers: { Referer: origin, Origin: origin, "User-Agent": UA_DESKTOP },
        subtitles: [],
        quality: "Auto",
      },
    ];
  } catch {
    return [];
  }
}

async function resolveEpisodePage({ url, providerContext }) {
  const { axios, cheerio } = providerContext;
  try {
    const res = await axios.get(url, {
      headers: { "User-Agent": UA_DESKTOP, Referer: "https://watchanimeworld.one/" },
      timeout: 6500,
    });
    const $ = cheerio.load(res.data || "");
    const iframes = [];
    const pushIframe = (raw) => {
      if (!raw) return;
      const abs = toAbsoluteUrl(raw, url);
      if (abs && !iframes.includes(abs)) iframes.push(abs);
    };

    for (const sel of ["#options-0 iframe", "#options-1 iframe", "#options-2 iframe", "#options-3 iframe"]) {
      const el = $(sel);
      if (el.length) pushIframe(el.attr("data-src") || el.attr("src") || "");
    }
    if (iframes.length === 0) {
      $("iframe").each((_, el) => {
        const s = $(el).attr("data-src") || $(el).attr("src") || "";
        if (s && !/google|doubleclick|disqus/i.test(s)) pushIframe(s);
      });
    }
    if (!iframes.length) return [];

    const sig = new AbortController().signal;
    const isZyp = (u) => u.includes("zephyrix.org") || u.includes("zephyr") || u.includes("ravok");
    const zypTargets = iframes.filter(isZyp);
    const otherTargets = iframes.filter((u) => !isZyp(u)).slice(0, 1);

    // If ZephyrFlick HLS works fast, return immediately; run Abyss only if needed or concurrently with tight cap
    if (zypTargets.length > 0) {
      const zSettled = await Promise.allSettled(zypTargets.map((u) => extractZypterStreams(u, sig, axios)));
      const zOut = [];
      for (const r of zSettled) {
        if (r.status === "fulfilled" && Array.isArray(r.value)) zOut.push(...r.value);
      }
      if (zOut.length > 0) return zOut;
    }

    if (otherTargets.length > 0) {
      const aOut = await extractAbyssStreams(otherTargets[0], sig, axios);
      if (aOut.length > 0) return aOut;
    }

    return [];
  } catch (err) {
    console.error("[animeworld] error:", err instanceof Error ? err.message : String(err));
    return [];
  }
}

async function getStream({ link, providerContext }) {
  const { axios } = providerContext;
  const sig = new AbortController().signal;
  if (link.includes("/episode/") || link.includes("/movies/") || link.includes("/movie/")) {
    return resolveEpisodePage({ url: link, providerContext });
  }
  if (link.includes("zephyrix.org") || link.includes("zephyr") || link.includes("ravok")) {
    return extractZypterStreams(link, sig, axios);
  }
  if (link.includes("dub-player") || link.includes("abyssplayer")) {
    return extractAbyssStreams(link, sig, axios);
  }
  return extractZypterStreams(link, sig, axios);
}

module.exports = { getStream };
