// A signed Cloudflare Access assertion is verified at the origin; identity headers alone are not trusted.
const decode=s=>Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));
const parse=s=>JSON.parse(new TextDecoder().decode(decode(s)));
export async function verifyAccess(request,env,{fetchKeys=fetch,now=Math.floor(Date.now()/1000)}={}){
  try{
    const issuer=env.ACCESS_ISSUER, aud=env.ACCESS_AUDIENCE, owner=env.OWNER_EMAIL, host=env.WORKBENCH_HOST;
    if(!issuer||!aud||!owner||!host||!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer))return false;
    if(new URL(request.url).hostname!==host)return false;
    const raw=request.headers.get("Cf-Access-Jwt-Assertion");
    if(!raw||raw.length>16384)return false;
    const parts=raw.split(".");if(parts.length!==3)return false;
    const h=parse(parts[0]), c=parse(parts[1]);
    if(h.alg!=="RS256"||typeof h.kid!=="string"||c.iss!==issuer||!Array.isArray(c.aud)||!c.aud.includes(aud)||c.email?.toLowerCase()!==owner.toLowerCase()||!Number.isFinite(c.exp)||c.exp<=now||!Number.isFinite(c.iat)||c.iat>now+60||(c.nbf!==undefined&&(!Number.isFinite(c.nbf)||c.nbf>now)))return false;
    const response=await fetchKeys(issuer+"/cdn-cgi/access/certs",{cf:{cacheTtl:300,cacheEverything:true}});
    if(!response.ok)return false;
    const jwks=await response.json();const key=jwks.keys?.find(k=>k.kid===h.kid&&k.kty==="RSA"&&(!k.alg||k.alg==="RS256"));
    if(!key)return false;
    const publicKey=await crypto.subtle.importKey("jwk",key,{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["verify"]);
    return await crypto.subtle.verify("RSASSA-PKCS1-v1_5",publicKey,decode(parts[2]),new TextEncoder().encode(parts[0]+"."+parts[1]));
  }catch{return false;}
}
