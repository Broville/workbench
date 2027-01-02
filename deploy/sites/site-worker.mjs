import {requireAgentNoteScope,validNoteScope,sameNoteScope} from "../../core/agent-notes.mjs";
import {skillVersionSignal} from "../../core/skill-version.mjs";
import {createConfiguredCoordinationReader} from "../../server/github-connection.mjs";
import {ensureCanary} from "./canary.mjs";
import {reviewIdentifiers,lookupReview} from "../../server/review-ids.mjs";
import {createWorker} from "../../server/worker.mjs";
import {SqlStore,actionSelectors,reportSelectors} from "../../server/store.mjs";
import {AttachmentStore} from "../../server/attachments.mjs";
import {applyAction,APIError} from "../../core/state.mjs";
import {applyReport} from "../../core/report.mjs";
import {presentState} from "../../core/status.mjs";
const headers={"Content-Type":"application/json; charset=utf-8","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"};
const json=(v,status=200)=>new Response(JSON.stringify(v),{status,headers});
const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
const fail=(message,status=400)=>{throw new APIError(message,status)};
const key=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const validKey=(id)=>typeof id==="string"&&key.test(id);
const scopeTypes=["skill.version","progress","event","review.request","review.workshop","worker.lifecycle","issue.adopt","issue.adapter","issue.order","issue.batch","issue.plan","issue.auto_batch","issue.duplicate_check","issue.draft","pm.showcase","question.request","pm.merge_scope","pm.evidence_scope","pm.observe","question.observe","release.record","guide.inventory","guide.catalog","guide.capture","guide.release","guide.unavailable","guide.link","delivery.guide","delivery.practice","adapter.event","adapter.due","adapter.observe","ci.due","ci.health","ci.observe"];
const artifactKinds=["review","pm_showcase","guide_capture","issue_draft"];
const shape=(properties,required=Object.keys(properties))=>({type:"object",properties,required,additionalProperties:false});
const str={type:"string"},obj={type:"object",additionalProperties:true};
const tool=(name,description,inputSchema)=>({name,description,inputSchema});
const tools=[
 tool("list_projects","List projects in this separate private workspace, including whether the owner enabled agent access. No external actions.",shape({})),
 tool("get_skill_version","Read advisory official Workbench skill version once at startup; no approval or work authority.",shape({projectId:str})),
 tool("get_project","Read current project, issue queue, reviews, decisions, evidence and worker status only for an explicitly enabled project.",shape({projectId:str})),
 tool("request_issue","Record the owner's explicit request from this conversation as an immutable intake/draft, without approving or creating an external issue.",shape({projectId:str,sourceId:str,text:str})),
 tool("agent_note_create","Save a note for the exact verified issue or batch of the current authorized agent worker.",shape({projectId:str,sourceId:str,text:str,scope:{type:"object"},artifactIds:{type:"array",items:str}},["projectId","sourceId","text","scope"])),
 tool("lookup_review","Resolve a case-insensitive short review identifier or exact unambiguous current title in an enabled project. Reference only; not approval authority.",shape({projectId:str,reference:str})),
 tool("list_notes","Read active agent notes only for an exact verified issue or batch.",shape({projectId:str,scope:{type:"object"}},["projectId","scope"])),
 tool("report_project","Send a source-scoped report/verified provider receipt. An exact issue reservation grants only one provider-create attempt after owner draft approval. Never invent evidence. Any external action requires its own authorization.",shape({report:obj})),
 tool("prepare_attachments","Prepare private agent evidence for an enabled project; exact PM/Guide/draft/review source scope required.",shape({key:str,scope:obj,files:{type:"array",items:obj}})),
 tool("upload_chunk","Upload one exact base64 chunk (46,080 raw bytes; last shorter).",shape({setId:str,fileId:str,index:{type:"integer"},base64:str})),
 tool("finish_attachment","Validate exact file hash and raster.",shape({setId:str,fileId:str})),
 tool("seal_attachments","Seal verified private evidence. Cannot create an approval or issue.",shape({setId:str,digest:str})),
 tool("attachment_status","Read upload receipt for an enabled project.",shape({setId:str})),
 tool("abandon_attachments","Cancel only an unsealed staged agent evidence set.",shape({setId:str}))
];
const identityKey=(p)=>p?.identity?JSON.stringify([p.identity.provider,p.identity.externalId]):null;
async function body(request){
 if(!(request.headers.get("content-type")||"").startsWith("application/json"))fail("Expected application/json",415);
 const reader=request.body?.getReader();if(!reader)fail("Missing body");
 let size=0,parts=[];for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>65536){await reader.cancel();fail("Request too large",413)}parts.push(value)}
 const bytes=new Uint8Array(size);let off=0;for(const p of parts){bytes.set(p,off);off+=p.length}try{return JSON.parse(new TextDecoder().decode(bytes))}catch{fail("Invalid JSON")}
}
function originAllowed(request){const origin=request.headers.get("origin");return (!origin||origin===new URL(request.url).origin)&&request.headers.get("sec-fetch-site")!=="cross-site"}
async function owner(request,db,email){
 // Sites dispatch authenticates and supplies these headers; service bypass without visitor identity cannot act.
 const id=request.headers.get("oai-authenticated-user-id"),e=request.headers.get("oai-authenticated-user-email");
 if(!id||id.length>512||!e||e.toLowerCase()!==email.toLowerCase())return false;
 let row=await stmt(db,"SELECT principal FROM workbench_site_owner WHERE id=1").first();if(!row){await stmt(db,"INSERT OR IGNORE INTO workbench_site_owner(id,principal) VALUES(1,?)",id).run();row=await stmt(db,"SELECT principal FROM workbench_site_owner WHERE id=1").first()}return row?.principal===id;
}
async function access(db,project){
 const k=identityKey(project);if(!k)return false;
 const row=await stmt(db,"SELECT identity_key,enabled FROM workbench_site_agent_grants WHERE project_id=?",project.id).first();return row?.enabled===1&&row.identity_key===k;
}
async function grant(db,id){
 if(!validKey(id))fail("Invalid project ID");
 const store=new SqlStore(db),s=await store.readWorkspace(),p=s.projects.find(x=>x.id===id);
 if(!p||!await access(db,p))fail("Agent access not enabled for this project and source identity",403);
 return {store,s,p,grant:{id:"site-agent",label:"Site Agent",projects:[id],types:scopeTypes,workstreams:s.workstreams.filter(w=>w.projectId===id&&!w.orphanRemoval).map(w=>w.id)}}
}
async function report(db,p,maintenanceRecovery,coordinationReader){
 for(let attempt=0;attempt<3;attempt++){
  const g=p?.type==="skill.version"?await (async()=>{const store=new SqlStore(db),s=await store.readMutation([["projects",p.projectId]]),project=s.projects.find(x=>x.id===p.projectId);if(!project||!await access(db,project))fail("Agent access not enabled for this project and source identity",403);return {store,s,p:project,grant:{id:"site-agent",label:"Site Agent",projects:[p.projectId],types:scopeTypes,workstreams:[]}}})():await grant(db,p?.projectId),current=await g.store.readMutation(reportSelectors(p,g.grant));if(!await access(db,current.projects.find(x=>x.id===p.projectId)))fail("Agent grant changed",403);const applied=await applyReport(current,p,g.grant,{maintenanceRecovery,coordinationReader});
  if(applied.readOnly||applied.receipt.duplicate)return applied.receipt;
  if(await g.store.commit(current,applied.state,{agentGrant:{projectId:p.projectId,identityKey:identityKey(g.p)}}))return applied.receipt;
 }
 fail("Concurrent update; retry same report ID",409);
}
async function intake(db,a){
 const g=await grant(db,a.projectId);const action={type:"intake.request",payload:{projectId:a.projectId,channel:"chat",sourceId:a.sourceId,text:a.text}};
 for(let n=0;n<3;n++){const s=await g.store.readMutation(actionSelectors(action));if(!await access(db,s.projects.find(x=>x.id===a.projectId)))fail("Agent grant changed",403);const v=applyAction(s,{...action,revision:s.revision});if(v===s||await g.store.commit(s,v,{agentGrant:{projectId:a.projectId,identityKey:identityKey(g.p)}}))return {revision:v.revision,intakes:(v.intakes||[]).filter(x=>x.source.sourceId===a.sourceId&&!x.purged),issues:(v.issues||[]).filter(x=>x.requestId==="chat:"+a.sourceId&&x.status!=="purged")}}fail("Concurrent update; retry exact source ID",409);
}
async function invoke(db,name,a,maintenanceRecovery,coordinationReader){
 if(!a||typeof a!=="object"||Array.isArray(a))fail("Invalid tool arguments");
 if(name==="list_projects"){const s=presentState(await new SqlStore(db).readWorkspace());return {revision:s.revision,projects:await Promise.all(s.projects.map(async p=>({id:p.id,name:p.name,identity:p.identity,status:p.lifecycle?.lane??p.status,presentationStatus:p.presentationStatus,agentEnabled:await access(db,p)})))}}
 if(name==="get_skill_version"){const store=new SqlStore(db),s=await store.readMutation([["projects",a.projectId]]),p=s.projects.find(x=>x.id===a.projectId);if(!validKey(a.projectId)||!p||!await access(db,p))fail("Agent access not enabled for this project and source identity",403);return skillVersionSignal()}
 if(name==="get_project"){const {s,p}=await grant(db,a.projectId),view=await reviewIdentifiers(db,presentState(s)),projectId=p.id,workshopSessions=(view.workshopSessions||[]).filter(w=>w.projectId===projectId&&w.available),sessions=new Set(workshopSessions.map(w=>w.id));return {revision:view.revision,project:view.projects.find(x=>x.id===projectId),...Object.fromEntries(["workstreams","intakes","issues","reviews","pmReviews","questions","events","artifactBindings"].map(k=>[k,(view[k]||[]).filter(x=>x.projectId===projectId||x.scope?.projectId===projectId)])),workshopSessions,workshopMessages:(view.workshopMessages||[]).filter(m=>m.projectId===projectId&&sessions.has(m.sessionId))}}
 if(name==="lookup_review"){const {s,p}=await grant(db,a.projectId);return lookupReview(db,s,p.id,a.reference)}
 if(name==="list_notes"){const {store,p}=await grant(db,a.projectId),s=await store.readMutation([["projects",p.id],["projectPipeline",p.id],["projectNotes",p.id]]),current=s.projects.find(x=>x.id===p.id);requireAgentNoteScope(s,current,a.scope,"site-agent",new Date().toISOString());return {notes:s.captures.filter(n=>n.projectId===p.id&&n.noteStatus==="active"&&n.reporterId==="site-agent"&&sameNoteScope(n.scope,a.scope))}}
 if(name==="agent_note_create"){const g=await grant(db,a.projectId);if(!validNoteScope(a.scope))fail("Exact agent note scope required");const action={type:"capture.create",payload:{projectId:a.projectId,sourceId:a.sourceId,channel:"workbench",text:a.text,artifactIds:a.artifactIds||[]}};for(let n=0;n<3;n++){const s=await g.store.readMutation([...actionSelectors(action),["projectPipeline",a.projectId],["projectNotes",a.projectId]]),p=s.projects.find(x=>x.id===a.projectId);if(!await access(db,p))fail("Agent grant changed",403);const scope=requireAgentNoteScope(s,p,a.scope,"site-agent",new Date().toISOString()),prior=s.captures.find(c=>c.id==="note:"+a.sourceId);if(prior&&(!sameNoteScope(prior.scope,scope)||prior.reporterId!=="site-agent"))fail("Note source scope changed",409);if(!prior&&s.captures.filter(c=>c.noteStatus==="active"&&sameNoteScope(c.scope,scope)).length>=64)fail("Active scoped note limit reached",409);const v=applyAction(s,{...action,revision:s.revision});if(v===s)return {revision:v.revision,note:prior};const note=v.captures.find(c=>c.id==="note:"+a.sourceId);note.scope=scope;note.reporterId="site-agent";note.reporterLabel="Site Agent";if(await g.store.commit(s,v,{agentGrant:{projectId:a.projectId,identityKey:identityKey(g.p)}}))return {revision:v.revision,note}}fail("Concurrent update; retry exact note source",409)}
 if(name==="capture_note")fail("Project-only owner capture is retired; use exact agent notes",410);
 if(name==="request_issue")return intake(db,a);
 if(name==="report_project")return report(db,a.report,maintenanceRecovery,coordinationReader);
 const store=new AttachmentStore(db);
 if(name==="prepare_attachments"){
  if(!artifactKinds.includes(a.scope?.kind))fail("Agent attachment source kind not permitted",403);
  await grant(db,a.scope.projectId);return store.prepare({key:"site-agent:"+a.key,scope:a.scope,files:a.files});
 }
 const r=await store.row(a.setId);
 if(!r.request_key.startsWith("site-agent:")||!artifactKinds.includes(r.manifest.scope.kind))fail("Not an agent evidence set",403);
 await grant(db,r.manifest.scope.projectId);
 if(name==="upload_chunk")return store.chunk(a);
 if(name==="finish_attachment")return store.finish(a);
 if(name==="seal_attachments")return store.seal(a);
 if(name==="attachment_status")return store.status(a.setId);
 if(name==="abandon_attachments")return store.abandon(a);
 fail("Unknown tool",404)
}
const rpc=(id,result)=>json({jsonrpc:"2.0",id,result});
async function mcp(request,db,email,maintenanceRecovery,coordinationReader){
 if(request.method!=="POST")return json({error:"Method not allowed"},405);
 if(!originAllowed(request))return json({error:"Forbidden origin"},403);
 const q=await body(request),id=q?.id??null;
 if(q?.jsonrpc!=="2.0")return json({jsonrpc:"2.0",id,error:{code:-32600,message:"Invalid request"}},400);
 if(q.method==="server/discover")return rpc(id,{supportedVersions:["2026-07-28"],capabilities:{tools:{}}});
 if(q.method==="initialize")return rpc(id,{protocolVersion:"2026-07-28",capabilities:{tools:{}},serverInfo:{name:"Broville Workbench",version:"1.0.0"}});
 if(q.method==="notifications/initialized")return new Response(null,{status:204});
 if(q.method==="tools/list")return rpc(id,{tools});
 if(q.method!=="tools/call")return json({jsonrpc:"2.0",id,error:{code:-32601,message:"Method not found"}});
 if(!await owner(request,db,email))return rpc(id,{isError:true,content:[{type:"text",text:"Owner identity required"}]});
 try{
  if(!tools.some(t=>t.name===q.params?.name))fail("Unknown tool",404);
  const out=await invoke(db,q.params.name,q.params.arguments??{},maintenanceRecovery,coordinationReader);return rpc(id,{content:[{type:"text",text:JSON.stringify(out)}]});
 }catch(e){return rpc(id,{isError:true,content:[{type:"text",text:e instanceof APIError?e.message:"Operation failed"}]})}
}
export function createSiteWorker({ownerEmail,sourceCommit,assets,canary=null,workshopFetch=globalThis.fetch,maintenanceRecovery=null,restPreview=false}){
 if(typeof ownerEmail!=="string"||!ownerEmail.includes("@")||!(/^[a-f0-9]{40}$/.test(sourceCommit)))throw Error("Private Site owner and source config required");
 if(restPreview&&!canary)throw Error("REST preview is synthetic Canary only");
 if(maintenanceRecovery&&(canary||maintenanceRecovery.mainCommit!==sourceCommit))throw Error("Maintenance recovery must bind the current private Production source");
 const baseline=createWorker({verify:(request,env)=>owner(request,env.DB,ownerEmail),reporter:async()=>null,decisionReader:async()=>null,workshopFetch,workshopDisabled:Boolean(canary),humanProvider:"site",restMachineEnabled:false,githubConnectionPreview:Boolean(canary)});
 return {async fetch(request,env){
  try{
   const url=new URL(request.url);
   if(canary){
    if(url.pathname==="/mcp")return json({error:"Canary has no agent or provider execution authority"},403);
    if(url.pathname.startsWith("/api/")){if(!await owner(request,env.DB,ownerEmail)||!originAllowed(request))return json({error:"Owner identity required"},403);const seed=await ensureCanary(env.DB,canary,sourceCommit,{restPreview});if(url.pathname==="/api/site/provenance")return json({...seed,workspace:"disposable-canary",storage:"D1",agentAccess:"disabled",providerExecution:"disabled"});if(url.pathname==="/api/site/agent-access"&&request.method!=="GET")return json({error:"Canary agent grants disabled"},403)}
   }
   if(url.pathname==="/mcp")return await mcp(request,env.DB,ownerEmail,maintenanceRecovery,createConfiguredCoordinationReader({db:env.DB,env}));
   if(url.pathname==="/api/site/provenance"||url.pathname==="/api/site/agent-access"){
    if(!await owner(request,env.DB,ownerEmail)||!originAllowed(request))return json({error:"Owner identity required"},403);
    if(url.pathname.endsWith("provenance")&&request.method==="GET")return json({sourceCommit,storage:"D1",workspace:"separate",agentAccess:"explicit project opt-in",providerExecution:"external authorized adapter only"});
    const s=await new SqlStore(env.DB).readWorkspace();
    if(request.method==="GET")return json({projects:await Promise.all(s.projects.map(async p=>({id:p.id,name:p.name,identity:p.identity,enabled:await access(env.DB,p)})))});
    if(request.method==="POST"){
     if(request.headers.get("origin")!==url.origin)fail("Same-origin owner action required",403);
     const b=await body(request),p=s.projects.find(x=>x.id===b.projectId),k=identityKey(p);
     if(!p||!k||typeof b.enabled!=="boolean"||Object.keys(b).some(x=>!["projectId","enabled","confirmSeparate"].includes(x)))fail("Registered project and explicit setting required");
     if(b.enabled&&b.confirmSeparate!==true)fail("Confirm this project is not managed by another workspace",409);
     await stmt(env.DB,"INSERT INTO workbench_site_agent_grants(project_id,identity_key,enabled) VALUES(?,?,?) ON CONFLICT(project_id) DO UPDATE SET identity_key=excluded.identity_key,enabled=excluded.enabled",p.id,k,b.enabled?1:0).run();
     return json({projectId:p.id,enabled:b.enabled});
    }
    return json({error:"Method not allowed"},405)
   }
   const result=await baseline.fetch(request,{...env,REST_API_ENABLED:canary&&restPreview?"1":"0",REST_MACHINE_ENABLED:"0",ASSETS:assets});
   // Read actual existing grants without changing them. A pending conversation is not
   // represented as an available agent when this Site explicitly disabled its access.
   if(result.ok&&(url.pathname==="/api/state"||url.pathname==="/api/actions"||url.pathname==="/api/v3/workspace")){
    const view=await result.json();if(!view.workshopSessions?.length)return new Response(JSON.stringify(view),{status:result.status,headers:result.headers});
    const grants=await stmt(env.DB,"SELECT project_id,identity_key,enabled FROM workbench_site_agent_grants").all();
    const enabled=new Map((grants.results||[]).filter(g=>g.enabled===1).map(g=>[g.project_id,g.identity_key]));
    for(const w of view.workshopSessions){const p=view.projects.find(x=>x.id===w.projectId),allowed=enabled.get(w.projectId)===identityKey(p);
      if(w.available&&!allowed&&(w.generation||["Awaiting Agent Response","Agent Responding"].includes(w.responseStatus)))w.responseStatus=canary?"Agent Access Disabled · Synthetic Fixture Only":"Agent Access Disabled";
    }
    return new Response(JSON.stringify(view),{status:result.status,headers:result.headers});
   }
   return result;
  }catch(e){return json({error:e instanceof APIError?e.message:"Internal error"},e instanceof APIError?e.status:500)}
 }};
}
