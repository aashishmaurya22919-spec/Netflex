"use strict";var g=Object.defineProperty;var A=Object.getOwnPropertyDescriptor;var C=Object.getOwnPropertyNames;var K=Object.prototype.hasOwnProperty;var b=(e,t)=>{for(var n in t)g(e,n,{get:t[n],enumerable:!0})},E=(e,t,n,i)=>{if(t&&typeof t=="object"||typeof t=="function")for(let r of C(t))!K.call(e,r)&&r!==n&&g(e,r,{get:()=>t[r],enumerable:!(i=A(t,r))||i.enumerable});return e};var M=e=>E(g({},"__esModule",{value:!0}),e);var R={};b(R,{catalog:()=>O});module.exports=M(R);var w="https://kartoons.to",f="https://api.kartoons.to/api/cloudstream",u={accept:"application/json, text/plain, */*","accept-language":"en-US,en;q=0.9",referer:w+"/",origin:w,"user-agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36"},k="kartoons_device_session",d=new WeakMap;async function $(e){if(await e.kvStore?.get("kartoons_clear_credentials")===!0){for(let t of[k,"kartoons_auth_session","kartoons_challenge_token"])await e.kvStore.delete(t);await e.kvStore.set("kartoons_clear_credentials",!1),d.delete(e)}}function x(e,t){return`
(function () {
  if (window.__vegaKartoonsDevice) return;
  window.__vegaKartoonsDevice = true;
  var done = false;
  async function poll() {
    try {
      var res = await window.fetch(${JSON.stringify(f+"/device/status?code="+encodeURIComponent(e))}, {headers:{Accept:"application/json"}});
      if (res.ok) {
        var body = await res.json();
        var data = body.data || body;
        if (data.status === "linked" && typeof data.token === "string" && data.token) {
          if (window.ReactNativeWebView) {
            window.ReactNativeWebView.postMessage(JSON.stringify({__waf:true,data:JSON.stringify({
              kartoonsDevice:true,code:${JSON.stringify(e)},token:data.token
            })}));
            done = true;
          }
        }
        if (data.status === "expired") return;
      }
    } catch (e) {}
    if (!done) setTimeout(poll, ${t});
  }
  poll();
})(); true;`}async function N(e,t,n=!1){await $(e);let i=d.get(e);if(i)return i;let r=(async()=>{if(!n){let a=await e.kvStore?.get(k);try{typeof a=="string"&&(a=JSON.parse(a))}catch{a=null}if(typeof a?.token=="string"&&a.token.trim())return{token:a.token.trim(),userAgent:a.userAgent||u["user-agent"]}}if(t?.aborted)throw new Error("Kartoons account linking cancelled");if(!e.openWebView)throw new Error("Link your Kartoons account to use this provider");let s;try{s=await e.axios.post(`${f}/device/code`,{},{headers:u,signal:t,timeout:15e3,validateStatus:()=>!0})}catch{throw new Error("Could not generate a Kartoons login code. Please try again.")}let c=s.data?.data||s.data;if(s.status!==200||c?.success===!1||!/^[A-Z0-9]{6}$/i.test(c?.code||""))throw new Error(`Could not generate a Kartoons login code (HTTP ${s.status})`);let l=c.code,v=Math.max(1e3,Math.min(6e5,(Number(c.expires_in)||600)*1e3)),S=Date.now()+v,_=Math.max(5e3,Math.min(3e4,(Number(c.poll_interval)||5)*1e3)),P=`/cloudstream/link?code=${encodeURIComponent(l)}`,h=await e.openWebView(`${w}/login?redirect=${encodeURIComponent(P)}`,{title:"Link your Kartoons account",description:`Sign in and approve code ${l} to link Vega to your Kartoons account.`,force:!0,timeoutMs:Math.min(3e5,v),injectedJavaScript:x(l,_)}),o=h?.data;try{for(let a=0;a<3&&(typeof o=="string"&&(o=JSON.parse(o)),!o?.kartoonsDevice);a++)o=o?.data}catch{o=null}if(Date.now()>=S)throw new Error("Kartoons login code expired. Please link your account again.");if(o?.kartoonsDevice!==!0||!/^[A-Z0-9]{6}$/i.test(o.code||"")||typeof o.token!="string"||!o.token.trim())throw new Error("Kartoons account was not linked. Complete the device-code approval to continue.");if(o.code!==l){let a;try{let p=await e.axios.get(`${f}/device/status?code=${encodeURIComponent(o.code)}`,{headers:u,signal:t,timeout:15e3,validateStatus:()=>!0});p.status===200&&(a=p.data?.data||p.data)}catch{}if(a?.status!=="linked"||a.token!==o.token)throw new Error("Kartoons account was not linked to this device. Please retry.")}let y={token:o.token.trim(),userAgent:h.userAgent||u["user-agent"]};return await e.kvStore?.set(k,y),await e.kvStore?.delete("kartoons_auth_session"),await e.kvStore?.delete("kartoons_challenge_token"),y})();d.set(e,r);try{return await r}finally{d.get(e)===r&&d.delete(e)}}async function m(e,t){await N(e,t)}var D=[{title:"Latest Shows",filter:"/catalog/show"},{title:"Latest Movies",filter:"/catalog/movie"},{title:"Popular Shows",filter:"/catalog/show?catalog=popular"},{title:"Popular Movies",filter:"/catalog/movie?catalog=popular"}],O=async function({providerContext:e,signal:t}){return await m(e,t),D};0&&(module.exports={catalog});
