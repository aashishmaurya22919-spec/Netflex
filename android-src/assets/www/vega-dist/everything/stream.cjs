"use strict";var x=Object.defineProperty;var j=Object.getOwnPropertyDescriptor;var F=Object.getOwnPropertyNames;var M=Object.prototype.hasOwnProperty;var R=(i,e)=>{for(var o in e)x(i,o,{get:e[o],enumerable:!0})},z=(i,e,o,r)=>{if(e&&typeof e=="object"||typeof e=="function")for(let t of F(e))!M.call(i,t)&&t!==o&&x(i,t,{get:()=>e[t],enumerable:!(r=j(e,t))||r.enumerable});return i};var D=i=>z(x({},"__esModule",{value:!0}),i);var K={};R(K,{getStream:()=>H});module.exports=D(K);var q=`(function() {
  if (window.__vega_turnstile_injected) return;
  window.__vega_turnstile_injected = true;

  function init() {
    if (!document.body) {
      setTimeout(init, 50);
      return;
    }

    var container = document.getElementById('vega-turnstile-container');
    if (!container) {
      container = document.createElement('div');
      container.id = 'vega-turnstile-container';
      container.style.cssText = 'position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);z-index:9999999;background:#18181b;padding:24px;border-radius:16px;box-shadow:0 8px 32px rgba(0,0,0,0.85);display:flex;flex-direction:column;align-items:center;justify-content:center;min-width:300px;border:1px solid #333;font-family:system-ui,-apple-system,sans-serif;';
      
      var title = document.createElement('div');
      title.innerText = 'Security Verification';
      title.style.cssText = 'color:#fff;font-size:15px;font-weight:600;margin-bottom:8px;text-align:center;';
      container.appendChild(title);

      var subtitle = document.createElement('div');
      subtitle.innerText = 'Please wait or verify below to load streams...';
      subtitle.style.cssText = 'color:#a1a1aa;font-size:13px;margin-bottom:16px;text-align:center;';
      container.appendChild(subtitle);

      var widget = document.createElement('div');
      widget.id = 'vega-turnstile-widget';
      container.appendChild(widget);

      document.body.appendChild(container);
    }

    function renderWidget() {
      if (!window.turnstile || typeof window.turnstile.render !== 'function') return false;
      var widget = document.getElementById('vega-turnstile-widget');
      if (!widget || widget.children.length > 0) return true;
      try {
        window.turnstile.render(widget, {
          sitekey: '0x4AAAAAAE88TTCq-X3s3srZ',
          theme: 'dark',
          callback: function(token) {
            if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
              window.ReactNativeWebView.postMessage(JSON.stringify({
                __waf: true,
                data: token
              }));
            }
          },
          'error-callback': function() {
            console.error('Turnstile error');
          }
        });
        return true;
      } catch (err) {
        console.error('Turnstile render error', err);
        return false;
      }
    }

    if (window.turnstile && renderWidget()) {
      return;
    }

    if (!document.getElementById('vega-turnstile-script')) {
      var script = document.createElement('script');
      script.id = 'vega-turnstile-script';
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      document.head.appendChild(script);
    }

    var poll = setInterval(function() {
      if (window.turnstile && renderWidget()) {
        clearInterval(poll);
      }
    }, 100);
    setTimeout(function() { clearInterval(poll); }, 25000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(); true;`,J=/(r2\.dev|workers\.dev|foxcloud\.rest|neetflixcdn|drive\.google\.com\/uc|video-downloads\.googleusercontent|vikingfile\.com\/download|download\d*\.mediafire|111477|sermoviedown|highxhd|archive\.org|uupload\.ir|hakunaymatata\.com|vadapav\.mov|tattooin\.ru|public\.animeout|nimbus\.animeout|mydriveku|dl\.anime7\.download|\.mkv($|\?)|\.mp4($|\?)|\.webm($|\?)|\.avi($|\?))/i,B=/hubcloud|hubdrive|pixeldrain|telegram|t\.me|\.rar($|\?)|\.zip($|\?)/i;function P(i){return!i||typeof i!="string"||B.test(i)?!1:J.test(i)}function y(i){return String(i||"").toLowerCase().replace(/&/g," and ").replace(/[^a-z0-9]+/g," ").replace(/\s+/g," ").trim()}function U(i){let e=String(i||"");try{e=decodeURIComponent(e)}catch{}return e.replace(/[+_]/g," ")}function V(i){let e=U(i),o=[],r=(t,n,m,l)=>{let a=t==null?null:Number(t);if(!(a!=null&&(!Number.isFinite(a)||a<0||a>100))){if(n!=null){let d=Number(n);if(!Number.isFinite(d)||d<1||d>999)return;o.push({season:a,episode:d});return}if(m!=null&&l!=null){let d=Number(m),f=Number(l);if(!Number.isFinite(d)||!Number.isFinite(f))return;o.push({season:a,epFrom:Math.min(d,f),epTo:Math.max(d,f)});return}a!=null&&o.push({season:a})}};for(let t of e.matchAll(/\bS(\d{1,2})E(\d{1,3})\s*[-–to]+\s*E?(\d{1,3})\b/gi))r(t[1],null,t[2],t[3]);for(let t of e.matchAll(/\bS(\d{1,2})E(\d{1,3})\b/gi))r(t[1],t[2],null,null);for(let t of e.matchAll(/\bS(\d{1,2})[.\s_-]+E(\d{1,3})\b/gi))r(t[1],t[2],null,null);for(let t of e.matchAll(/\b(\d{1,2})x(\d{1,3})\b/gi))r(t[1],t[2],null,null);for(let t of e.matchAll(/\bSeasons?\s*(\d{1,2})\s*(?:[-–:]\s*)?(?:Episode|Episodes|Ep)\s*(\d{1,3})\b/gi))r(t[1],t[2],null,null);for(let t of e.matchAll(/\bSeasons?\s*(\d{1,2})\b[^.\n]{0,40}?\b(?:Episode|Episodes|Ep)\s*(\d{1,3})\s*[-–to]+\s*(\d{1,3})\b/gi))r(t[1],null,t[2],t[3]);for(let t of e.matchAll(/\bSeasons?\s*(\d{1,2})\b/gi))r(t[1],null,null,null);for(let t of e.matchAll(/\bS(\d{1,2})(?!\d|E\d)\b/gi))r(t[1],null,null,null);return o}function E(i,e){let o=y(e),r=y(i);if(!o||!r)return!1;if(r.includes(o))return!0;let t=o.split(" ").filter(n=>n.length>2);return t.length?t.filter(n=>r.includes(n)).length>=Math.ceil(t.length*.75):r.includes(o.replace(/\s/g,""))}function O(i,e){let o=String(i||"").match(/([A-Za-z][A-Za-z0-9 .'_-]{1,48}?)(?:\s*[._-]?\s*)(?:S\d{1,2}|Seasons?\s*\d{1,2})\b/i);if(!o)return"";let r=y(o[1]);return!r||r.length<3||/^(web|webdl|webrip|bluray|hdtv|hdrip|complete|pack|english|hindi|dual|multi|download|episode|season|series)$/i.test(r)||E(r,e)||E(e,r)||y(e).split(" ").filter(t=>t.length>3).some(t=>r.includes(t))?"":r}function G(i,e){if(!e)return!1;let o=e.type==="series"||e.season!=null||e.episode!=null,r=[i.name,...i.tags||[],i.url].filter(Boolean).join(" ");if(!r.trim())return!1;let t=V(r),n=t.filter(l=>l.episode!=null||l.epFrom!=null&&l.epTo!=null),m=t.filter(l=>l.season!=null);if(o){let l=e.season==null?null:Number(e.season),a=e.episode==null?null:Number(e.episode),d=e.title||"",f=c=>l!=null&&c.season!=null&&Number(c.season)!==l?!1:c.episode==null?c.epFrom!=null&&c.epTo!=null?a==null||a>=c.epFrom&&a<=c.epTo:!0:a==null||Number(c.episode)===a;if(a!=null&&n.length>0){if(!n.some(f))return!0}else if(a!=null&&m.length>0&&n.length===0){if(l!=null&&!m.some(c=>Number(c.season)===l))return!0}else if(l!=null&&m.length>0&&n.length===0){if(!m.some(c=>Number(c.season)===l))return!0}else if(l!=null&&n.length>0&&a==null&&n.every(c=>c.season!=null&&Number(c.season)!==l))return!0;if(d&&(l!=null||a!=null)&&m.length>0&&!E(r,d)&&O(r,d))return!0}else if(n.length>0||m.length>0)return!0;return!1}function X(i,e){let o=[...i||[],e].join(" ");if(/2160p|4k|uhd/i.test(o))return"2160";if(/1080p/i.test(o))return"1080";if(/720p/i.test(o))return"720";if(/480p/i.test(o))return"480";if(/360p/i.test(o))return"360"}function Z(i,e){return/\.mp4($|\?)/i.test(i)||/\.mp4/i.test(e)?"mp4":/\.m3u8($|\?)/i.test(i)?"m3u8":"mkv"}var H=async function({link:i,type:e,signal:o,providerContext:r,isDownload:t}){try{let n={};try{n=JSON.parse(i)}catch{n={}}let m=n.type==="series"||e==="series"||!!(n.season||n.episode),l;m?l={mode:"episode",title:n.title||"",year:n.year?n.year.toString().slice(0,4):void 0,tmdb_id:n.tmdbId?parseInt(n.tmdbId,10):void 0,imdb_id:n.imdbId||void 0,season:n.season?parseInt(n.season,10):void 0,episode:n.episode?parseInt(n.episode,10):void 0}:l={mode:"movie",title:n.title||"",year:n.year?n.year.toString().slice(0,4):void 0,tmdb_id:n.tmdbId?parseInt(n.tmdbId,10):void 0,imdb_id:n.imdbId||void 0};let a={accept:"application/x-ndjson","accept-language":"en-US,en;q=0.8","cache-control":"no-cache","content-type":"application/json",origin:"https://downloadeverythingfromeverywhere.com",pragma:"no-cache",referer:"https://downloadeverythingfromeverywhere.com/","user-agent":r.commonHeaders?.["User-Agent"]||"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36","x-defe-manual":"1"},d=async s=>{let u=await r.axios.post("https://slave.downloadeverythingfromeverywhere.com/",s,{headers:a,responseType:"text",signal:o,timeout:45e3});return typeof u.data=="string"?u.data:JSON.stringify(u.data)},f="";try{f=await d(l)}catch(s){if(s.response)f=typeof s.response.data=="string"?s.response.data:JSON.stringify(s.response.data||"");else throw s}if((f.includes('"verify failed"')||f.includes('"error"'))&&r.openWebView)try{let u=(await r.openWebView("https://downloadeverythingfromeverywhere.com/",{title:"Security Verification",description:"Please complete the verification to load streams",force:!0,injectedJavaScript:q}))?.data?.trim();u&&!u.startsWith("<")&&!u.startsWith("{")&&(l.turnstile=u,f=await d(l))}catch(s){console.error("Turnstile WAF solving failed or cancelled:",s)}let c=f.split(`
`).filter(s=>s.trim().length>0),T=[],N=new Set,_={title:n.title||"",season:n.season,episode:n.episode,type:m?"series":"movie"};for(let s of c)try{let u=JSON.parse(s);if(u.t==="hit"&&Array.isArray(u.links)){let A=u.site||"Direct";for(let p of u.links){let g=p.url;if(!(!g||N.has(g))&&!G({name:p.name,tags:p.tags,url:g},_)&&P(g)){N.add(g);let w=X(p.tags,p.name),C=Z(g,p.name),W=p.name||p.release||"Stream",L=`${A} - ${W}`,$=/^(2160p?|1080p?|720p?|540p?|480p?|400p?|360p?|4k|uhd)$/i,k=(p.tags||[]).filter(h=>h&&!["Movie","Episode",A,"Direct"].includes(h)&&!h.toLowerCase().includes("telegram")&&!$.test(h.trim())&&(!w||h.trim().toLowerCase()!==w.toLowerCase()&&h.trim().toLowerCase()!==(w+"p").toLowerCase()));T.push({server:L,link:g,type:C,quality:w,tags:k,tag:k.join(" \u2022 ")||void 0})}}}}catch{}let I=s=>/111477/i.test(s.server)||/111477/i.test(s.link)||!!s.tags?.some(u=>/111477/i.test(u)),b=s=>{switch(s){case"2160":return 4;case"1080":return 3;case"720":return 2;case"480":return 1;default:return 0}},v=[],S=[];for(let s of T)I(s)?S.push(s):v.push(s);return v.sort((s,u)=>b(u.quality)-b(s.quality)),S.sort((s,u)=>b(u.quality)-b(s.quality)),[...v,...S]}catch(n){return console.error("Everything getStream error:",n),[]}};0&&(module.exports={getStream});
