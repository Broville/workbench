// Explicit machine-only agent workflow routes, not an owner-action passthrough.
import {APIError} from '../core/state.mjs';
import {pipelineAction,refreshPipelineSummary} from '../core/pipeline.mjs';
import {reconcileQuestions} from '../core/pm-review.mjs';
import {applyReport} from '../core/report.mjs';
import {actionSelectors,reportSelectors} from './store.mjs';
import {decodeRestJSON,projectBinding,tokenDigest} from './rest-identity.mjs';
export const AGENT_REPORT_TYPES=Object.freeze(["skill.version","progress","event","review.request","review.workshop","worker.lifecycle","issue.adopt","issue.adapter","issue.order","issue.batch","issue.plan","issue.auto_batch","issue.queue","issue.dependencies","issue.adopt_request","intake.split","issue.duplicate_check","issue.draft","pm.showcase","question.request","pm.merge_scope","pm.evidence_scope","pm.observe","question.observe","release.record","guide.inventory","guide.catalog","guide.capture","guide.release","guide.unavailable","guide.link","delivery.guide","delivery.practice","adapter.event","adapter.due","adapter.observe","ci.due","ci.health","ci.observe"]);
const fail=(m,status=400)=>{throw new APIError(m,status)};
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>keys.includes(k));
const key=v=>typeof v==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,99}$/.test(v);
const source=(before,p,{write=false,allowPendingShelf=false}={})=>{
 const current=before.projects.find(x=>x.id===p.id);
 if(!current||projectBinding(current)!==projectBinding(p))fail('Project source binding changed',403);
 if(write&&(current.status==='shelved'||current.shelfRequested&&!(allowPendingShelf&&['pause_requested','cancel_requested'].includes(current.worker?.phase))))fail('Project is shelved or pending suspension',403);
 return current;
};
export const restIntakeSourceId=async(g,p,id)=>'workbench:rest:'+await tokenDigest(JSON.stringify([g.principalId,p.id,id]));
const guard=(g,p,allowPendingShelf=false)=>({id:g.id,digest:g.digest,version:g.version,projectId:p.id,projectKey:projectBinding(p),allowPendingShelf});
const machine=(v,g)=>Object.assign(v,{reporterId:g.principalId,reporterLabel:g.reporterLabel,actorId:g.actorId,credentialId:g.id});
export async function workflowRead(store,g,p){
 if(!['read_only','full_agent'].includes(g.preset))fail('Workflow route outside legacy credential grant',403);
 const s=await store.readMutation([['projects',p.id],['projectPipeline',p.id],['projectStructured',p.id],['projectWorkstreams',p.id],['projectGuide',p.id]]);
 const current=source(s,p),project=Object.fromEntries(['id','name','description','status','identity','sourceUrl','queueControl','worker','workflowTeam','guideLink','guide','ciPolicy','shelfRequested','updatedAt'].filter(k=>current[k]!==undefined).map(k=>[k,current[k]]));
 return {revision:s.revision,project,...Object.fromEntries(['workstreams','intakes','issues','pmReviews','questions'].map(k=>[k,(s[k]??[]).filter(x=>x.projectId===p.id&&!x.orphanRemoval&&x.status!=='purged')]))};
}
export async function workflowIntake(request,store,g,p){
 if(g.preset!=='full_agent')fail('Full Agent Access required',403);
 const input=await decodeRestJSON(request),id=request.headers.get('idempotency-key');
 if(!key(id)||!exact(input,['text','artifactIds','scopes'])||typeof input.text!=='string'||!input.text.trim()||new TextEncoder().encode(input.text).length>11000||input.artifactIds!==undefined&&(!Array.isArray(input.artifactIds)||input.artifactIds.length>10))fail('Exact intake source and text required');
 const requestId=await restIntakeSourceId(g,p,id),sourceId=requestId.slice('workbench:'.length);
 const action={type:'intake.request',payload:{projectId:p.id,channel:'workbench',sourceId,text:input.text,artifactIds:input.artifactIds??[],...input.scopes!==undefined?{scopes:input.scopes}:{}}};
 const before=await store.readMutation(actionSelectors(action));source(before,p,{write:true});
 const prior=before.intakes?.find(x=>x.id===requestId);
 if(prior&&(prior.source?.authority!=='scoped-rest-agent'||prior.source?.reporterId!==g.principalId||prior.input?.purgeFenced))fail('Intake source unavailable or outside credential',409);
 const next=structuredClone(before),time=new Date().toISOString(),uuid=()=>crypto.randomUUID();
 // Use the same exact request reducer and its artifact, duplicate and approval
 // gates. Machine provenance is assigned before any event or state is committed.
 const result=pipelineAction(next,action.type,action.payload,time,uuid,{kind:'scoped-rest-agent',reporterId:g.principalId,actorId:g.actorId,credentialId:g.id});
 if(result.duplicate)return {value:{revision:before.revision,intake:prior,issues:(before.issues??[]).filter(i=>i.requestId===requestId&&i.status!=='purged')},status:200};
 const m=(request.headers.get('if-match')||'').match(/^"(0|[1-9]\d{0,14})"$/);if(!m)fail('Exact workspace revision If-Match required',428);if(Number(m[1])!==before.revision)fail('Workspace changed',409);
 const created=next.intakes.find(x=>x.id===requestId);if(!created||created.source.authority!=='scoped-rest-agent')fail('Machine intake provenance missing',409);
 const project=next.projects.find(x=>x.id===p.id);refreshPipelineSummary(next,project,time);reconcileQuestions(next,project,time);
 next.events.push(machine({id:uuid(),projectId:p.id,type:'api.intake.request',summary:g.reporterLabel+' proposed issue draft scope; owner approval still required',createdAt:time,evidenceUrl:'',...result.context},g));next.revision++;
 if(!await store.commit(before,next,{apiGrant:guard(g,p)}))fail('Workspace or credential changed; retry same key',409);
 return {value:{revision:next.revision,intake:created,issues:next.issues.filter(i=>i.requestId===requestId&&i.status!=='purged')},status:201};
}
export async function workflowReport(request,store,g,p,{coordinationReader}={}){
 if(g.preset!=='full_agent')fail('Full Agent Access required',403);
 const report=await decodeRestJSON(request);
 if(!report||report.projectId!==p.id||!AGENT_REPORT_TYPES.includes(report.type))fail('Report outside exact agent workflow scope',403);
 const grant={id:g.principalId,label:g.reporterLabel,actorId:g.actorId,credentialId:g.id,projects:[p.id],types:AGENT_REPORT_TYPES,workstreams:[]};
 const allowPendingShelf=report.type==='worker.lifecycle'&&['heartbeat','checkpoint','pause_ack','cancel_ack','success','failure'].includes(report.op);
 const before=await store.readMutation(reportSelectors(report,grant));source(before,p,{write:true,allowPendingShelf});
 grant.workstreams=(before.workstreams??[]).filter(w=>w.projectId===p.id&&!w.orphanRemoval).map(w=>w.id);
 const applied=await applyReport(before,report,grant,{coordinationReader});
 if(applied.readOnly||applied.receipt.duplicate){const current=await store.readMutation([['projects',p.id]]);source(current,p,{write:true,allowPendingShelf});if(current.revision!==before.revision)fail('Workspace changed during report observation; retry exact report ID',409);return {value:applied.receipt,status:200};}
 // Keep distinct machine ownership ID for all reducer checks. Record the
 // human-on-behalf-of or named service actor separately, never as PM authority.
 for(const e of applied.state.events??[])if(!(before.events??[]).some(x=>x.id===e.id))machine(e,g);
 if(!await store.commit(before,applied.state,{apiGrant:guard(g,p,allowPendingShelf)}))fail('Workspace or credential changed; retry same report ID',409);
 return {value:applied.receipt,status:201};
}
