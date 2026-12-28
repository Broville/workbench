import {applyAction,emptyState,APIError} from "../core/state.mjs";
import {verifyAccess,verifyReporter,verifyDecisionReader} from "./access.mjs";
import {decisionInbox} from "../core/decisions.mjs";
import {applyReport} from "../core/report.mjs";
const headers={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","Content-Security-Policy":"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data:; media-src 'self' https:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'","Permissions-Policy":"microphone=(),camera=(),geolocation=()"};
const json=(obj,status=200)=>new Response(JSON.stringify(obj),{status,headers:{...headers,"Content-Type":"application/json; charset=utf-8"}});
async function readState(db){
  const row=await db.prepare("SELECT revision,state FROM workbench_state WHERE id=1").first();
  if(!row)return emptyState();
  const data=JSON.parse(row.state);
  if(data.schemaVersion!==1||data.revision!==row.revision)throw Error("State mismatch");
  return data;
}
async function state(db){
  await db.prepare("INSERT OR IGNORE INTO workbench_state (id,revision,state) VALUES (1,0,?)").bind(JSON.stringify(emptyState())).run();
  return readState(db);
}
async function readAction(request){
  if(!(request.headers.get("content-type")||"").startsWith("application/json"))throw new APIError("Expected application/json",415);
  if(Number(request.headers.get("content-length"))>65536)throw new APIError("Request too large",413);
  const reader=request.body?.getReader();let size=0,parts=[];
  if(!reader)throw new APIError("Missing request");
  for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>65536){await reader.cancel();throw new APIError("Request too large",413);}parts.push(value);}
  const bytes=new Uint8Array(size);let offset=0;for(const p of parts){bytes.set(p,offset);offset+=p.length;}
  try{return JSON.parse(new TextDecoder().decode(bytes));}catch{throw new APIError("Invalid JSON");}
}
export function createWorker({verify=verifyAccess,reporter=verifyReporter,decisionReader=verifyDecisionReader}={}){return {async fetch(request,env){
  try{
    const url=new URL(request.url),origin=request.headers.get("origin");
    if(url.pathname==="/api/decisions"){
      if(request.method!=="GET"||origin)return json({error:"Decision inbox is machine GET only"},403);
      const grant=await decisionReader(request,env);if(!grant)return json({error:"Decision reader authentication required"},403);
      return json(decisionInbox(await readState(env.DB),grant,url));
    }
    if(url.pathname==="/api/report"){
      if(request.method!=="POST"||origin)return json({error:"Report endpoint is machine POST only"},403);
      const grant=await reporter(request,env);if(!grant)return json({error:"Reporter authentication required"},403);
      const report=await readAction(request);
      for(let attempt=0;attempt<3;attempt++){
        const current=await state(env.DB),applied=await applyReport(current,report,grant);
        if(applied.receipt.duplicate)return json(applied.receipt);
        const result=await env.DB.prepare("UPDATE workbench_state SET revision=?, state=? WHERE id=1 AND revision=?").bind(applied.state.revision,JSON.stringify(applied.state),current.revision).run();
        if(result.meta.changes===1)return json(applied.receipt,201);
      }
      return json({error:"Concurrent update; retry same report ID"},409);
    }
    if(!await verify(request,env))return json({error:"Authentication required"},403);
    if(origin&&origin!==url.origin)return json({error:"Forbidden origin"},403);
    if(request.method==="POST"&&request.headers.get("sec-fetch-site")==="cross-site")return json({error:"Forbidden origin"},403);
    if(url.pathname==="/api/state"&&request.method==="GET")return json(await state(env.DB));
    if(url.pathname==="/api/actions"&&request.method==="POST"){
      const action=await readAction(request),current=await state(env.DB),next=applyAction(current,action);
      const result=await env.DB.prepare("UPDATE workbench_state SET revision=?, state=? WHERE id=1 AND revision=?").bind(next.revision,JSON.stringify(next),current.revision).run();
      if(result.meta.changes!==1){const active=await state(env.DB);return json({error:"Conflict",revision:active.revision},409);}
      return json(next);
    }
    if(url.pathname.startsWith("/api/"))return json({error:"Not found"},404);
    if(!["GET","HEAD"].includes(request.method))return json({error:"Method not allowed"},405);
    const asset=await env.ASSETS.fetch(request), h=new Headers(asset.headers);
    for(const [k,v] of Object.entries(headers))h.set(k,v);
    return new Response(asset.body,{status:asset.status,headers:h});
  }catch(e){return json({error:e instanceof APIError?e.message:"Internal error",...(e instanceof APIError?e.details:{})},e instanceof APIError?e.status:500);}
}}}
export default createWorker();
