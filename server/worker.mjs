import {reviewHistoryDetail} from "../core/review-history.mjs";
import {reviewIdentifiers} from "./review-ids.mjs";
import {applyAction,APIError} from "../core/state.mjs";
import {verifyAccess,verifyReporter,verifyDecisionReader} from "./access.mjs";
import {applyReport} from "../core/report.mjs";
import {SqlStore,actionSelectors,reportSelectors,assertSnapshotSize} from "./store.mjs";
import {AttachmentStore,attachmentRoute} from "./attachments.mjs";
import {guardedAction,actionGuards} from "../core/action-preconditions.mjs";
import {presentState} from "../core/status.mjs";
const headers={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","Content-Security-Policy":"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'","Permissions-Policy":"microphone=(),camera=(),geolocation=()"};
const json=(obj,status=200)=>new Response(JSON.stringify(obj),{status,headers:{...headers,"Content-Type":"application/json; charset=utf-8"}});
async function readAction(request){
  if(!(request.headers.get("content-type")||"").startsWith("application/json"))throw new APIError("Expected application/json",415);
  if(Number(request.headers.get("content-length"))>65536)throw new APIError("Request too large",413);
  const reader=request.body?.getReader();let size=0,parts=[];
  if(!reader)throw new APIError("Missing request");
  for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>65536){await reader.cancel();throw new APIError("Request too large",413);}parts.push(value);}
  const bytes=new Uint8Array(size);let offset=0;for(const p of parts){bytes.set(p,offset);offset+=p.length;}
  try{return JSON.parse(new TextDecoder().decode(bytes));}catch{throw new APIError("Invalid JSON");}
}
export function createWorker({verify=verifyAccess,reporter=verifyReporter,decisionReader=verifyDecisionReader,storeFactory=db=>new SqlStore(db)}={}){return {async fetch(request,env){
  try{
    const url=new URL(request.url),origin=request.headers.get("origin");
    if(url.pathname==="/api/decisions"){
      if(request.method!=="GET"||origin)return json({error:"Decision inbox is machine GET only"},403);
      const grant=await decisionReader(request,env);if(!grant)return json({error:"Decision reader authentication required"},403);
      return json(await storeFactory(env.DB).decisions(grant,url));
    }
    if(url.pathname==="/api/report"){
      if(request.method!=="POST"||origin)return json({error:"Report endpoint is machine POST only"},403);
      const grant=await reporter(request,env);if(!grant)return json({error:"Reporter authentication required"},403);
      const report=await readAction(request);
      for(let attempt=0;attempt<3;attempt++){
        const store=storeFactory(env.DB),current=await store.readMutation(reportSelectors(report,grant)),applied=await applyReport(current,report,grant);
        if(applied.readOnly||applied.receipt.duplicate)return json(applied.receipt);
        if(await store.commit(current,applied.state))return json(applied.receipt,201);
      }
      return json({error:"Concurrent update; retry same report ID"},409);
    }
    if(!await verify(request,env))return json({error:"Authentication required"},403);
    if(origin&&origin!==url.origin)return json({error:"Forbidden origin"},403);
    if(request.method==="POST"&&request.headers.get("sec-fetch-site")==="cross-site")return json({error:"Forbidden origin"},403);
    if(url.pathname.startsWith("/api/attachments/"))return await attachmentRoute(new AttachmentStore(env.DB),url,request.method,()=>readAction(request));
    if(/^\/api\/guides\/[a-zA-Z0-9._:-]+$/.test(url.pathname)&&request.method==="GET")return json(await storeFactory(env.DB).guideProject(url.pathname.slice(12),url.searchParams.get("archive")));
    if(url.pathname.startsWith("/api/review-history/")&&request.method==="GET"){const view=await reviewIdentifiers(env.DB,presentState(await storeFactory(env.DB).readSnapshot()));return json(reviewHistoryDetail(view,decodeURIComponent(url.pathname.slice(20))));}
    if(url.pathname==="/api/state"&&request.method==="GET"){
      const snapshot=await storeFactory(env.DB).readSnapshot(),view={...presentState(snapshot),actionGuards:await actionGuards(snapshot)};assertSnapshotSize(view);return json(await reviewIdentifiers(env.DB,view));
    }
    if(url.pathname==="/api/v2/records"&&request.method==="GET")return json(await storeFactory(env.DB).page(url));
    if(["/api/actions","/api/v2/actions"].includes(url.pathname)&&request.method==="POST"){
      const action=await readAction(request),store=storeFactory(env.DB),legacy=url.pathname==="/api/actions";
      for(let attempt=0;attempt<(action.guardToken?3:1);attempt++){
       if(!await verify(request,env))return json({error:"Authentication required"},403);
       const current=legacy&&!/^(guide|adapter)\./.test(action.type)?await store.readSnapshot():await store.readMutation(actionSelectors(action));
       const next=await guardedAction(current,action);let response=legacy?{...presentState(next),actionGuards:await actionGuards(next)}:{schemaVersion:2,revision:next.revision};
       if(legacy&&!/^(guide|adapter)\./.test(action.type))assertSnapshotSize(response);
       if(next.revision!==current.revision&&!await store.commit(current,next))continue;
       if(legacy&&/^(guide|adapter)\./.test(action.type)){const full=await store.readSnapshot();response={...presentState(full),actionGuards:await actionGuards(full)};}
       return json(legacy?await reviewIdentifiers(env.DB,response):response);
      }
      return json({error:"Concurrent update; review exact scope and retry",revision:await store.currentRevision()},409);
    }
    if(url.pathname.startsWith("/api/"))return json({error:"Not found"},404);
    if(!["GET","HEAD"].includes(request.method))return json({error:"Method not allowed"},405);
    const asset=await env.ASSETS.fetch(request), h=new Headers(asset.headers);
    for(const [k,v] of Object.entries(headers))h.set(k,v);
    return new Response(asset.body,{status:asset.status,headers:h});
  }catch(e){return json({error:e instanceof APIError?e.message:"Internal error",...(e instanceof APIError?e.details:{})},e instanceof APIError?e.status:500);}
}}}
export default createWorker();
