import {APIError} from "./state.mjs";
import {createCIRemediationDraft} from "./pipeline.mjs";
import {effectiveCIPolicy,CI_LANES} from "./ci-policy.mjs";
const fail=(m,s=409)=>{throw new APIError(m,s)},sha=x=>/^[a-f0-9]{40}$/.test(x||""),id=x=>typeof x==="string"&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(x),num=x=>Number.isSafeInteger(x)&&x>0;
const exact=(x,keys)=>{if(!x||typeof x!=="object"||Array.isArray(x)||Object.keys(x).some(k=>!keys.includes(k)))fail("Invalid CI observation field",400)};
const utc=(x,now,max=7*86400000)=>typeof x==="string"&&x.endsWith("Z")&&Number.isFinite(Date.parse(x))&&Date.parse(x)<=Date.parse(now)+120000&&Date.parse(x)>=Date.parse(now)-max;
const short=(x,n)=>typeof x==="string"&&x.trim()&&x.length<=n&&!/[\u0000-\u001f]/.test(x);
const url=x=>{try{const u=new URL(x);if(u.protocol==="https:"&&!u.username&&!u.password)return u.href}catch{}fail("Exact HTTPS evidence required",400)};
const current=(p,o)=>p.ciMonitor?.current?.[o.key];
const slot=o=>[o.ref,o.workflowId,o.jobKey,o.runnerKind].join("|");
const order=(a,b)=>a.runNumber-b.runNumber||a.attempt-b.attempt;
const status=(o)=>o.state!=="completed"?"pending":o.conclusion==="success"&&o.executed?"passed":o.conclusion==="failure"&&o.executed?"failed":o.conclusion==="cancelled"&&!o.executed&&o.noRunnerConfirmed?"unavailable":o.conclusion==="cancelled"&&o.executed?"interrupted":"verification_pending";
const route=(s,p,o)=>{const i=(s.issues||[]).find(v=>v.id===p.queueControl?.activeIssueId&&v.projectId===p.id);
 const related=!!i?.approval&&i.status==="open"&&(i.external?.prHead===o.head&&i.external?.prUrl===o.prUrl||i.release?.merge?.mainSha===o.head&&i.release.merge.mainTree===o.tree);
 const prPending=!!i?.approval&&i.status==="open"&&i.external?.prUrl&&i.external.prUrl===o.prUrl&&i.external.prHead!==o.head;
 return related?{kind:"selected",issueId:i.id,reporterId:p.worker?.taskId===i.id?p.worker.reporterId:null}:prPending?{kind:"source_verification",issueId:i.id}: {kind:"unrelated"};
};
export function ciMonitoring(p,now){
 const m=p.ciMonitor,available=p.status!=="shelved"&&!p.shelfRequested&&p.identity?.provider==="github";
 const health=!available?"disabled":!m?.health?"not_observed":Date.parse(now)-Date.parse(m.health.observedAt)>15*60000?"stale":m.health.status;
 const records=Object.values(m?.current||{}),alerts=records.filter(o=>actionable(o,records));
 return {health,observedAt:m?.health?.observedAt??null,reason:m?.health?.reason??"No authorized monitor observation",alerts,latest:records.map(o=>({ref:o.ref,head:o.head,tree:o.tree,jobKey:o.jobKey,status:o.status,evidenceUrl:o.evidenceUrl,observedAt:o.observedAt}))};
}
const actionable=(o,records)=>["failed","interrupted","unavailable","verification_pending","pending"].includes(o.status)&&!(o.status==="unavailable"&&!o.providerRequired&&records.some(v=>v.runnerKind!==o.runnerKind&&v.head===o.head&&v.tree===o.tree&&v.ref===o.ref&&v.workflowId===o.workflowId&&v.jobKey===o.jobKey&&v.lane===o.lane&&v.status==="passed"));
export function ciSelected(p,id){const records=Object.values(p.ciMonitor?.current||{});return records.filter(o=>o.route?.issueId===id&&actionable(o,records))}

export function ciReport(s,p,x,grant,now,uuid){
 const common=["type","projectId","reportId","observedAt","record"];exact(x,common);
 if(p.status==="shelved"||p.shelfRequested||p.identity?.provider!=="github")fail("CI monitoring requires enabled unshelved GitHub source",403);
 if(!utc(x.observedAt,now,60000))fail("Fresh independently verified CI observation required");
 if(x.type==="ci.due"){if(x.record!==undefined)fail("Due query is read-only",400);return {readOnly:true,receipt:{monitoring:ciMonitoring(p,now),executionPermit:false}}}
 const m=p.ciMonitor??={current:Object.create(null),historical:[],health:null};
 if(x.type==="ci.health"){
   const z=x.record;exact(z,["status","reason","evidenceUrl"]);
   if(!["available","unavailable"].includes(z.status)||!short(z.reason,300))fail("Monitoring availability must be explicit",400);
   if(m.health&&Date.parse(x.observedAt)<=Date.parse(m.health.observedAt))return {readOnly:true,receipt:{stale:true,executionPermit:false}};
   m.health={status:z.status,reason:z.reason,evidenceUrl:url(z.evidenceUrl),observedAt:x.observedAt,reporterId:grant.id};
   return {event:{summary:"CI monitoring availability: "+z.reason,context:{status:z.status,evidenceUrl:m.health.evidenceUrl}},receipt:{monitoring:ciMonitoring(p,now),executionPermit:false}};
 }
 const z=x.record;exact(z,["repositoryId","ref","head","tree","currentHead","currentTree","workflowId","runId","runNumber","attempt","jobId","jobKey","runnerKind","lane","state","conclusion","executed","noRunnerConfirmed","providerRequired","providerCheckVerified","sourceEvidenceUrl","evidenceUrl","prUrl","summary"]);
 if(z.repositoryId!==p.identity.externalId||!sha(z.head)||!sha(z.tree)||!sha(z.currentHead)||!sha(z.currentTree)||!id(z.workflowId)||!id(z.runId)||!num(z.runNumber)||!num(z.attempt)||!id(z.jobId)||!id(z.jobKey)||!CI_LANES.includes(z.lane)||typeof z.ref!=="string"||!/^refs\/(heads|pull)\/[A-Za-z0-9._/-]{1,144}$/.test(z.ref)||z.ref.includes("..")||!["github","local"].includes(z.runnerKind)||!["queued","running","completed"].includes(z.state)||typeof z.executed!=="boolean"||typeof z.noRunnerConfirmed!=="boolean"||typeof z.providerRequired!=="boolean"||typeof z.providerCheckVerified!=="boolean"||!short(z.summary,500))fail("Invalid exact repository/ref/run/attempt/job observation",400);
 if(z.state==="completed"?!["success","failure","cancelled","skipped","neutral","timed_out","action_required","unknown"].includes(z.conclusion):z.conclusion!==null)fail("Invalid CI terminal state",400);
 if(z.noRunnerConfirmed&&(z.executed||z.state!=="completed"||z.conclusion!=="cancelled")||z.providerCheckVerified&&z.runnerKind!=="github"||z.conclusion==="success"&&!z.executed)fail("Invalid runner execution claim",400);
 const repo=p.sourceUrl.replace(/\/$/,""),evidenceUrl=url(z.evidenceUrl),sourceEvidenceUrl=url(z.sourceEvidenceUrl),prUrl=z.prUrl===null?null:url(z.prUrl);
 if(sourceEvidenceUrl!==repo+"/commit/"+z.currentHead||prUrl&&!new RegExp("^"+repo.replace(/[.*+?^\${}()|[\]\\]/g,"\\$&")+"/pull/[1-9][0-9]*$").test(prUrl))fail("CI evidence outside registered provider source",403);
 if(z.runnerKind==="github"&&(!/^[1-9][0-9]*$/.test(z.runId)||!/^[1-9][0-9]*$/.test(z.jobId)||evidenceUrl!==repo+"/actions/runs/"+z.runId+"/job/"+z.jobId))fail("Exact GitHub run/job evidence URL required",403);
 if(z.runnerKind==="local"){const policy=effectiveCIPolicy(p),lane=z.lane==="standardLinux"?policy.standardLinux:policy.compatibility[z.lane];if(!lane.local||z.providerRequired||z.providerCheckVerified)fail("Local receipt cannot replace required provider status or unavailable route",403)}
 const o={...z,evidenceUrl,sourceEvidenceUrl,prUrl,key:slot(z),status:status(z),observedAt:x.observedAt,reporterId:grant.id};delete o.currentHead;delete o.currentTree;
 const previous=current(p,o),sameSource=z.head===z.currentHead&&z.tree===z.currentTree;
 const event=(summary,context={})=>({event:{summary,context:{status:o.status,evidenceUrl:o.evidenceUrl,...context}},receipt:{route:o.route??null,status:o.status,executionPermit:false,providerStatusWritten:false}});
 if(!sameSource){
  m.historical??=[];const k=[o.runId,o.attempt,o.jobId,o.state,o.conclusion,o.head,z.currentHead].join("|");
  if(m.historical.includes(k)||previous?.head===z.currentHead&&previous.resolvedFailure?.head===o.head&&previous.resolvedFailure.evidenceUrl===o.evidenceUrl)return {readOnly:true,receipt:{historical:true,duplicateObservation:true,executionPermit:false}};
  m.historical.push(k);if(m.historical.length>100)m.historical.shift();
  return {event:{summary:"Historical CI observation; current exact source differs",context:{status:"superseded",evidenceUrl:o.evidenceUrl,head:o.head,tree:o.tree,currentHead:z.currentHead}},receipt:{historical:true,executionPermit:false}}
 }
 if(previous){
  if(previous.head===o.head&&previous.tree===o.tree&&order(o,previous)<0)return {readOnly:true,receipt:{historical:true,executionPermit:false}};
  if(previous.head===o.head&&previous.tree===o.tree&&order(o,previous)===0){
   if(previous.runId!==o.runId||previous.jobId!==o.jobId)fail("Exact run/attempt/job identity changed");
   if(previous.state==="completed"&&(previous.status!==o.status||previous.conclusion!==o.conclusion||previous.executed!==o.executed))fail("Terminal CI observation is immutable");
   if(previous.status===o.status&&previous.state===o.state)return {readOnly:true,receipt:{duplicateObservation:true,route:previous.route,status:previous.status,executionPermit:false}};
  }
  if(previous.head!==o.head&&Date.parse(o.observedAt)<=Date.parse(previous.observedAt))return {readOnly:true,receipt:{historical:true,executionPermit:false}};
  // A pending attempt does not erase genuine prior failed evidence until verified success.
  if((previous.status==="failed"||previous.priorFailure)&&o.status==="pending")o.priorFailure=previous.priorFailure??{head:previous.head,tree:previous.tree,evidenceUrl:previous.evidenceUrl};
 }
 if(Object.keys(m.current).length>=80&&!previous)fail("CI observation capacity reached; monitor must reconcile retained records");
 o.route=route(s,p,o);
 if(o.status==="failed"&&o.route.kind==="unrelated"){
   const f={...o,key:[o.ref,o.head,o.workflowId,o.jobKey].join("|")};
   // stable draft dedup across repeated attempts and reporter retries.
   const d=createCIRemediationDraft(s,p,f,now,uuid);o.route={kind:d.id===p.queueControl?.activeIssueId&&d.approval?"selected":"draft",issueId:d.id};
 }
 if(previous?.route?.kind==="draft"&&o.status!=="failed"&&previous.head===o.head)o.route=previous.route;
 if((previous?.status==="failed"||previous?.priorFailure)&&o.status==="passed")o.resolvedFailure={...(previous.priorFailure??{head:previous.head,tree:previous.tree,evidenceUrl:previous.evidenceUrl}),byHead:o.head,byTree:o.tree};
 if(previous?.route?.kind==="draft"&&o.status==="passed"){const d=(s.issues||[]).find(i=>i.id===previous.route.issueId);if(d&&["draft","duplicate_pending","duplicate_match"].includes(d.status)&&!d.approval){d.status="superseded";d.updatedAt=now;d.feedback="Exact CI remediation verified; historical failure retained. "+o.evidenceUrl}}
 m.current[o.key]=o;m.health={status:"available",reason:"Fresh exact check observation; coverage is limited to reported checks",evidenceUrl:o.evidenceUrl,observedAt:x.observedAt,reporterId:grant.id};
 return event(o.status==="failed"?"Actual CI failure queued for "+(o.route.kind==="selected"?"retained issue remediation":o.route.kind==="draft"?"owner draft approval":"source reconciliation"):o.status==="passed"?"Exact CI check passed; historical failure retained":"CI check "+o.status,{head:o.head,tree:o.tree,runId:o.runId,attempt:o.attempt,jobId:o.jobId,issueId:o.route.issueId??null,...o.resolvedFailure?{resolvedFailure:o.resolvedFailure}:{}});
}
