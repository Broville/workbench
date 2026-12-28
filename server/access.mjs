const decode=s=>Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));
const parse=s=>JSON.parse(new TextDecoder().decode(decode(s)));
async function verifiedClaims(request,env,audience,{fetchKeys=fetch,now=Math.floor(Date.now()/1000)}={}){
 try{
  const issuer=env.ACCESS_ISSUER,host=env.WORKBENCH_HOST;
  if(!issuer||!audience||!host||!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer)||new URL(request.url).hostname!==host)return null;
  const raw=request.headers.get("Cf-Access-Jwt-Assertion");if(!raw||raw.length>16384)return null;
  const parts=raw.split(".");if(parts.length!==3)return null;
  const h=parse(parts[0]),c=parse(parts[1]);
  if(h.alg!=="RS256"||typeof h.kid!=="string"||c.iss!==issuer||!(c.aud===audience||(Array.isArray(c.aud)&&c.aud.includes(audience)))||!Number.isFinite(c.exp)||c.exp<=now||!Number.isFinite(c.iat)||c.iat>now+60||(c.nbf!==undefined&&(!Number.isFinite(c.nbf)||c.nbf>now)))return null;
  const response=await fetchKeys(issuer+"/cdn-cgi/access/certs",{cf:{cacheTtl:300,cacheEverything:true}});if(!response.ok)return null;
  const jwks=await response.json(),key=jwks.keys?.find(k=>k.kid===h.kid&&k.kty==="RSA"&&(!k.alg||k.alg==="RS256"));if(!key)return null;
  const publicKey=await crypto.subtle.importKey("jwk",key,{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["verify"]);
  if(!await crypto.subtle.verify("RSASSA-PKCS1-v1_5",publicKey,decode(parts[2]),new TextEncoder().encode(parts[0]+"."+parts[1])))return null;
  return c;
 }catch{return null;}
}
export async function verifyAccess(request,env,options={}){
 const c=await verifiedClaims(request,env,env.ACCESS_AUDIENCE,options);
 return Boolean(c&&env.OWNER_EMAIL&&typeof c.email==="string"&&c.email.toLowerCase()===env.OWNER_EMAIL.toLowerCase()&&!c.common_name);
}
export async function verifyReporter(request,env,options={}){
 if(!env.REPORT_AUDIENCE||env.REPORT_AUDIENCE===env.ACCESS_AUDIENCE||new URL(request.url).pathname!=="/api/report"||request.method!=="POST")return null;
 const c=await verifiedClaims(request,env,env.REPORT_AUDIENCE,options);
 if(!c||c.type!=="app"||(c.sub!==undefined&&c.sub!=="")||c.email||typeof c.common_name!=="string")return null;
 try{
  const grants=typeof env.REPORTER_GRANTS==="string"?JSON.parse(env.REPORTER_GRANTS):env.REPORTER_GRANTS;
  if(!Array.isArray(grants))return null;
  const candidates=grants.filter(g=>g.clientId===c.common_name);
  if(candidates.length!==1||candidates[0].enabled!==true)return null;
  return candidates[0];
 }catch{return null;}
}

export async function verifyDecisionReader(request,env,options={}){
 const audience=env.DECISION_AUDIENCE;
 if(!audience||audience===env.ACCESS_AUDIENCE||audience===env.REPORT_AUDIENCE||new URL(request.url).pathname!=="/api/decisions"||request.method!=="GET")return null;
 const c=await verifiedClaims(request,env,audience,options);
 if(!c||c.type!=="app"||(c.sub!==undefined&&c.sub!=="")||c.email||typeof c.common_name!=="string")return null;
 try{
  const grants=typeof env.DECISION_GRANTS==="string"?JSON.parse(env.DECISION_GRANTS):env.DECISION_GRANTS;
  const reporters=typeof env.REPORTER_GRANTS==="string"?JSON.parse(env.REPORTER_GRANTS):env.REPORTER_GRANTS;
  if(!Array.isArray(grants)||Array.isArray(reporters)&&reporters.some(g=>g.clientId===c.common_name))return null;
  const candidates=grants.filter(g=>g.clientId===c.common_name);
  if(candidates.length!==1||candidates[0].enabled!==true)return null;
  return candidates[0];
 }catch{return null;}
}
