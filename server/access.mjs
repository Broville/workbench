const decode=s=>Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));
const parse=s=>JSON.parse(new TextDecoder().decode(decode(s)));
async function verifiedClaims(request,env,audience,{fetchKeys=fetch,now=Math.floor(Date.now()/1000)}={}){
 try{
  const issuer=env.ACCESS_ISSUER,host=env.WORKBENCH_HOST;
  if(!issuer||!audience||!host||!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer)||new URL(request.url).hostname!==host)return null;
  const raw=request.headers.get("Cf-Access-Jwt-Assertion");if(!raw||raw.length>16384)return null;
  const parts=raw.split(".");if(parts.length!==3)return null;
  const h=parse(parts[0]),c=parse(parts[1]);
  if(h.alg!=="RS256"||typeof h.kid!=="string"||c.iss!==issuer||!(c.aud===audience||(Array.isArray(c.aud)&&c.aud.length===1&&c.aud[0]===audience))||!Number.isFinite(c.exp)||c.exp<=now||!Number.isFinite(c.iat)||c.iat>now+60||c.exp<=c.iat||(c.nbf!==undefined&&(!Number.isFinite(c.nbf)||c.nbf>now)))return null;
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
// Fail closed for every machine role if credentials or audiences overlap.
function machineGrants(env){
 try{
   const audiences=[env.ACCESS_AUDIENCE,env.REPORT_AUDIENCE,env.DECISION_AUDIENCE].filter(Boolean);
   if(new Set(audiences).size!==audiences.length)return null;
   const read=x=>x===undefined?[]:typeof x==="string"?JSON.parse(x):x;
   const report=read(env.REPORTER_GRANTS),decision=read(env.DECISION_GRANTS);
   if(!Array.isArray(report)||!Array.isArray(decision))return null;
   const all=[...report,...decision];
   if(all.some(g=>!g||typeof g.clientId!=="string"||!g.clientId||typeof g.id!=="string"||!(/^[a-z0-9][a-z0-9._:-]{0,99}$/i.test(g.id)))||
      new Set(all.map(g=>g.clientId)).size!==all.length||new Set(report.map(g=>g.id)).size!==report.length||new Set(decision.map(g=>g.id)).size!==decision.length)return null;
   return {report,decision};
 }catch{return null;}
}
export async function verifyReporter(request,env,options={}){
 if(!env.REPORT_AUDIENCE||new URL(request.url).pathname!=="/api/report"||request.method!=="POST")return null;
 const grants=machineGrants(env);if(!grants)return null;
 const c=await verifiedClaims(request,env,env.REPORT_AUDIENCE,options);
 if(!c||c.type!=="app"||(c.sub!==undefined&&c.sub!=="")||c.email||typeof c.common_name!=="string")return null;
 const candidate=grants.report.find(g=>g.clientId===c.common_name);
 return candidate?.enabled===true?candidate:null;
}
export async function verifyDecisionReader(request,env,options={}){
 if(!env.DECISION_AUDIENCE||new URL(request.url).pathname!=="/api/decisions"||request.method!=="GET")return null;
 const grants=machineGrants(env);if(!grants)return null;
 const c=await verifiedClaims(request,env,env.DECISION_AUDIENCE,options);
 if(!c||c.type!=="app"||(c.sub!==undefined&&c.sub!=="")||c.email||typeof c.common_name!=="string")return null;
 const candidate=grants.decision.find(g=>g.clientId===c.common_name);
 return candidate?.enabled===true?candidate:null;
}
