import {observeSupersession,cancelUnmaterialized} from "./request-supersession.mjs";
import {dependencyReadiness,validateDependencies} from "./issue-dependencies.mjs";
import {stampWorkflowSelection} from "./workflow-contract.mjs";
import {autoBatchEnabled,autoBatchProof} from "./auto-batch.mjs";
import {markDuplicatePending,checkDuplicate,requireDuplicateDraft,requireDuplicateCreate,requireUniqueLocalScope} from "./duplicate-check.mjs";
import {purgeDraft} from "./draft-purge.mjs";
import {observeCompletedRecovery,confirmCompletedRecovery,recordTerminalAlert} from "./terminal-recovery.mjs";
import {trackGuideCandidate} from "./delivery-guide.mjs";
import {invalidatePMForSource,requirePMClosure,qualifiedNoCodeReceipt,evidenceOnlyScope} from "./pm-review.mjs";
import {APIError} from "./state.mjs";
import {boundArtifacts} from "./workshop.mjs";
import {ciReport,ciSelected} from "./ci-monitor.mjs";
import {draftSummary} from "./owner-summary.mjs";
import {ownsRun,controlWorker} from "./lifecycle.mjs";
const fail=(message,status=400)=>{throw new APIError(message,status)};
const need=(v,n,max=2000)=>{if(typeof v!=="string"||!v.trim()||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v)||new TextEncoder().encode(v).length>max)fail("Invalid "+n);return v};
const key=(v,n)=>{v=need(v,n,100);if(!/^[a-z0-9][a-z0-9._:-]{0,99}$/i.test(v))fail("Invalid "+n);return v};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const exact=(v,n)=>{if(!Number.isSafeInteger(v)||v<0)fail("Invalid "+n);return v};
const allowed=(o,keys)=>{if(!o||typeof o!=="object"||Array.isArray(o)||Object.keys(o).some(k=>!keys.includes(k)))fail("Unsupported pipeline field")};
const https=(s,n)=>{s=need(s,n,2048);let u;try{u=new URL(s)}catch{fail("Invalid "+n)}if(u.protocol!=="https:"||u.username||u.password)fail(n+" must use HTTPS");return u.href};
const target=p=>({identity:structuredClone(p.identity),sourceUrl:p.sourceUrl});
const scopeCurrent=(p,i)=>same(target(p),i.target);
const root=(s,p)=>{let x=s.projects.find(x=>x.id===p.projectId);if(!x)fail("Project not found",404);return x};
const issue=(s,p)=>{let x=(s.issues||[]).find(x=>x.id===p.issueId&&x.projectId===p.projectId);if(!x)fail("Issue not found",404);return x};
const draftExact=(i,p)=>{if(i.draftRevision!==p.draftRevision)fail("Draft revision changed",409)};
const queue=p=>p.queueControl??=( {revision:0,autoImplementation:false,autoOrder:false,autoBatch:true,activeIssueId:null} );
const bump=p=>{queue(p).revision++;delete queue(p).recommendation};
export const ordered=(s,p)=>(s.issues||[]).filter(i=>i.projectId===p.id&&i.status==="open"&&i.queued).sort((a,b)=>a.position-b.position||a.id.localeCompare(b.id));
const exactQueue=(p,v)=>{if(queue(p).revision!==v)fail("Queue revision changed",409)};
const compatible=(p,i)=>i.status==="open"&&i.queued&&scopeCurrent(p,i)&&i.approval?.authority==="authenticated-instance-owner"&&i.approval?.draftRevision===i.draftRevision&&i.approval.title===i.title&&i.approval.body===i.body&&same(i.approval.ownerSummary??null,i.ownerSummary??null)&&same(i.approval.target,i.target)&&i.external?.state==="open";
function fillPending(s,p){for(const i of (s.issues||[]).filter(i=>i.projectId===p.id&&i.queuePending&&scopeCurrent(p,i)&&i.status==="open").sort((a,b)=>a.createdAt.localeCompare(b.createdAt)||a.id.localeCompare(b.id))){if(!enqueue(s,p,i))break}}
function select(s,p,i,now,reason){
 if(p.status==="shelved"||p.shelfRequested||queue(p).activeIssueId||ownsRun(p.worker))fail("Project cannot select another root",409);
 if(!compatible(p,i))fail("Issue not eligible for selection",409);
 const readiness=dependencyReadiness(s,i);if(!readiness.ready)fail(readiness.reason,409);
 stampWorkflowSelection(p,i,now);i.queued=false;i.selectedAt=now;const workstreamId="issue:"+i.id;i.selection={reason,observedAt:now,taskId:i.id,workstreamId};
 s.workstreams??=[];const stream=s.workstreams.find(w=>w.id===workstreamId);const row={id:workstreamId,projectId:p.id,title:i.title,status:"queued",nextStep:"Selected issue; awaiting actual worker start",updatedAt:now,evidenceUrl:i.external?.url??""};if(stream)Object.assign(stream,row);else s.workstreams.push(row);
 queue(p).activeIssueId=i.id;queue(p).activeWorkstreamId=workstreamId;delete queue(p).selectedRelease;bump(p);fillPending(s,p);
}
export function autoSelect(s,p,now){
 const q=queue(p);
 if(!q.autoImplementation||q.activeIssueId||p.status==="shelved"||p.shelfRequested||ownsRun(p.worker))return;
 if(q.plannedBlocked){const prior=planLookup(p,q.plannedBlocked.planId);if(!prior||!planStatus(s,p,prior)){delete q.plannedBlocked;bump(p)}}
 const eligible=ordered(s,p).find(i=>dispatchable(s,p,i));if(eligible)selectQueued(s,p,eligible,now,"automatic");else{const blocked=(q.plannedBatches||[]).find(b=>planStatus(s,p,b));if(blocked&&!q.plannedBlocked){q.plannedBlocked={planId:blocked.id,reason:planStatus(s,p,blocked),observedAt:now};bump(p)}}
}
export function reconsiderDependencies(s,projectId,closedIssueId,now,uuid){
 for(const p of s.projects||[]){if(p.id===projectId||!p.queueControl)continue;
  if(!(s.issues||[]).some(i=>i.projectId===p.id&&i.status==="open"&&(i.dependencies??[]).some(r=>r.projectId===projectId&&r.issueId===closedIssueId)))continue;
  const before=p.queueControl.activeIssueId;autoSelect(s,p,now);
  if(before!==p.queueControl.activeIssueId){p.queueControl.queuedCount=(s.issues||[]).filter(i=>i.projectId===p.id&&i.status==="open"&&i.queued).length;s.events.push({id:uuid(),projectId:p.id,type:"queue.dependency_ready",entityId:p.queueControl.activeIssueId,status:"queued",summary:"Verified prerequisite closure reconsidered existing owner automation; awaiting actual worker start",createdAt:now,evidenceUrl:"",prerequisite:{projectId,issueId:closedIssueId}})}
 }
}
function enqueue(s,p,i){
 if(i.status!=="open"||!scopeCurrent(p,i)||queue(p).activeIssueId===i.id||i.batchRootId)fail("Only an eligible open issue can enter queue",409);
 if(i.queued)return false;
 const rows=ordered(s,p);if(rows.length>=40){i.queuePending=true;return false;}
 delete i.queuePending;i.queued=true;i.position=(rows.at(-1)?.position??0)+1;bump(p);return true;
}
function reorder(s,p,ids){
 const rows=ordered(s,p),existing=rows.map(i=>i.id);
 if(!Array.isArray(ids)||ids.length!==existing.length||new Set(ids).size!==ids.length||ids.some(id=>!existing.includes(id)))fail("Order must contain every current queued issue exactly once",409);
 for(const plan of queue(p).plannedBatches||[]){
  const members=plan.issueIds.filter(id=>existing.includes(id)),indices=members.map(id=>ids.indexOf(id));
  if(indices.some((index,n)=>n&&index!==indices[n-1]+1))fail("Order planned batch as one complete group; preserve member order",409);
 }
 if(same(ids,existing))return false;
 ids.forEach((id,n)=>{rows.find(i=>i.id===id).position=n+1});bump(p);return true;
}
const previouslyStarted=(s,p,i)=>p.worker?.taskId===i.id||(s.workstreams||[]).some(w=>w.projectId===p.id&&w.id==="issue:"+i.id&&!!w.workerRun);
const machineUntouched=(s,p,i)=>!previouslyStarted(s,p,i)&&!i.deliveryPractice&&!i.workflowCoordination?.work&&!i.workflowCoordination?.stage&&!i.workflowCoordination?.release&&!i.external?.prUrl&&!i.pm&&!i.retirement&&!i.release;
const batchMemberEligible=(s,p,i,planId=null)=>!!i&&i.projectId===p.id&&i.status==="open"&&i.approval?.authority==="authenticated-instance-owner"&&i.approval.draftRevision===i.draftRevision&&i.approval.title===i.title&&i.approval.body===i.body&&same(i.approval.ownerSummary??null,i.ownerSummary??null)&&same(i.approval.target,i.target)&&i.external?.provider==="github"&&i.external.repositoryId===p.identity.externalId&&i.external.state==="open"&&!i.adoption&&!i.batchRootId&&(!i.plannedBatchId||i.plannedBatchId===planId)&&!i.pm&&!i.retirement&&!i.release&&!evidenceOnlyScope(i)&&scopeCurrent(p,i)&&!previouslyStarted(s,p,i);
const completePlan=(s,p,plan)=>{
 const all=plan.issueIds.map(id=>(s.issues||[]).find(i=>i.id===id));
 return all.every((i,n)=>batchMemberEligible(s,p,i,plan.id)&&i.queued&&i.plannedBatchId===plan.id&&i.draftRevision===plan.original[n].draftRevision&&i.external.externalId===plan.original[n].providerIssueId&&same(i.target,plan.target));
};
const planLookup=(p,id)=>(queue(p).plannedBatches||[]).find(b=>b.id===id);
function planEligibility(s,p,editing=null){return ordered(s,p).filter(i=>batchMemberEligible(s,p,i,editing)).map(i=>i.id)}
function planStatus(s,p,plan){if(!completePlan(s,p,plan))return "Planned batch member lost its exact approved source, eligibility or queue position; edit or split before dispatch.";for(const id of plan.issueIds){const r=dependencyReadiness(s,s.issues.find(i=>i.id===id));if(!r.ready)return r.reason}return null;}
const dispatchable=(s,p,i)=>i.plannedBatchId?!!planLookup(p,i.plannedBatchId)&&planLookup(p,i.plannedBatchId).issueIds[0]===i.id&&!planStatus(s,p,planLookup(p,i.plannedBatchId)):compatible(p,i)&&dependencyReadiness(s,i).ready;
export function batchAvailability(s,p){
 const q=p.queueControl??{},base={queueRevision:q.revision??0,eligibleIssueIds:[],available:false,splitAvailable:false,groupEligibleIssueIds:[],groupAvailable:false,plannedEligibleIssueIds:[],plannedAvailable:false,plannedBatches:[],reason:""},selected=(s.issues||[]).find(i=>i.projectId===p.id&&i.id===q.activeIssueId);
 if(p.identity?.provider!=="github"||p.status==="shelved"||p.shelfRequested||q.retiringIssueId)return {...base,reason:"Batching Unavailable For This Project"};
 base.plannedEligibleIssueIds=planEligibility(s,p);base.plannedAvailable=base.plannedEligibleIssueIds.length>=2;
 base.groupEligibleIssueIds=base.plannedEligibleIssueIds;base.groupAvailable=base.plannedAvailable;
 base.plannedBatches=(q.plannedBatches||[]).map(b=>({...b,eligibleIssueIds:planEligibility(s,p,b.id),blockedReason:planStatus(s,p,b)}));
 if(q.activeBatch)return {...base,splitAvailable:!ownsRun(p.worker)&&!!selected&&selected.status==="open"&&!selected.pm&&!previouslyStarted(s,p,selected),reason:"A Related Batch Is Already Selected"};
 if(ownsRun(p.worker)||q.activeIssueId&&!batchMemberEligible(s,p,selected))return {...base,reason:"Batching Available After The Current Issue Completes"};
 const ids=[...selected?[selected]:[],...ordered(s,p).filter(i=>batchMemberEligible(s,p,i))].map(i=>i.id);
 return {...base,groupEligibleIssueIds:ids,groupAvailable:ids.length>=2,available:ids.length>=2,eligibleIssueIds:ids,reason:ids.length>=2?"":"At Least Two Eligible Approved Issues Are Required"};
}
// A future plan is only queue intent. It grants no worker/provider execution.
// All original approvals and exact external identities are retained.
function editPlan(s,p,x,now,uuid,source,autoBatchEvidence=null){
 const q=queue(p);exactQueue(p,x.queueRevision);
 if(p.identity?.provider!=="github"||p.status==="shelved"||p.shelfRequested||q.retiringIssueId)fail("Planned batching unavailable for this project",409);
 const existing=x.planId?planLookup(p,x.planId):null;if(x.planId&&!existing)fail("Planned batch changed or no longer exists",409);
 const ids=x.issueIds;if(!Array.isArray(ids)||ids.length<2||ids.length>20||new Set(ids).size!==ids.length)fail("Choose 2–20 unique eligible planned issues");
 const eligible=planEligibility(s,p,existing?.id??null);if(ids.some(id=>!eligible.includes(id)))fail("Choose only exact approved eligible queued issues not in another batch",409);
 if(!same(ids,eligible.filter(id=>ids.includes(id))))fail("Preserve queue member order",409);
 const reason=need(x.reason,"compatibility and dependency reason",1200), all=ids.map(id=>s.issues.find(i=>i.id===id)),id=existing?.id??uuid();
 const original=all.map(i=>({issueId:i.id,position:i.position,draftRevision:i.draftRevision,providerIssueId:i.external.externalId}));
 for(const i of s.issues)if(i.projectId===p.id&&i.plannedBatchId===id)delete i.plannedBatchId;
 for(const i of all)i.plannedBatchId=id;
 const plan={id,issueIds:[...ids],original,reason,target:target(p),source,...autoBatchEvidence?{autoBatchEvidence}:{},createdAt:existing?.createdAt??now,updatedAt:now};
 q.plannedBatches=[...(q.plannedBatches||[]).filter(b=>b.id!==id),plan];
 // Compact group is indivisible in ordering; unrelated relative order is unchanged.
 const rows=ordered(s,p),at=rows.findIndex(i=>ids.includes(i.id)),before=rows.slice(0,at).filter(i=>!ids.includes(i.id)),after=rows.slice(at).filter(i=>!ids.includes(i.id));
 [...before,...all,...after].forEach((i,n)=>i.position=n+1);
 delete q.plannedBlocked;bump(p);autoSelect(s,p,now);
 return {event:record(p,null,"Future planned batch saved; exact current worker unchanged",{planId:id,batchIssueIds:ids}),plan};
}
// One owner-facing operation: include the untouched selected root explicitly,
// or persist a future group without preempting the current root.
function groupBatch(s,p,x,now,uuid){
 const q=queue(p);exactQueue(p,x.queueRevision);
 const v=batchAvailability(s,p),ids=x.issueIds;
 if(!v.groupAvailable)fail("At least two eligible approved issues are required",409);
 if(!Array.isArray(ids)||ids.length<2||ids.length>20||new Set(ids).size!==ids.length)fail("Choose 2–20 unique approved related issues");
 if(ids.some(id=>!v.groupEligibleIssueIds.includes(id))||!same(ids,v.groupEligibleIssueIds.filter(id=>ids.includes(id))))fail("Choose exact eligible members in queue order",409);
 if(q.activeIssueId&&ids.includes(q.activeIssueId))return selectBatch(s,p,x,now,"owner");
 return editPlan(s,p,x,now,uuid,"owner").event;
}
function splitPlan(s,p,x,now){
 const q=queue(p);exactQueue(p,x.queueRevision);const plan=planLookup(p,x.planId);if(!plan)fail("Planned batch no longer exists",409);
 for(const i of s.issues)if(i.projectId===p.id&&i.plannedBatchId===plan.id)delete i.plannedBatchId;
 q.plannedBatches=q.plannedBatches.filter(b=>b.id!==plan.id);delete q.plannedBlocked;bump(p);autoSelect(s,p,now);
 return record(p,null,"Future planned batch split; individual approvals preserved",{planId:plan.id,batchIssueIds:plan.issueIds});
}
function selectQueued(s,p,i,now,source){
 const q=queue(p),plan=i.plannedBatchId?planLookup(p,i.plannedBatchId):null;
 if(!i.plannedBatchId){const first=ordered(s,p).find(v=>dispatchable(s,p,v));if(source==="manual"&&first?.plannedBatchId&&first.id!==i.id)fail("Move or split the first planned batch before starting later work",409);return select(s,p,i,now,source);}
 if(q.activeIssueId||ownsRun(p.worker)||p.status==="shelved"||p.shelfRequested)fail("Current active root must finish before planned dispatch",409);
 const reason=!plan?"Planned batch identity missing; reconcile before dispatch":planStatus(s,p,plan);
 if(reason){if(q.plannedBlocked?.planId!==i.plannedBatchId||q.plannedBlocked.reason!==reason){q.plannedBlocked={planId:i.plannedBatchId,reason,observedAt:now};bump(p);}if(source==="manual")fail(reason,409);return;}
 const first=ordered(s,p).find(v=>dispatchable(s,p,v));
 if(i.id!==plan.issueIds[0]||first?.id!==i.id)fail("Only the first eligible member may dispatch the complete planned batch",409);
 const all=plan.issueIds.map(id=>s.issues.find(v=>v.id===id));
 q.plannedBatches=q.plannedBatches.filter(b=>b.id!==plan.id);delete q.plannedBlocked;
 for(const member of all)delete member.plannedBatchId;
 select(s,p,i,now,source+" planned batch");
 for(const member of all.slice(1)){if(i.workflow)stampWorkflowSelection(p,member,now);member.queued=false;member.batchRootId=i.id;member.updatedAt=now}
 q.activeBatch={id:i.id,rootIssueId:i.id,issueIds:[...plan.issueIds],original:plan.original,reason:plan.reason,source:plan.source,...plan.autoBatchEvidence?{autoBatchEvidence:plan.autoBatchEvidence}:{},selectedAt:now,plannedBatchId:plan.id,plannedAt:plan.createdAt};
 bump(p);fillPending(s,p);
}
function selectBatch(s,p,x,now,source){
 const q=queue(p);exactQueue(p,x.queueRevision);
 const availability=batchAvailability(s,p);
 if(!availability.available)fail(availability.reason,409);
 const ids=x.issueIds;if(!Array.isArray(ids)||ids.length<2||ids.length>20||new Set(ids).size!==ids.length)fail("Choose 2–20 unique approved related issues");
 if(ids.some(id=>!availability.eligibleIssueIds.includes(id)))fail("Batch must contain only exact approved compatible same-project GitHub issues",409);
 if(!same(ids,availability.eligibleIssueIds.filter(id=>ids.includes(id))))fail("Preserve current owner queue order",409);
 const all=ids.map(id=>s.issues.find(i=>i.id===id&&i.projectId===p.id)),rootIssue=all[0],reason=need(x.reason,"compatibility and dependency reason",1200);
 for(const i of all){const r=dependencyReadiness(s,i);if(!r.ready)fail(r.reason,409)}
 const original=all.map(i=>({issueId:i.id,position:i.position??0,draftRevision:i.draftRevision,providerIssueId:i.external.externalId}));
 // An explicitly checked group determines its primary. Only an untouched selected
 // issue can return to the queue, in the same transaction; no hidden member or
 // dispatch of an unapproved/previously started root.
 if(q.activeIssueId&&q.activeIssueId!==rootIssue.id){
  if(source!=="owner")fail("Agent batch cannot preempt an existing selection",409);
  const old=s.issues.find(i=>i.id===q.activeIssueId);if(!batchMemberEligible(s,p,old))fail("Selected issue is no longer eligible for requeue",409);
  old.queued=true;old.updatedAt=now;delete old.selectedAt;delete old.selection;
  const stream=(s.workstreams||[]).find(w=>w.id==="issue:"+old.id&&w.projectId===p.id);if(stream){stream.status="queued";stream.nextStep="Requeued before worker start by explicit owner batch selection";stream.updatedAt=now;}
  q.activeIssueId=null;delete q.activeWorkstreamId;delete q.selectedRelease;
  ordered(s,p).forEach((i,n)=>i.position=n+1);
 }
 if(!q.activeIssueId)select(s,p,rootIssue,now,source+" batch");
 const members=all.slice(1);for(const i of members){if(rootIssue.workflow)stampWorkflowSelection(p,i,now);i.queued=false;i.batchRootId=rootIssue.id;i.updatedAt=now;}
 q.activeBatch={id:rootIssue.id,rootIssueId:rootIssue.id,issueIds:ids,original,reason,source,selectedAt:now};bump(p);fillPending(s,p);
 return record(p,rootIssue,"Related issue batch selected with one worker root",{batchIssueIds:ids});
}
function splitBatch(s,p,x,now){
 const q=queue(p);exactQueue(p,x.queueRevision);const b=q.activeBatch;if(!b||!Array.isArray(x.issueIds)||!x.issueIds.length||x.issueIds.includes(b.rootIssueId)||new Set(x.issueIds).size!==x.issueIds.length||x.issueIds.some(id=>!b.issueIds.includes(id)))fail("Choose only batch companions to requeue",409);
 const rootIssue=s.issues.find(i=>i.id===b.rootIssueId);if(ownsRun(p.worker)||rootIssue?.pm||!rootIssue||rootIssue.status!=="open"||previouslyStarted(s,p,rootIssue))fail("Cannot split an active worker or reviewed batch",409);
 const rows=ordered(s,p);const released=x.issueIds.map(id=>s.issues.find(i=>i.id===id&&i.batchRootId===b.rootIssueId));if(released.some(i=>!i||i.status!=="open")||rows.length+released.length>40)fail("Batch split requires eligible open items and queue capacity",409);
 for(const i of released){delete i.batchRootId;i.queued=true;i.updatedAt=now;}
 // Restore companions at their recorded places and leave other queue order intact.
 const next=[...rows,...released].sort((a,z)=>(b.original.find(o=>o.issueId===a.id)?.position??a.position)-(b.original.find(o=>o.issueId===z.id)?.position??z.position));next.forEach((i,n)=>i.position=n+1);
 b.issueIds=b.issueIds.filter(id=>!x.issueIds.includes(id));if(b.issueIds.length===1)delete q.activeBatch;
 bump(p);return record(p,rootIssue,"Batch companions requeued; original root retained",{releasedIssueIds:x.issueIds});
}
function draft(title,body,summary){if(/<!--\s*workbench-request:/i.test(String(title)+String(body)))fail("Draft must not contain provider receipt markers");const d={title:need(title,"draft title",160),body:need(body,"draft body",12000)};if(summary!==undefined){draftSummary(d.body,summary,1);d.ownerSummary=summary;}return d}
function initialDraft(raw){
 const source=raw.trim(),lines=source.split(/\r?\n/),first=lines[0],heading=first.match(/^#{1,6}\s+(.+)$/),title=(heading?.[1]??first.replace(/^[-*\s]+/,"")).slice(0,160)||"New issue";
 const fenced=lines.reduce((result,line)=>{if(/^\s*(?:`{3,}|~{3,})/.test(line)){result.inside=!result.inside;return result}if(!result.inside&&/^\s*#{1,6}\s+acceptance(?: criteria)?\s*#*\s*$/i.test(line))result.criteria=true;return result},{inside:false,criteria:false});
 const structured=lines.slice(1).some(l=>/^#{1,6}\s+/.test(l)),body=heading&&lines.length>1&&!/^(goal|scope|requested scope|current behavior|observed behavior|acceptance(?: criteria)?)$/i.test(title)?lines.slice(1).join("\n").trim():source;
 const content=structured||/^#{1,6}\s+/.test(body)?body:"## Requested Scope\n"+body;
 return draft(title,content+(fenced.criteria?"":"\n\n## Acceptance Criteria\n- [ ] Verify the requested behavior and preserve unrelated behavior.\n- [ ] Provide test evidence before PM Testing."));
}
function proposalList(raw,scopes){
 if(scopes!==undefined){if(!Array.isArray(scopes)||scopes.length<1||scopes.length>8)fail("Provide 1–8 distinct draft scopes");return scopes.map(x=>{allowed(x,["title","body","ownerSummary"]);return draft(x.title,x.body,x.ownerSummary)})}
 const lines=raw.trim().split(/\r?\n/).filter(x=>x.trim());
 if(lines.length>=2&&lines.length<=8&&lines.every(x=>/^\s*[-*]\s+/.test(x)))return lines.map(x=>initialDraft(x.replace(/^\s*[-*]\s+/,"")));
 return [initialDraft(raw)];
}
function makeIssue(s,p,request,d,now,uuid){
 const i={id:uuid(),projectId:p.id,requestId:request.id,target:target(p),draftRevision:1,title:d.title,body:d.body,status:"draft",queued:false,pmRequired:true,createdAt:now,updatedAt:now};const summary=draftSummary(i.body,d.ownerSummary,1);if(summary)i.ownerSummary=summary;markDuplicatePending(p,i);s.issues.push(i);return i;
}
// An attributed CI finding is an unapproved intake, never an owner request or a provider creation permit.
export function createCIRemediationDraft(s,p,f,now,uuid){
 const sourceId="ci:"+p.id+":"+f.key,id=sourceId;
 s.intakes??=[];s.issues??=[];
 const prior=s.intakes.find(x=>x.id===id);if(prior)return s.issues.find(x=>x.requestId===id);
 const title=("Remediate CI Failure: "+f.jobKey+" ("+f.ref+")").slice(0,150);
 const body="## Goal\nResolve the genuine failed check without retries or unrelated scope.\n\n## Verified Observation\nRepository: "+p.sourceUrl+"\nRef: "+f.ref+"\nHead: "+f.head+"\nTree: "+f.tree+"\nWorkflow/run/attempt/job: "+f.workflowId+"/"+f.runId+"/"+f.attempt+"/"+f.jobId+"\nEvidence: "+f.evidenceUrl+"\nObserved problem: "+f.summary+"\n\n## Required Behavior\nDiagnose the exact failure, repair the cause, verify only affected checks with independently qualified evidence, and preserve unrelated projects and approval gates.\n\n## Acceptance Criteria\n- [ ] Root cause and candidate are independently verified.\n- [ ] Correct required checks pass for the exact current revision.\n- [ ] Preserve the historical failure and show verified remediation or exact supersession.\n- [ ] No provider write before owner draft approval.";
 const d=draft(title,body),req={id,projectId:p.id,source:{channel:"ci",sourceId,authority:"scoped-ci-monitor",receivedAt:now},input:{text:body,artifactIds:[]},createdAt:now};
 s.intakes.push(req);return makeIssue(s,p,req,d,now,uuid);
}
const record=(p,i,summary,extra={})=>({projectId:p.id,summary,context:{entityId:i?.id??p.id,title:i?.title??p.name,status:i?.status??"reported",...extra}});
function requireIdentity(p){if(!p.identity)fail("Register a stable provider identity first",409)}
export function isPipelineAction(type){return typeof type==="string"&&["issue.adopt_request","intake.agree","intake.request","intake.split","issue.revise","issue.feedback","issue.approve","queue.settings","queue.add","queue.remove","queue.order","queue.start","queue.auto","queue.batch_group","queue.batch_select","queue.batch_split","queue.plan_save","queue.plan_split","queue.prioritize_adopted","issue.local_close","issue.retire","issue.reconcile_completed","issue.delete_draft","issue.cancel_unmaterialized"].includes(type)}
export function pipelineAction(s,type,payload,now,uuid,machine=null){
 if(machine&&(!["intake.request","intake.split","issue.adopt_request"].includes(type)||machine.kind!=="scoped-rest-agent"||typeof machine.reporterId!=="string"||typeof machine.actorId!=="string"||typeof machine.credentialId!=="string"))fail("Invalid internal machine intake scope",403);
 const p=root(s,payload);requireIdentity(p);s.intakes??=[];s.issues??=[];
 const x=payload;
 if(type==="issue.adopt_request"){
  allowed(x,["projectId","number","handoffUrl","handoffNote","confirmStopped"]);
  requireAdoptionAllowed(s,p);if(p.identity.provider!=="github"||!Number.isSafeInteger(x.number)||x.number<1||x.confirmStopped!==true)fail("Existing GitHub issue and stopped prior dispatch required",409);
  const handoffUrl=https(x.handoffUrl,"handoff evidence URL"),handoffNote=need(x.handoffNote,"handoff note",1200),number=x.number;
  const old=s.issues.find(i=>i.projectId===p.id&&(i.adoption?.number===number||i.external?.number===number));
  if(old)fail("Existing issue identity already registered or adoption requested",409);
  const sourceId="adopt-"+p.id+"-"+number,id="workbench:"+sourceId;
  if(s.intakes.some(r=>r.id===id))fail("Adoption request already recorded",409);
  const raw="Adopt existing GitHub issue #"+number+"; prior dispatch stopped. "+handoffNote;
  const r={id,projectId:p.id,source:{channel:"workbench",sourceId,authority:machine?"scoped-rest-agent":"authenticated-instance-owner",receivedAt:now,...machine?{reporterId:machine.reporterId,actorId:machine.actorId,credentialId:machine.credentialId}:{}},input:{text:raw,artifactIds:[]},createdAt:now};s.intakes.push(r);
  const i=makeIssue(s,p,r,{title:"Adopt GitHub Issue #"+number,body:raw},now,uuid);i.status="adoption_pending";i.legacyReconcileOnly=true;delete i.duplicatePreflight;i.adoption={number,handoffUrl,handoffNote,requestedAt:now,priorDispatchStopped:true};queue(p);
  return record(p,i,"Receipt-only adoption requested; awaiting scoped source observation",{status:"verification_pending",evidenceUrl:handoffUrl});
 }
 if(type==="intake.request"||type==="intake.agree"){
  const agreementOnly=type==="intake.agree";
  allowed(x,agreementOnly?["projectId","channel","sourceId","text","artifactIds"]:["projectId","channel","sourceId","text","artifactIds","scopes","legacyMarker"]);
  const channel=x.channel;if(!["chat","voice","workbench","capture","workshop"].includes(channel))fail("Invalid owner source channel");
  const id=channel+":"+key(x.sourceId,"source receipt ID"),raw=need(x.text,"request text",11000);
  if(channel==="capture"){const c=s.captures.find(c=>c.id===x.sourceId);if(!c||c.noteStatus==="deleted"||c.text!==raw||(c.projectId&&c.projectId!==p.id))fail("Capture source receipt does not match retained note",409)}
  if(channel==="workshop"){const m=(s.workshopMessages||[]).find(m=>m.id===x.sourceId);if(!m||m.role!=="owner"||m.projectId!==p.id||m.text!==raw)fail("Workshop source must match an exact retained owner message",409);}
  const previous=s.intakes.find(r=>r.id===id);if(previous?.input?.purgeFenced){if(previous.projectId!==p.id)fail("Source receipt already bound",409);return {duplicate:true}}
  const refs=boundArtifacts(s,x.artifactIds??[],{projectId:p.id,kind:"request",sourceId:id},{legacy:true});
  if(agreementOnly){
   const input={projectId:p.id,channel,sourceId:x.sourceId,text:raw,artifactIds:refs};
   if(previous){const prior=Object.fromEntries(Object.keys(input).map(k=>[k,previous.input[k]]));if(!previous.agreement||!same(prior,input))fail("Source receipt reused with changed scope or content",409);return {duplicate:true}}
   s.intakes.push({id,projectId:p.id,source:{channel,sourceId:x.sourceId,authority:"authenticated-instance-owner",receivedAt:now},input,agreement:{status:"agreed",authority:"authenticated-instance-owner",agreedAt:now},createdAt:now});
   return record(p,null,"Owner agreement recorded; no issue draft or execution started",{entityId:id,status:"recorded"});
  }
  const proposals=proposalList(raw,x.scopes);if(new TextEncoder().encode(JSON.stringify(proposals)).length>16000)fail("Draft scope set too large");
  const legacyMarker=x.legacyMarker??null;
  if(legacyMarker!==null&&(typeof legacyMarker!=="string"||!/^<!-- workbench-request:[a-zA-Z0-9][a-zA-Z0-9._:-]{0,99} -->$/.test(legacyMarker)||proposals.length!==1||["local","site"].includes(p.identity.provider)))fail("Legacy reconciliation requires one exact provider marker and scope");
  const input={projectId:p.id,channel,sourceId:x.sourceId,text:raw,artifactIds:refs,proposals,...legacyMarker?{legacyMarker}:{}};
  let r;
  if(previous?.agreement?.status==="agreed"){
   const base=Object.fromEntries(Object.keys(previous.input).map(k=>[k,input[k]]));
   if(!same(previous.input,base)||legacyMarker)fail("Source receipt reused with changed scope or content",409);
   r=previous;r.input=input;r.agreement={...r.agreement,status:"refined",refinedAt:now};
  }else if(previous){if(!same(previous.input,input))fail("Source receipt reused with changed scope or content",409);return {duplicate:true}}
  else r={id,projectId:p.id,source:{channel,sourceId:x.sourceId,authority:machine?"scoped-rest-agent":"authenticated-instance-owner",receivedAt:now,...machine?{reporterId:machine.reporterId,actorId:machine.actorId,credentialId:machine.credentialId}:{}},input,createdAt:now};
  if(legacyMarker&&s.issues.some(i=>i.projectId===p.id&&marker(i)===legacyMarker))fail("Legacy issue marker already bound",409);
  if(!previous)s.intakes.push(r);for(const d of proposals){const i=makeIssue(s,p,r,d,now,uuid);if(legacyMarker){i.legacyMarker=legacyMarker;i.legacyReconcileOnly=true;i.status="draft";delete i.duplicatePreflight;}}
  queue(p);return record(p,null,"Owner request captured; "+proposals.length+(p.identity.provider==="github"&&!legacyMarker?" provisional scope(s) awaiting repository duplicate check":" draft(s) awaiting Issue Draft Approval"),{entityId:r.id,status:"pending"});
 }
 if(type==="queue.batch_group"){allowed(x,["projectId","queueRevision","issueIds","reason"]);return groupBatch(s,p,x,now,uuid)}
 if(type==="queue.batch_select"){allowed(x,["projectId","queueRevision","issueIds","reason"]);return selectBatch(s,p,x,now,"owner") }
 if(type==="queue.batch_split"){allowed(x,["projectId","queueRevision","issueIds"]);return splitBatch(s,p,x,now)}
 if(type==="queue.plan_save"){allowed(x,["projectId","queueRevision","planId","issueIds","reason"]);return editPlan(s,p,x,now,uuid,"owner").event}
 if(type==="queue.plan_split"){allowed(x,["projectId","queueRevision","planId"]);return splitPlan(s,p,x,now)}
 if(type==="queue.settings"){
  allowed(x,["projectId","queueRevision","autoImplementation","autoOrder","autoBatch"]);exactQueue(p,x.queueRevision);
  if(typeof x.autoImplementation!=="boolean"||typeof x.autoOrder!=="boolean"||x.autoBatch!==undefined&&typeof x.autoBatch!=="boolean")fail("Valid independent automation flags required");
  let q=queue(p),batch=x.autoBatch??autoBatchEnabled(q);if(q.autoImplementation===x.autoImplementation&&q.autoOrder===x.autoOrder&&autoBatchEnabled(q)===batch)return {duplicate:true};
  q.autoImplementation=x.autoImplementation;q.autoOrder=x.autoOrder;q.autoBatch=batch;bump(p);autoSelect(s,p,now);return record(p,null,"Queue automation settings updated");
 }
 if(type==="queue.order"){
  allowed(x,["projectId","queueRevision","issueIds"]);exactQueue(p,x.queueRevision);if(!reorder(s,p,x.issueIds))return {duplicate:true};return record(p,null,"Owner changed queue order");
 }
 if(type==="queue.auto"){
  allowed(x,["projectId","queueRevision"]);exactQueue(p,x.queueRevision);const before=queue(p).revision;autoSelect(s,p,now);return before===queue(p).revision?{duplicate:true}:record(p,null,"Eligible queue root automatically selected");
 }
 const i=issue(s,x);
 if(type==="issue.retire")return requestRetirement(s,p,i,x,now,uuid);
 if(type==="issue.cancel_unmaterialized"){
  allowed(x,["projectId","issueId","draftRevision","attemptId","lookupId","reason","confirmCancel"]);const r=cancelUnmaterialized(s,p,i,x,now);if(r.duplicate)return r;
  return record(p,i,"Owner canceled exact obsolete unmaterialized request; approval and attempt history retained",{status:"superseded",reason:r.decision.reason,supersession:structuredClone(r.decision),evidenceUrl:r.decision.lookup.evidenceUrl});
 }
 if(type==="issue.delete_draft"){
  allowed(x,["projectId","issueId","draftRevision","confirmDelete"]);draftExact(i,x);
  if(x.confirmDelete!==true)fail("Confirm permanent deletion of this exact unapproved draft",409);
  if(i.status==="purged")return {duplicate:true};
  purgeDraft(s,p,i,now);
  return record(p,i,"Deleted unapproved draft (content removed; replay identity retained)",{title:"Deleted Draft",status:"purged",draftPurged:true});
 }
 if(type==="issue.reconcile_completed"){
  if(s.issues.find(i=>i.id===x.issueId&&i.projectId===p.id)?.workflow?.coordinationRequired)fail("Coordinated work requires its exact verified provider closure; legacy completion reconciliation is not available",409);
  allowed(x,["projectId","issueId","queueRevision","draftRevision","candidate","sourceId","confirm"]);exactQueue(p,x.queueRevision);
  if(ciSelected(p,i.id).some(o=>o.providerRequired||o.status==="failed"||o.priorFailure))fail("Current required CI remediation remains unresolved",409);
  if((s.issues||[]).some(v=>v.id!==i.id&&v.manualRecovery?.decision?.priorApproval?.sourceId===x.sourceId))fail("Prior owner decision source is already bound",409);
  const ext=confirmCompletedRecovery(p,i,x,now);i.external=ext;i.status="closed";i.closedAt=ext.receipt.observedAt;i.updatedAt=now;i.queued=false;delete i.queuePending;
  queue(p).activeIssueId=null;delete queue(p).activeWorkstreamId;delete queue(p).selectedRelease;bump(p);fillPending(s,p);autoSelect(s,p,now);
  return record(p,i,"Authenticated reconciliation of prior manual PM and verified already-completed delivery; no merge or release repeated",{status:"closed",evidenceUrl:ext.receipt.evidenceUrl,manualRecovery:structuredClone(i.manualRecovery.decision)});
 }
 if(type==="queue.prioritize_adopted"){allowed(x,["projectId","issueId","queueRevision","evidenceUrl","confirmUntouched"]);return prioritizeAdoption(s,p,i,x,now)}
 if(type==="issue.local_close"){
  allowed(x,["projectId","issueId","queueRevision"]);exactQueue(p,x.queueRevision);
  if(i.retirement||!["local","site"].includes(p.identity.provider)||i.status!=="open"||!scopeCurrent(p,i)||queue(p).activeIssueId!==i.id||ownsRun(p.worker)||p.worker?.taskId!==i.id||p.worker?.phase!=="succeeded")fail("Local closure requires exact selected root and terminal success receipt",409);
  requirePMClosure(s,p,i);i.status="closed";i.closedAt=now;i.external.state="closed";i.external.receipt={observedAt:now,source:"local-terminal-receipt",marker:i.id,evidenceUrl:p.worker.terminal.evidenceUrl};i.updatedAt=now;
  queue(p).activeIssueId=null;delete queue(p).activeWorkstreamId;delete queue(p).selectedRelease;bump(p);autoSelect(s,p,now);return record(p,i,"Verified local root closed");
 }
 if(type==="intake.split"){
  allowed(x,["projectId","issueId","draftRevision","scopes"]);draftExact(i,x);
  if(!["draft","changes_requested","duplicate_pending"].includes(i.status)||!scopeCurrent(p,i)||i.legacyReconcileOnly)fail("Only an unapproved non-legacy current draft can split",409);
  const r=s.intakes.find(a=>a.id===i.requestId);if(!r)fail("Source receipt missing",409);
  const proposals=proposalList(r.input.text,x.scopes);if(proposals.length<2)fail("Split needs at least two scopes");
  i.status="superseded";i.updatedAt=now;for(const d of proposals)makeIssue(s,p,r,d,now,uuid);
  return record(p,i,"Draft split into "+proposals.length+" separately reviewable scopes");
 }
 if(type==="issue.revise"||type==="issue.feedback"||type==="issue.approve"){
  allowed(x,type==="issue.feedback"?["projectId","issueId","draftRevision","feedback","artifactIds"]:type==="issue.revise"?["projectId","issueId","draftRevision","title","body","artifactIds","ownerSummary"]:["projectId","issueId","draftRevision","title","body",...(i.adoption?["confirmHandoff"]:[])]);
  draftExact(i,x);if(!scopeCurrent(p,i))fail("Project source changed; new request required",409);
  if(!["draft","changes_requested","duplicate_pending"].includes(i.status))fail("Draft already decided or superseded",409);
  if(i.adoption){
   if(type==="issue.revise")fail("Adopted draft must be refreshed by independently observed provider receipt; no manual body rewrite",409);
   if(type==="issue.approve"){
    requireAdoptionAllowed(s,p);const a=i.adoption;
    if(i.status!=="draft"||x.confirmHandoff!==true||x.title!==i.title||x.body!==i.body||!a.external||!a.observedAt||Date.parse(now)-Date.parse(a.observedAt)>900000)fail("Fresh exact source observation and explicit no-overlap transfer approval required",409);
    if(s.issues.some(other=>other.id!==i.id&&other.external?.provider==="github"&&other.external.externalId===a.external.externalId))fail("Duplicate provider issue identity",409);
    i.approval={draftRevision:i.draftRevision,approvedAt:now,authority:"authenticated-instance-owner",title:i.title,body:i.body,target:i.target,receiptOnly:true,...i.ownerSummary?{ownerSummary:structuredClone(i.ownerSummary)}:{}};a.approvedAt=now;a.ownerConfirmedStopped=true;i.external=structuredClone(a.external);i.status="open";i.updatedAt=now;enqueue(s,p,i);autoSelect(s,p,now);
    return record(p,i,"Issue Draft Approval recorded; existing GitHub issue adopted, no creation permit",{evidenceUrl:a.external.receipt.evidenceUrl});
   }
  }
  if(type==="issue.feedback"){const prior={feedback:i.feedback??null,artifactIds:i.feedbackArtifacts??[]};i.feedback=need(x.feedback,"actionable feedback",4000);i.feedbackArtifacts=boundArtifacts(s,x.artifactIds??[],{projectId:p.id,kind:"issue_feedback",sourceId:i.id+":"+i.draftRevision});i.status="changes_requested";i.updatedAt=now;return record(p,i,"Draft changes requested",{nextStep:i.feedback,prior,artifactIds:i.feedbackArtifacts})}
  const d=draft(x.title,x.body,x.ownerSummary);
  if(type==="issue.revise"){const prior={title:i.title,body:i.body,draftRevision:i.draftRevision,ownerSummary:i.ownerSummary??null,feedback:i.feedback??null,feedbackArtifacts:i.feedbackArtifacts??[],draftArtifacts:i.draftArtifacts??[]};i.draftArtifacts=boundArtifacts(s,x.artifactIds??[],{projectId:p.id,kind:"issue_draft",sourceId:i.id+":"+i.draftRevision});i.title=d.title;i.body=d.body;i.status="draft";i.draftRevision++;markDuplicatePending(p,i);const summary=draftSummary(i.body,d.ownerSummary,i.draftRevision);if(summary)i.ownerSummary=summary;else delete i.ownerSummary;i.updatedAt=now;delete i.feedback;delete i.feedbackArtifacts;return record(p,i,"Draft revised; fresh approval required",{prior})}
  requireDuplicateDraft(p,i);if(i.status!=="draft"||i.title!==d.title||i.body!==d.body)fail("Approval must match exact presented draft",409);
  i.approval={draftRevision:i.draftRevision,approvedAt:now,authority:"authenticated-instance-owner",title:i.title,body:i.body,target:i.target,...i.ownerSummary?{ownerSummary:structuredClone(i.ownerSummary)}:{}};
  i.updatedAt=now;
  if(p.identity.provider==="local"||p.identity.provider==="site"){
   i.external={provider:p.identity.provider,externalId:i.id,state:"open",receipt:{observedAt:now,source:"local-materialization",marker:i.id}};
   i.status="open";enqueue(s,p,i);autoSelect(s,p,now);
  }else{i.status="approved";queue(p)}
  return record(p,i,"Issue Draft Approval recorded; "+(i.status==="open"?"local issue materialized":"awaiting exact provider adapter"));
 }
 if(["queue.add","queue.remove","queue.start"].includes(type)){
  allowed(x,["projectId","issueId","queueRevision"]);exactQueue(p,x.queueRevision);
  if(type==="queue.add"){if(i.queued)return {duplicate:true};if(!enqueue(s,p,i))fail("Queue full; unqueue an item first",409);autoSelect(s,p,now)}
  if(type==="queue.remove"){if(i.plannedBatchId)fail("Edit or split the whole planned batch before unqueueing a member",409);if(queue(p).activeIssueId===i.id)fail("Selected root cannot be unqueued; verified closure required",409);if(!i.queued)return {duplicate:true};i.queued=false;bump(p);fillPending(s,p)}
  if(type==="queue.start")selectQueued(s,p,i,now,"manual");
  return record(p,i,type==="queue.start"?"Root selected; awaiting actual worker start":type==="queue.add"?"Issue queued":"Issue unqueued");
 }
 fail("Unsupported pipeline action");
}
function fresh(at,now){if(typeof at!=="string"||!at.endsWith("Z")||!Number.isFinite(Date.parse(at))||Math.abs(Date.parse(at)-Date.parse(now))>60000)fail("Fresh verified source observation required",409)}
function requireAdoptionAllowed(s,p){if(p.status==="shelved"||p.shelfRequested)fail("Unshelve project before adopting existing issue",409);const id=p.queueControl?.activeIssueId;if(id&&!s.issues.some(i=>i.id===id&&i.projectId===p.id))fail("Reconcile inconsistent owned root before adoption",409)}
function prioritizeAdoption(s,p,i,x,now){
 const q=queue(p);exactQueue(p,x.queueRevision);requireAdoptionAllowed(s,p);
 const old=s.issues.find(v=>v.id===q.activeIssueId&&v.projectId===p.id),evidenceUrl=https(x.evidenceUrl,"owner priority evidence");
 if(x.confirmUntouched!==true||q.retiringIssueId||q.activeBatch||!old||old.id===i.id||old.status!=="open"||old.selection?.reason!=="automatic"||old.pm||p.worker?.taskId===old.id||ownsRun(p.worker)||!i.adoption?.ownerConfirmedStopped||i.plannedBatchId||!i.queued||i.status!=="open"||!scopeCurrent(p,i))fail("Only a verified adopted issue can replace an untouched automatically selected root; never preempt actual work",409);
 // Atomic selection change. Retain history, source and exact old queue priority.
 old.priorSelections=[...(old.priorSelections||[]),{...old.selection,requeuedAt:now,evidenceUrl}];delete old.selection;old.queued=true;
 const remaining=ordered(s,p).filter(v=>v.id!==old.id);old.position=0;[old,...remaining].forEach((v,n)=>v.position=n+1);
 const stream=s.workstreams.find(w=>w.id===q.activeWorkstreamId);if(stream){stream.status="paused";stream.nextStep="Untouched selected root returned to queue";stream.updatedAt=now;}
 q.activeIssueId=null;delete q.activeWorkstreamId;bump(p);select(s,p,i,now,"owner prioritized adoption");
 return record(p,i,"Owner prioritized verified adoption; untouched automatic root safely requeued",{priorRootId:old.id,evidenceUrl});
}
const marker=i=>i.adoption?i.adoption.marker??null:i.legacyMarker??"<!-- workbench-request:"+i.id+" -->";
function approvedBody(i){return i.adoption?i.approval.body:i.approval.body+"\n\n"+marker(i)}
function externalIdentity(p,i,r,now){
 allowed(r,["provider","repositoryId","externalId","number","url","state","title","body","marker","observedAt","evidenceUrl","prUrl","checksUrl","prNumber","prHead","prIssueId","checksHead","matches","noCode","stateReason"]);
 fresh(r.observedAt,now);
 if(r.provider!==p.identity.provider||r.repositoryId!==p.identity.externalId||(r.marker??null)!==marker(i)||r.title!==i.approval.title||r.body!==approvedBody(i)||r.matches!==1)fail("Provider receipt must match exactly one approved marker, target and body",409);
 const externalId=key(r.externalId,"provider issue ID");
 const url=https(r.url,"issue URL"),evidenceUrl=https(r.evidenceUrl,"receipt evidence URL");
 if(!["open","closed"].includes(r.state)||r.stateReason!==undefined&&(r.provider!=="github"||r.state!=="closed"||!["not_planned","completed","duplicate"].includes(r.stateReason)))fail("Invalid provider issue state");
 if(r.provider==="github"){
  if(!/^[1-9][0-9]{0,19}$/.test(externalId)||!Number.isSafeInteger(r.number)||r.number<1||url!==p.sourceUrl.replace(/\/$/,"")+"/issues/"+r.number)fail("Incorrect GitHub issue identity",409);
 }else if(r.number!==undefined)fail("Only GitHub receipts in this adapter contract use issue numbers");
 const links={};for(const k of ["prUrl","checksUrl"])if(r[k]){links[k]=https(r[k],k);if(r.provider==="github"&&!links[k].startsWith(p.sourceUrl.replace(/\/$/,"")+"/"))fail("Incorrect GitHub evidence target",409)}
 if(r.provider==="github"&&(r.prUrl||r.checksUrl)){
  const base=p.sourceUrl.replace(/\/$/,"");if(!Number.isSafeInteger(r.prNumber)||r.prNumber<1||r.prIssueId!==externalId||!(/^[0-9a-f]{40}$/.test(r.prHead||""))||links.prUrl!==base+"/pull/"+r.prNumber)fail("PR evidence must identify exact linked root and head",409);
  if(r.checksUrl&&(r.checksHead!==r.prHead||!(links.checksUrl===base+"/pull/"+r.prNumber+"/checks"||links.checksUrl.startsWith(base+"/actions/runs/")||links.checksUrl===base+"/commit/"+r.prHead+"/checks")))fail("Checks must match exact linked PR head",409);
  links.prHead=r.prHead;
 }
 const noCode=qualifiedNoCodeReceipt(p,i,r);
 return {provider:r.provider,repositoryId:r.repositoryId,externalId,...noCode?{noCode}:{}, ...(r.number?{number:r.number}:{}),url,state:r.state,...r.stateReason?{stateReason:r.stateReason}:{},...links,receipt:{observedAt:r.observedAt,evidenceUrl,marker:r.marker,source:"scoped-provider-adapter"}};
}
function actualAdoption(s,p,i,r,priorWork,priorReview,priorChecks,now){
 const title=need(r.title,"canonical issue title",256),body=typeof r.body==="string"&&r.body===""?r.body:need(r.body,"canonical issue body",12000),markers=body.match(/<!-- workbench-request:[a-zA-Z0-9][a-zA-Z0-9._:-]{0,99} -->/g)||[];
 if(markers.length>1||(r.marker??null)!==(markers[0]??null))fail("Exact existing marker or explicit markerless receipt required",409);
 if((!r.prUrl&&(r.prHead||r.prNumber||r.prIssueId||r.checksHead||r.checksUrl))||(!r.checksUrl&&r.checksHead))fail("Incomplete designated PR/checks identity",409);
 if(r.number!==i.adoption.number||r.state!=="open"||r.provider!=="github")fail("Adoption must identify the exact requested open GitHub issue",409);
 const prospective={...i,adoption:{...i.adoption,marker:markers[0]??null},approval:{title,body}};
 const ext=externalIdentity(p,prospective,r,now);
 if(s.issues.some(o=>o.id!==i.id&&(o.external?.externalId===ext.externalId&&o.external?.provider==="github"||o.projectId===p.id&&o.adoption?.external?.externalId===ext.externalId)))fail("Duplicate provider issue identity",409);
 if(i.adoption.external&&(i.adoption.external.externalId!==ext.externalId||i.adoption.external.prUrl&&i.adoption.external.prUrl!==ext.prUrl))fail("Existing provider issue and designated PR identity cannot change",409);
 const checkProof=priorWork??null,review=priorReview??null;
 const checks=priorChecks??[];if(!Array.isArray(checks)||checks.length>12)fail("Invalid prior checks");
 for(const c of checks){allowed(c,["label","status","required","evidenceUrl","candidate"]);need(c.label,"prior check label",160);if(!["passed","failed","pending","skipped","not_applicable"].includes(c.status)||typeof c.required!=="boolean"||!ext.checksUrl||c.candidate!==ext.prHead)fail("Prior check must bind exact PR head",409);https(c.evidenceUrl,"prior check evidence URL");}
 if(new Set(checks.map(c=>c.label)).size!==checks.length)fail("Duplicate check labels",409);
 if(checkProof){allowed(checkProof,["status","candidate","summary","evidenceUrl"]);if(!["checkpointed","completed","none"].includes(checkProof.status))fail("Invalid prior work outcome");need(checkProof.summary,"prior work summary",1200);https(checkProof.evidenceUrl,"prior work evidence");if(checkProof.status==="completed"&&(!ext.prHead||!ext.checksUrl||checkProof.candidate!==ext.prHead||!checks.some(c=>c.required)||checks.some(c=>c.required&&c.status!=="passed")))fail("Prior terminal qualification must bind the exact current PR head and checks",409);if(checkProof.candidate!=null&&checkProof.candidate!==ext.prHead)fail("Prior work candidate mismatch",409);}
 if(review){allowed(review,["title","candidate","summary","evidenceUrl"]);need(review.title,"prior review title",160);need(review.summary,"prior review scope",3000);https(review.evidenceUrl,"prior review evidence");if(!ext.prHead||review.candidate!==ext.prHead||!ext.checksUrl)fail("Prior pending review must match exact designated PR/checks",409);}
 return {title,body,marker:markers[0]??null,external:ext,priorWork:checkProof,priorReview:review,priorChecks:checks};
}

// Owner decision is distinct from successful PM. The selected root stays
// fenced until an exact stopped worker and, for GitHub, actual not_planned
// state are observed. Only the first scoped open receipt reserves a write.
const retirementWorker=(p,i)=>{const w=p.worker;return w?.taskId===i.id?{taskId:w.taskId,runId:w.runId,generation:w.generation,phase:w.phase,checkpointId:w.checkpoint?.id??null}:null;};
const retirementWorkerMatches=(expected,provided)=>expected===null?provided===null:!!provided&&typeof provided==="object"&&!Array.isArray(provided)&&Object.keys(provided).length===Object.keys(expected).length&&Object.keys(expected).every(k=>provided[k]===expected[k]);
const retirementSource=e=>e?{provider:e.provider,repositoryId:e.repositoryId??null,externalId:e.externalId,number:e.number??null,url:e.url??null,prUrl:e.prUrl??null,prHead:e.prHead??null,checksUrl:e.checksUrl??null,noCode:e.noCode??null}:null;
function requestRetirement(s,p,i,x,now,uuid){
 allowed(x,["projectId","issueId","draftRevision","queueRevision","externalId","worker","reason","replacementIssueId","confirmRetirement"]);
 draftExact(i,x);exactQueue(p,x.queueRevision);
 const q=queue(p),w=p.worker,binding=retirementWorker(p,i);
 if(x.confirmRetirement!==true||i.status!=="open"||!i.approval||!i.external||!scopeCurrent(p,i)||q.activeIssueId!==i.id||q.activeBatch||i.batchRootId||i.retirement||q.retiringIssueId||p.status==="shelved"||p.shelfRequested||x.externalId!==i.external.externalId||!retirementWorkerMatches(binding,x.worker))fail("Retirement requires exact current selected root, source, worker and owner confirmation",409);
 if(ownsRun(w)&&(!binding||!w.checkpoint||w.phase==="cancel_requested"))fail("Retained worker needs an acknowledged checkpoint and unambiguous control state before retirement",409);
 const replacement=x.replacementIssueId? s.issues.find(v=>v.id===x.replacementIssueId&&v.projectId===p.id):null;
 if(x.replacementIssueId&&(!replacement||replacement.id===i.id||replacement.status!=="open"||!replacement.queued||!replacement.approval||!scopeCurrent(p,replacement)))fail("Replacement must be an exact approved queued issue in this project",409);
 const reason=need(x.reason,"retirement reason",1200);
 i.retirement={id:uuid(),status:"awaiting_stop",authority:"authenticated-instance-owner",approvedAt:now,reason,draftRevision:i.draftRevision,target:structuredClone(i.target),source:retirementSource(i.external),worker:binding?{...binding,lastSeq:w.lastSeq}:null,checkpoint:w?.taskId===i.id?structuredClone(w.checkpoint??null):null,replacement:replacement?{issueId:replacement.id,title:replacement.title,externalId:replacement.external?.externalId??null,url:replacement.external?.url??null}:null};
 q.retiringIssueId=i.id;bump(p);
 if(ownsRun(w)){controlWorker(p,{...binding,action:"cancel"},now,uuid);i.retirement.cancelControlId=w.control.id;}
 // Preserve exact historical reviews/decisions, but remove any pending
 // decision and merge authority from this now-unreleasable root.
 if(i.pm){const r=s.pmReviews?.find(r=>r.id===i.pm.id);if(r&&r.status!=="superseded"){r.priorStatus=r.status;r.status="superseded";r.supersededByRetirement=i.retirement.id;i.pm.status="superseded";}}
 i.updatedAt=now;return record(p,i,"Owner approved retirement; selected root retained until stopped and verified",{status:"retirement_pending",reason,retirementId:i.retirement.id});
}
function retirementCurrent(p,i,x){
 const q=queue(p),r=i.retirement;
 if(!r||r.authority!=="authenticated-instance-owner"||r.id!==x.retirementId||r.draftRevision!==x.draftRevision||r.draftRevision!==i.draftRevision||!same(r.target,i.target)||!scopeCurrent(p,i)||!same(r.source,retirementSource(i.external))||i.status!=="open"||q.activeIssueId!==i.id||q.retiringIssueId!==i.id||q.activeBatch||p.status==="shelved"||p.shelfRequested)fail("No current exact owner retirement scope",409);
 const w=p.worker;
 if(ownsRun(w))fail("Retained worker has not acknowledged a terminal stop",409);
 if(r.worker){if(!w||w.taskId!==i.id||w.runId!==r.worker.runId||w.generation!==r.worker.generation||!w.terminal||!["succeeded","failed","cancelled"].includes(w.phase)||w.terminal.outcome!==w.phase||w.terminal.seq!==w.lastSeq||w.lastSeq<r.worker.lastSeq||!w.terminal.evidenceUrl||r.checkpoint&&(!w.checkpoint||Date.parse(w.checkpoint.observedAt)<Date.parse(r.checkpoint.observedAt)))fail("Exact stopped worker and checkpoint required",409);}
 else if(w?.taskId===i.id)fail("Worker started after retirement decision",409);
 return r;
}
function finalizeRetirement(s,p,i,r,external,now){
 const q=queue(p),w=p.worker;
 i.external=external;i.status="retired";i.queued=false;delete i.queuePending;i.updatedAt=now;i.retiredAt=now;
 r.status="retired";r.completedAt=now;r.closureEvidence=structuredClone(external.receipt);r.terminal=w?.taskId===i.id?structuredClone(w.terminal):null;r.finalCheckpoint=w?.taskId===i.id?structuredClone(w.checkpoint??null):null;
 q.lastRetirement={issueId:i.id,retirementId:r.id,completedAt:now,reason:r.reason,replacement:r.replacement};delete q.retiringIssueId;q.activeIssueId=null;delete q.activeWorkstreamId;bump(p);
 const stream=s.workstreams.find(v=>v.id==="issue:"+i.id&&v.projectId===p.id);if(stream){stream.status="paused";stream.updatedAt=now;stream.nextStep="Retired · "+r.reason;stream.evidenceUrl=external.receipt.evidenceUrl??stream.evidenceUrl;}
 fillPending(s,p);autoSelect(s,p,now);
 return {event:record(p,i,"Verified retirement; not a successful PM or completion",{retirementId:r.id,reason:r.reason,replacement:r.replacement,evidenceUrl:external.receipt.evidenceUrl}),receipt:{issueId:i.id,status:i.status,retirementId:r.id,retirementPermit:false,mergeAuthorized:false,productionAuthorized:false}};
}
function retirementReport(s,p,i,x,grant,now,uuid){
 allowed(x,["type","projectId","issueId","reportId","observedAt","op","draftRevision","retirementId","attemptId","receipt"]);fresh(x.observedAt,now);
 const r=retirementCurrent(p,i,x);
 if(["local","site"].includes(i.external.provider)){
  if(x.op!=="retire_scope"||x.receipt!==undefined||x.attemptId!==undefined)fail("Local retirement uses verified internal terminal identity only");
  const ext={...i.external,state:"closed",stateReason:"not_planned",receipt:{observedAt:now,source:"local-owner-retirement",marker:i.id,evidenceUrl:p.worker?.taskId===i.id?p.worker.terminal.evidenceUrl:p.sourceUrl}};
  return finalizeRetirement(s,p,i,r,ext,now);
 }
 if(i.external.provider!=="github")fail("Retirement supports GitHub or local/Site roots");
 const ext=externalIdentity(p,i,x.receipt,now);
 if(!same(r.source,retirementSource(ext))||Date.parse(ext.receipt.observedAt)<Math.max(Date.parse(r.approvedAt),Date.parse(i.external.receipt.observedAt)))fail("Retirement receipt changed or predates the exact authorized source",409);
 if(x.op==="retire_scope"){
  if(r.attempt||ext.state!=="open"||x.attemptId!==undefined)fail("Retirement closure already reserved or provider no longer open; lookup only",409);
  r.attempt={id:uuid(),reporterId:grant.id,reservedAt:now};r.status="awaiting_provider";i.external=ext;i.updatedAt=now;
  return {event:record(p,i,"Exactly one GitHub not_planned retirement closure reserved",{retirementId:r.id,status:"retirement_pending",evidenceUrl:ext.receipt.evidenceUrl}),receipt:{retirementPermit:true,attemptId:r.attempt.id,retirementId:r.id,issueId:i.id,target:i.target,externalId:ext.externalId,issueNumber:ext.number,issueUrl:ext.url,state:"closed",stateReason:"not_planned",mergeAuthorized:false,productionAuthorized:false}};
 }
 if(!r.attempt||r.attempt.id!==x.attemptId||r.attempt.reporterId!==grant.id||Date.parse(ext.receipt.observedAt)<Date.parse(r.attempt.reservedAt))fail("Retirement lookup requires exact reserved attempt and fresh resulting provider observation",409);
 if(ext.state==="open"){i.external=ext;i.updatedAt=now;return {event:record(p,i,"Retirement provider still open; lookup only, no repeated closure permit",{retirementId:r.id,status:"retirement_pending",evidenceUrl:ext.receipt.evidenceUrl}),receipt:{retirementId:r.id,status:"verification_pending",retirementPermit:false}};}
 if(ext.stateReason!=="not_planned")fail("Provider closure must be verified as not_planned, not completion or duplicate",409);
 return finalizeRetirement(s,p,i,r,ext,now);
}

export function isPipelineReport(type){return ["issue.adopt","issue.adapter","issue.order","issue.draft","issue.batch","issue.plan","issue.auto_batch","issue.queue","issue.dependencies","issue.adopt_request","intake.split","issue.duplicate_check","ci.due","ci.health","ci.observe"].includes(type)}
export function pipelineReport(s,payload,grant,now,uuid,{maintenanceRecovery=null,coordination=null}={}){
 const p=root(s,payload);requireIdentity(p);s.issues??=[];s.intakes??=[];
 if(!grant.projects.includes(p.id)||!grant.types.includes(payload.type))fail("Report outside scope",403);
 if(payload.type.startsWith("ci."))return ciReport(s,p,payload,grant,now,uuid);
 if(payload.type==="issue.adopt_request"||payload.type==="intake.split"){
  const isImport=payload.type==="issue.adopt_request",fields=isImport?["number","handoffUrl","handoffNote","confirmStopped"]:["issueId","draftRevision","scopes"];
  allowed(payload,["type","projectId","reportId","observedAt",...fields]);fresh(payload.observedAt,now);
  // Agent initiation is a proposal only. The existing adoption approval
  // still requires explicit owner no-overlap confirmation and exact receipt.
  const x=Object.fromEntries(["projectId",...fields].map(k=>[k,payload[k]]));
  const e=pipelineAction(s,payload.type,x,now,uuid,{kind:"scoped-rest-agent",reporterId:grant.id,actorId:grant.actorId??grant.id,credentialId:grant.credentialId??grant.id});
  return {event:e,receipt:{issueId:e.context?.entityId??null,executionPermit:false,createPermit:false,approval:false}};
 }
 if(payload.type==="issue.dependencies"){
  allowed(payload,["type","projectId","reportId","observedAt","issueId","draftRevision","queueRevision","dependencies","evidenceUrl"]);fresh(payload.observedAt,now);exactQueue(p,payload.queueRevision);
  const i=issue(s,payload);draftExact(i,payload);const evidenceUrl=https(payload.evidenceUrl,"prerequisite evidence");
  if(!batchMemberEligible(s,p,i,i.plannedBatchId??null)||!machineUntouched(s,p,i)||i.id===queue(p).activeIssueId&&(!["automatic","agent automatic"].includes(i.selection?.reason)||coordination?.queueUnclaimed!==true))fail("Prerequisites may only be recorded on untouched exact approved work",409);
  const prior=i.dependencies??[];const next=validateDependencies(s,i,payload.dependencies);if(prior.some(r=>!next.some(v=>same(v,r))))fail("Retained prerequisite identities cannot be removed or replaced by agent",409);i.dependencies=next;i.updatedAt=now;bump(p);autoSelect(s,p,now);
  return {event:record(p,i,"Exact prerequisite identities recorded; approvals preserved",{evidenceUrl,prior,dependencies:next}),receipt:{issueId:i.id,dependencies:next,readiness:dependencyReadiness(s,i),queueRevision:queue(p).revision,executionPermit:false}};
 }
 if(payload.type==="issue.queue"){
  allowed(payload,["type","projectId","reportId","observedAt","op","issueId","queueRevision","activeIssueId","evidenceUrl","batch"]);fresh(payload.observedAt,now);exactQueue(p,payload.queueRevision);
  const q=queue(p),i=issue(s,payload),evidenceUrl=https(payload.evidenceUrl,"queue evidence");
  if(payload.op!=="start"&&!q.autoImplementation||["requeue_select","requeue_batch"].includes(payload.op)&&!q.autoOrder||q.activeIssueId!==payload.activeIssueId||!["select","requeue_select","requeue_batch","start"].includes(payload.op))fail("Current authorized automatic selection and exact revision required",409);
  if(payload.op==="start"){if(q.activeIssueId!==i.id||ownsRun(p.worker)||previouslyStarted(s,p,i)||!dependencyReadiness(s,i).ready)fail("Exact selected untouched ready issue required",409);return {readOnly:true,receipt:{issueId:i.id,queueRevision:q.revision,activeIssueId:i.id,nextAction:"Acquire exact provider claim and submit worker.lifecycle start",executionPermit:false}}}
  if(q.activeIssueId){
   const old=s.issues.find(v=>v.projectId===p.id&&v.id===q.activeIssueId);
   if(!["requeue_select","requeue_batch"].includes(payload.op)||!old||old.id===i.id||q.activeBatch||q.retiringIssueId||ownsRun(p.worker)||!batchMemberEligible(s,p,old)||!machineUntouched(s,p,old)||!["automatic","agent automatic"].includes(old.selection?.reason)||coordination?.queueUnclaimed!==true)fail("Only an independently unclaimed untouched automatic root may return to queue",409);
   old.priorSelections=[...(old.priorSelections||[]),{...old.selection,requeuedAt:now,evidenceUrl}];delete old.selection;delete old.selectedAt;old.queued=true;old.updatedAt=now;
   const stream=(s.workstreams||[]).find(w=>w.id===q.activeWorkstreamId);if(stream){stream.status="queued";stream.nextStep="Untouched automatic selection returned to queue";stream.updatedAt=now}
   q.activeIssueId=null;delete q.activeWorkstreamId;delete q.selectedRelease;bump(p);
  }else if(payload.op!=="select")fail("Exact active automatic root required",409);
  if(payload.op==="requeue_batch"){if(!autoBatchEnabled(q)||!payload.batch||payload.batch.queueRevision!==payload.queueRevision)fail("Exact automatic batch compatibility proof required",409);const adjusted={...payload.batch,queueRevision:q.revision};const proof=autoBatchProof(p,ordered(s,p),planEligibility(s,p),adjusted,now);if(proof.members[0].issueId!==i.id||proof.source.commit!==coordination.main||proof.source.tree!==coordination.mainTree||proof.members.some(m=>{const member=s.issues.find(v=>v.id===m.issueId);return !machineUntouched(s,p,member)||!dependencyReadiness(s,member).ready}))fail("Exact current ready batch source required",409);const r=editPlan(s,p,{queueRevision:q.revision,issueIds:proof.members.map(m=>m.issueId),reason:proof.reason},now,uuid,"auto",proof);if(q.activeIssueId!==i.id)fail("Ready batch did not become selected",409);return {event:r.event,receipt:{issueId:i.id,activeIssueId:q.activeIssueId,batch:q.activeBatch,queueRevision:q.revision,executionPermit:false}}}
  if(!dispatchable(s,p,i)||!machineUntouched(s,p,i))fail("Target is not a ready eligible approved root",409);const first=ordered(s,p).find(v=>dispatchable(s,p,v));if(first?.id!==i.id&&(!q.autoOrder||first?.plannedBatchId&&planLookup(p,first.plannedBatchId)?.source==="owner"))fail("Preserve current manual plan and owner queue automation",409);selectQueued(s,p,i,now,"agent automatic");
  return {event:record(p,i,"Scoped agent selected exact ready work; no worker permit",{evidenceUrl}),receipt:{issueId:i.id,queueRevision:q.revision,activeIssueId:q.activeIssueId,executionPermit:false}};
 }

 if(payload.type==="issue.auto_batch"){allowed(payload,["type","projectId","reportId","observedAt","queueRevision","source","members","excluded","reason","releasePath","integratedTests"]);fresh(payload.observedAt,now);const proof=autoBatchProof(p,ordered(s,p),planEligibility(s,p),payload,now);const result=editPlan(s,p,{queueRevision:payload.queueRevision,issueIds:proof.members.map(x=>x.issueId),reason:proof.reason},now,uuid,"auto",proof);return {event:result.event,receipt:{plan:result.plan,executionPermit:false}};}
 if(payload.type==="issue.batch"){allowed(payload,["type","projectId","reportId","observedAt","queueRevision","issueIds","reason"]);fresh(payload.observedAt,now);if(!autoBatchEnabled(queue(p)))fail("Auto-Batch is disabled",403);fail("Automatic grouping requires exact issue.auto_batch compatibility proof; use owner Batch Issues for manual grouping",409);}
 if(payload.type==="issue.plan"){
  allowed(payload,["type","projectId","reportId","observedAt","queueRevision","planId","issueIds","reason","source","members","excluded","releasePath","integratedTests"]);fresh(payload.observedAt,now);if(!autoBatchEnabled(queue(p)))fail("Auto-Batch is disabled",403);
  const plan=planLookup(p,payload.planId);if(!plan||plan.source!=="auto"||!plan.autoBatchEvidence)fail("Automatic planning requires exact compatibility proof on an untouched automatically planned future batch",409);
  const proof=autoBatchProof(p,ordered(s,p),planEligibility(s,p,plan.id),payload,now);if(!same(payload.issueIds,proof.members.map(m=>m.issueId))||coordination?.queueSource!==true)fail("Exact independently observed compatibility member identities and source required",409);
  const r=editPlan(s,p,{queueRevision:payload.queueRevision,planId:plan.id,issueIds:payload.issueIds,reason:proof.reason},now,uuid,"auto",proof);return {event:r.event,receipt:{plan:r.plan,executionPermit:false}};
 }
 if(payload.type==="issue.order"){
  allowed(payload,["type","projectId","reportId","observedAt","queueRevision","issueIds","reason","recommendOnly"]);fresh(payload.observedAt,now);
  if(payload.recommendOnly!==undefined&&typeof payload.recommendOnly!=="boolean")fail("Invalid recommendation mode");
  if(!queue(p).autoOrder&&!payload.recommendOnly)fail("Auto-Order is disabled",403);exactQueue(p,payload.queueRevision);
  const reason=need(payload.reason,"order recommendation reason",1000);
  if(payload.recommendOnly){const ids=ordered(s,p).map(i=>i.id);if(!Array.isArray(payload.issueIds)||payload.issueIds.length!==ids.length||new Set(payload.issueIds).size!==ids.length||payload.issueIds.some(id=>!ids.includes(id)))fail("Recommendation must contain exact eligible queue",409);
   queue(p).recommendation={issueIds:payload.issueIds,reason,queueRevision:queue(p).revision,observedAt:payload.observedAt,reporterId:grant.id};return {event:record(p,null,"Agent order recommendation recorded: "+reason,{recommendedIssueIds:payload.issueIds}),receipt:{recommended:true}};
  }
  reorder(s,p,payload.issueIds);autoSelect(s,p,now);return {event:record(p,null,"Agent order recommendation applied: "+reason,{recommendedIssueIds:payload.issueIds}),receipt:{ordered:true}};
 }
 const i=issue(s,payload);
 if(!scopeCurrent(p,i))fail("Project source changed; reconciliation required",409);
 if(payload.type==="issue.duplicate_check"){allowed(payload,["type","projectId","issueId","reportId","observedAt","draftRevision","stage","record"]);const proof=checkDuplicate(s,p,i,payload,grant,now);return {event:record(p,i,"Repository duplicate check: "+proof.outcome,{evidenceUrl:proof.evidenceUrl}),receipt:{duplicatePreflight:proof,status:i.status,createPermit:false}};}
 if(payload.type==="issue.adapter"&&["retire_scope","retire_lookup"].includes(payload.op))return retirementReport(s,p,i,payload,grant,now,uuid);
 if(payload.type==="issue.adapter"&&payload.op==="recover_observe"){
  allowed(payload,["type","projectId","issueId","reportId","observedAt","op","draftRevision","receipt","recovery"]);fresh(payload.observedAt,now);if(i.approval?.draftRevision!==payload.draftRevision)fail("Exact approved draft required",403);
  if(ciSelected(p,i.id).some(o=>o.providerRequired||o.status==="failed"||o.priorFailure))fail("Current required CI remediation remains unresolved",409);
  const ext=externalIdentity(p,i,payload.receipt,now),rec=observeCompletedRecovery(p,i,ext,payload.recovery,now,grant.id);
  return {event:record(p,i,"Exact already-completed delivery evidence retained; owner prior PM reconciliation only",{status:"waiting",evidenceUrl:ext.receipt.evidenceUrl}),receipt:{recovery:rec,executionPermit:false,mergeAuthorized:false,productionAuthorized:false}};
 }
 if(payload.type==="issue.adopt"){
  allowed(payload,["type","projectId","issueId","reportId","observedAt","receipt","priorWork","priorReview","priorChecks"]);fresh(payload.observedAt,now);if(!i.adoption||!["adoption_pending","draft","changes_requested"].includes(i.status)||i.approval)fail("No unapproved receipt-only adoption request",409);
  const a=i.adoption,received=actualAdoption(s,p,i,payload.receipt,payload.priorWork,payload.priorReview,payload.priorChecks,now);
  if(a.observedAt&&Date.parse(received.external.receipt.observedAt)<Date.parse(a.observedAt))fail("Stale adoption observation",409);
  const comparable=x=>x?{...x,external:{...x.external,receipt:{...x.external?.receipt,observedAt:null}}}:null;
  const prior=a.external?{title:i.title,body:i.body,marker:a.marker,external:a.external,priorWork:a.priorWork,priorReview:a.priorReview,priorChecks:a.priorChecks??[]}:null;
  const revised=Boolean(prior&&!same(comparable(prior),comparable(received)));if(revised)i.draftRevision++;
  if(i.status==="changes_requested"&&same(comparable(prior),comparable(received)))fail("Refresh must address owner feedback; submit changed verified evidence",409);
  i.title=received.title;i.body=received.body;const summary=draftSummary(i.body,undefined,i.draftRevision);if(summary)i.ownerSummary=summary;else delete i.ownerSummary;Object.assign(a,{marker:received.marker,external:received.external,priorWork:received.priorWork,priorReview:received.priorReview,priorChecks:received.priorChecks,observedAt:received.external.receipt.observedAt,reporterId:grant.id});delete i.feedback;i.status="draft";i.updatedAt=now;
  return {event:record(p,i,"Verified existing issue receipt; exact adoption draft awaits owner approval",{evidenceUrl:a.external.receipt.evidenceUrl,...revised?{priorAdoption:prior}:{} }),receipt:{issueId:i.id,draftRevision:i.draftRevision,status:i.status,externalId:a.external.externalId,createPermit:false}};
 }
 if(payload.type==="issue.draft"){
  allowed(payload,["type","projectId","reportId","observedAt","issueId","draftRevision","title","body","ownerSummary"]);fresh(payload.observedAt,now);
  draftExact(i,payload);if(i.adoption||!["draft","changes_requested","duplicate_pending"].includes(i.status))fail("Cannot revise approved or adopted source scope",409);
  const d=draft(payload.title,payload.body,payload.ownerSummary),prior={title:i.title,body:i.body,draftRevision:i.draftRevision,ownerSummary:i.ownerSummary??null,feedback:i.feedback??null,feedbackArtifacts:i.feedbackArtifacts??[],draftArtifacts:i.draftArtifacts??[]};
  i.title=d.title;i.body=d.body;i.status="draft";i.draftRevision++;markDuplicatePending(p,i);const summary=draftSummary(i.body,d.ownerSummary,i.draftRevision);if(summary)i.ownerSummary=summary;else delete i.ownerSummary;i.updatedAt=now;delete i.feedback;
  return {event:record(p,i,"Agent draft revision ready for owner approval",{prior}),receipt:{draftRevision:i.draftRevision}};
 }
 if(payload.type==="issue.adapter"&&payload.op==="supersede_observe"){
  allowed(payload,["type","projectId","issueId","reportId","observedAt","op","draftRevision","attemptId","lookup"]);fresh(payload.observedAt,now);
  const l=observeSupersession(s,p,i,payload,grant,now,uuid);return {event:record(p,i,"Exact complete marker lookup observed no match; unknown attempt preserved, owner may cancel",{lookup:structuredClone(l),evidenceUrl:l.evidenceUrl}),receipt:{issueId:i.id,lookupId:l.id,attemptId:l.attemptId,createPermit:false,executionPermit:false,notProofOfFailure:true}};
 }
 allowed(payload,["type","projectId","issueId","reportId","observedAt","op","draftRevision","attemptId","receipt"]);fresh(payload.observedAt,now);
 if(!i.approval||i.approval.draftRevision!==payload.draftRevision)fail("No exact PM approved draft",403);
 if(["local","site"].includes(p.identity.provider))fail("Local issue uses local receipt only",409);
 if(payload.op==="observe"){
  return {readOnly:true,receipt:{issueId:i.id,status:i.status,draftRevision:i.draftRevision,target:i.target,title:i.approval.title,body:approvedBody(i),marker:marker(i),attemptId:i.attempt?.id??null,createPermit:false}};
 }
 if(i.status==="superseded"&&i.supersession){
  if(payload.op!=="lookup"||payload.attemptId!==undefined)fail("Canceled request is lookup-only; never reattempt or materialize",409);
  const late=externalIdentity(p,i,payload.receipt,now),prior=i.supersession.lateReceipt;
  if(Date.parse(late.receipt.observedAt)<Date.parse(i.supersession.createdAt))fail("Late receipt must follow exact cancellation",409);
  if(prior){if(prior.externalId!==late.externalId||prior.url!==late.url||prior.state!==late.state||prior.stateReason!==late.stateReason)fail("Conflicting late provider receipt; preserve exact prior observation",409);return {readOnly:true,receipt:{issueId:i.id,status:i.status,lateReceipt:prior,createPermit:false,executionPermit:false,ownerReconciliationRequired:true}}}
  const other=(s.issues??[]).find(v=>v.id!==i.id&&v.external?.provider==="github"&&v.external.externalId===late.externalId);
  i.supersession={...i.supersession,lateReceipt:{...late,reporterId:grant.id,recordedAt:now,...other?{existingIssueId:other.id}:{}}};i.updatedAt=now;
  return {event:record(p,i,"Unexpected exact provider issue observed after cancellation; owner reconciliation required, no linked work",{status:"superseded",lateReceipt:structuredClone(i.supersession.lateReceipt),evidenceUrl:late.receipt.evidenceUrl}),receipt:{issueId:i.id,status:i.status,lateReceipt:i.supersession.lateReceipt,createPermit:false,executionPermit:false,ownerReconciliationRequired:true}};
 }
 if(payload.op==="reserve"){
  if(i.legacyReconcileOnly)fail("Legacy receipt-only root cannot reserve a creation attempt",409);
  if(i.status!=="approved"||i.attempt)fail("Creation already reserved; lookup only, never retry POST",409);
  requireDuplicateCreate(p,i,now);requireUniqueLocalScope(s,p,i);
  i.attempt={id:uuid(),reporterId:grant.id,reservedAt:now};i.status="verification_pending";i.updatedAt=now;
  return {event:record(p,i,"Exactly one provider creation attempt reserved; awaiting verified receipt"),receipt:{createPermit:true,attemptId:i.attempt.id,target:i.target,title:i.approval.title,body:approvedBody(i),marker:marker(i)}};
 }
 if(payload.op==="unknown"||payload.op==="failed"){
  if(!i.attempt||i.attempt.id!==payload.attemptId||i.attempt.reporterId!==grant.id||i.status!=="verification_pending")fail("Unknown attempt",409);
  i.attempt.outcome=payload.op;i.updatedAt=now;return {event:record(p,i,"Provider creation outcome "+payload.op+"; lookup only"),receipt:{verificationPending:true}};
 }
 // GitHub may fail to close every related issue automatically (e.g.
 // non-default merge targets or provider linked-issue limits). A single
 // exact completion scope is recorded only after the combined approved
 // candidate, terminal worker, current checks and required delivery.
 // It is evidence, not permission to bypass the provider or platform gate.
 if(payload.op==="close_scope"){
  const b=queue(p).activeBatch,root=b&&s.issues.find(x=>x.id===b.rootIssueId),r=s.pmReviews?.find(v=>v.id===root?.pm?.id);
  if(!b?.issueIds.includes(i.id)||!r||!i.pmRequired||i.status!=="open"||i.retirement||i.completionAttempt||ownsRun(p.worker)||p.worker?.taskId!==b.rootIssueId||p.worker?.phase!=="succeeded"||root.release?.phase!=="verified"||!r.releasePlan||payload.attemptId!==undefined)fail("Exact delivered combined PM and one open member required; lookup only after an attempt",409);
  const ext=externalIdentity(p,i,payload.receipt,now);
  if(ext.state!=="open"||ext.externalId!==i.external?.externalId||ext.prUrl!==r.source.prUrl||ext.prHead!==r.candidate||Date.parse(ext.receipt.observedAt)<Date.parse(i.external.receipt.observedAt))fail("Exact currently open provider issue and designated candidate receipt required",409);
  requirePMClosure(s,p,i,ext);
  i.completionAttempt={id:uuid(),reviewId:r.id,revision:r.revision,candidate:r.candidate,providerIssueId:ext.externalId,reporterId:grant.id,reservedAt:now};
  i.updatedAt=now;i.external=ext;
  return {event:record(p,i,"Verified delivery completion scope recorded; independent provider authorization required",{evidenceUrl:ext.receipt.evidenceUrl}),receipt:{completionScope:{issueId:i.id,attemptId:i.completionAttempt.id,reviewId:r.id,revision:r.revision,candidate:r.candidate,repositoryId:ext.repositoryId,issueNumber:ext.number,issueUrl:ext.url,externalId:ext.externalId,state:"closed",stateReason:"completed"},executionPermit:false}};
 }
 if(!["created","lookup"].includes(payload.op))fail("Invalid adapter operation");
 if(payload.op==="created"&&(!i.attempt||i.attempt.id!==payload.attemptId||i.attempt.reporterId!==grant.id||i.status!=="verification_pending"))fail("No matching reserved creation attempt",409);
 if(payload.op==="lookup"&&(!["approved","verification_pending","open","closed"].includes(i.status)))fail("Issue cannot be reconciled",409);
 const external=externalIdentity(p,i,payload.receipt,now);
 if(i.retirement||external.stateReason==="not_planned"||external.stateReason==="duplicate"&&queue(p).activeBatch?.issueIds.includes(i.id))fail("Retirement is distinct from successful closure; use exact owner retirement scope",409);
 if(s.issues.some(other=>other.id!==i.id&&other.external?.provider===external.provider&&other.external?.externalId===external.externalId&&(external.provider==="github"||other.target.identity.externalId===i.target.identity.externalId)))fail("Duplicate provider issue identity",409);
 if(i.external?.provider==="github"&&i.external.prUrl&&!external.prUrl)fail("Previously verified designated PR continuity required",409);
 if(i.external&&i.external.externalId!==external.externalId)fail("Provider identity cannot change",409);
 if(i.external?.receipt?.observedAt&&Date.parse(external.receipt.observedAt)<Date.parse(i.external.receipt.observedAt))fail("Stale provider receipt",409);
 if(i.status==="closed"&&external.state==="open")fail("Closed root cannot reopen through replay; new explicit request required",409);
 const b=queue(p).activeBatch,rootIssue=b?.issueIds.includes(i.id)&&s.issues.find(a=>a.id===b.rootIssueId);
 const selectedReview=s.pmReviews?.find(v=>v.id===(rootIssue??i).pm?.id);
 // An exact configured maintenance attempt must not observe a different
 // reconciliation or a rollback after supersession. Ordinary iteration may
 // continue observing genuine provider heads without rewriting old history.
 const selectedRoot=rootIssue??i,compat=selectedRoot.deliveryPractice?.requalification?.compatibility;
 const currentPrior=selectedReview?.candidate===maintenanceRecovery?.priorCandidate;
 const continuedPrior=selectedReview?.status==="superseded"&&selectedReview.priorStatus==="approved"&&compat?.candidate===maintenanceRecovery?.priorCandidate&&(compat?.historicReviewLineage?.archive?.reviewId??compat?.previousQualification?.reviewId)===selectedReview.id;
 const transitionObserved=(b?.issueIds??[selectedRoot.id]).some(id=>s.issues.find(v=>v.id===id&&v.projectId===p.id)?.external?.prHead===maintenanceRecovery?.candidate);
 if(maintenanceRecovery?.projectId===p.id&&maintenanceRecovery.sourceUrl===p.sourceUrl&&queue(p).activeIssueId===selectedRoot.id&&selectedReview?.source?.provider==="github"&&selectedReview.source.prUrl===maintenanceRecovery.prUrl&&(currentPrior||continuedPrior)&&external.prHead!==maintenanceRecovery.candidate&&(external.prHead!==maintenanceRecovery.priorCandidate||transitionObserved||currentPrior&&selectedReview.status==="superseded"))fail("Conflicting superseded PM source head; reconcile exact maintenance lineage",409);
 if(rootIssue&&rootIssue.id!==i.id&&rootIssue.pm){const r=s.pmReviews?.find(v=>v.id===rootIssue.pm.id),member=r?.batchIssues?.find(v=>v.issueId===i.id);if(!member||external.prUrl!==r.source.prUrl)fail("Batch member must retain designated PR",409);invalidatePMForSource(s,rootIssue,external);}
 invalidatePMForSource(s,i,external);
 const first=!i.external;i.external=external;i.updatedAt=now;if(i.attempt)i.attempt.outcome="verified";
 i.status=external.state;
 if(external.state==="open"&&queue(p).activeIssueId===i.id)trackGuideCandidate(p,i,external);
 if(external.state==="closed"){
  const b=queue(p).activeBatch;
  if(b?.issueIds.includes(i.id)){
   if(ownsRun(p.worker)||p.worker?.taskId!==b.rootIssueId||p.worker?.phase!=="succeeded")fail("Batch closure requires actual terminal success for its one worker",409);
   requirePMClosure(s,p,i,external);if(i.completionAttempt)i.completionAttempt.verifiedAt=external.receipt.observedAt;i.closedAt=external.receipt.observedAt;i.queued=false;
   if(b.issueIds.every(id=>s.issues.find(v=>v.id===id)?.status==="closed")){
    queue(p).lastBatch={...b,closedAt:now};delete queue(p).activeBatch;queue(p).activeIssueId=null;delete queue(p).activeWorkstreamId;delete queue(p).selectedRelease;bump(p);fillPending(s,p);autoSelect(s,p,now);
   }
   return {event:record(p,i,"Verified batch member closed; exact combined approval retained",{batchIssueIds:b.issueIds}),receipt:{issueId:i.id,status:i.status,externalId:external.externalId,batchComplete:!queue(p).activeBatch}};
  }
  if(queue(p).activeIssueId===i.id){
   const workerComplete=!ownsRun(p.worker)&&p.worker?.taskId===i.id&&p.worker?.phase==="succeeded";
   const adoptedComplete=!ownsRun(p.worker)&&p.worker?.taskId!==i.id&&i.adoption?.ownerConfirmedStopped===true&&i.adoption?.priorWork?.status==="completed"&&i.adoption.priorWork.candidate===external.prHead&&i.adoption.external?.prHead===external.prHead;
   if(!workerComplete&&!adoptedComplete)fail("Selected root requires actual terminal worker success or exact previously qualified adopted candidate",409);
   requirePMClosure(s,p,i,external);if(adoptedComplete)p.adoptedTerminal={issueId:i.id,candidate:external.prHead,evidenceUrl:i.adoption.priorWork.evidenceUrl,observedAt:now,source:"owner-approved-prior-qualification"};queue(p).activeIssueId=null;delete queue(p).activeWorkstreamId;delete queue(p).selectedRelease;bump(p);
  }
  if(i.queued){i.queued=false;bump(p)}delete i.queuePending;fillPending(s,p);
  i.closedAt=external.receipt.observedAt;autoSelect(s,p,now);
 }else if(first){enqueue(s,p,i);autoSelect(s,p,now)}
 return {event:record(p,i,"Verified provider issue "+external.state+"; canonical identity retained"),receipt:{issueId:i.id,status:i.status,externalId:external.externalId}};
}

export function refreshPipelineSummary(s,p,now=new Date().toISOString()){if(!p.queueControl)return;const issues=(s.issues||[]).filter(i=>i.projectId===p.id);p.queueControl.pendingDrafts=issues.filter(i=>i.status==="draft").length;p.queueControl.approvedDrafts=issues.filter(i=>i.status==="approved").length;p.queueControl.changesRequested=issues.filter(i=>i.status==="changes_requested").length;p.queueControl.verificationPending=issues.some(i=>i.status==="verification_pending"||i.status==="adoption_pending"||i.status==="duplicate_pending"||i.status==="approved"&&i.duplicatePreflight?.create&&["match","ambiguous","unavailable"].includes(i.duplicatePreflight.create.outcome));p.queueControl.queuedCount=issues.filter(i=>i.status==="open"&&i.queued).length;const selected=issues.find(i=>i.id===p.queueControl.activeIssueId);if(selected?.pm)p.queueControl.selectedPMStatus=selected.pm.status;else delete p.queueControl.selectedPMStatus;const r=s.pmReviews?.find(v=>v.id===selected?.pm?.id);if((r?.releasePlan||r?.normalDelivery&&r?.source?.provider==="github")&&r.status==="approved"&&selected?.pm?.status==="approved"){p.queueControl.selectedRelease={issueId:selected.id,reviewId:r.id,phase:r.decision?.promotionRestricted&&selected.release?.phase!=="verified"?"restricted":selected.release?.phase??(r.releasePlan?"awaiting_merge":"target_unverified"),reason:r.decision?.promotionRestricted?r.decision.notes:!r.releasePlan?"Actual normal delivery target or source-only policy must be verified; no owner action or destination inferred":selected.release?.blocker?.reason??null,evidenceUrl:selected.release?.[({merged:"merge",qualified:"qualification",prepared:"preparation",publishing:"publication",verified:"verification",blocked:"blocker"})[selected.release?.phase]]?.evidenceUrl??null};}else delete p.queueControl.selectedRelease;recordTerminalAlert(s,p,now);}
