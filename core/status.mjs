import {supersessionEligible,supersessionScope} from "./request-supersession.mjs";
import {deliveryEvidenceProjection} from "./pm-review.mjs";
import {draftPurgeEligible} from "./draft-purge.mjs";
import {terminalDeliveryAttention} from "./terminal-recovery.mjs";
import {guideLinkProjection} from "./guide-link.mjs";
import {eligibleOrphan,visibleWorkstream} from "./workstreams.mjs";
import {effectiveCIPolicy} from "./ci-policy.mjs";
import {batchAvailability} from "./pipeline.mjs";
import {commandDeck} from "./command-deck.mjs";
import {ciMonitoring} from "./ci-monitor.mjs";
import {reconcileStatus} from "./reconciliation.mjs";
import {STATUS_CATALOG,projectStatus,issueStatus,streamStatus,reviewStatus,eventStatus} from "./status-catalog.mjs";
import {projectObservation} from "./lifecycle.mjs";
// One server decision, shared by web and native clients. A report is not a live lease.
export const REPORT_TTL_MS = 24 * 60 * 60 * 1000;
export function observation(workstream, now = new Date().toISOString()) {
  const t = Date.parse(workstream.updatedAt), n = Date.parse(now);
  const valid = Number.isFinite(t) && Number.isFinite(n) && t <= n + 120000;
  const retainedLease=workstream.workerRun?.retained===true;
  const expiry=retainedLease?Date.parse(workstream.workerRun.leaseExpiresAt):t+REPORT_TTL_MS;
  const expiresAt = valid && workstream.status === "running" && Number.isFinite(expiry) ? new Date(expiry).toISOString() : null;
  const effectiveStatus = workstream.status === "running" && (!valid || !Number.isFinite(expiry) || n >= expiry) ? "stale" : workstream.status;
  const agent = workstream.reportSource!=="owner-report" && Boolean(workstream.reporterId);
  return {
    effectiveStatus, observedAt: valid ? new Date(t).toISOString() : null, expiresAt,
    source: agent ? "agent-report" : "owner-report",
    reporterId: agent ? workstream.reporterId : null, reporterLabel: agent ? workstream.reporterLabel || null : null,
    independentVerification: false
  };
}
export function presentRecord(kind, value, now, hasPendingReview=false, state=null) {
 const context=state||{projects:kind==="projects"?[value]:[],issues:[],pmReviews:[],questions:[]};
 if(kind==="projects")return {...value,...value.queueControl?{queueControl:{...value.queueControl,autoBatch:value.queueControl.autoBatch!==false}}:{},deliveryAttention:terminalDeliveryAttention(context,value),guideAccess:guideLinkProjection(value,now),ciPolicy:effectiveCIPolicy(value),reconciliation:reconcileStatus(value,now),ciMonitoring:ciMonitoring(value,now),lifecycle:projectObservation(value,hasPendingReview,now),presentationStatus:projectStatus(context,value,now,hasPendingReview)};
 if(kind==="workstreams"){const o=observation(value,now);return {...value,observation:o,presentationStatus:streamStatus(context,value,o,now)}}
 if(kind==="issues")return {...value,cancelUnmaterializedEligible:supersessionEligible(context,context.projects.find(p=>p.id===value.projectId),value,now),cancelUnmaterializedLookupRequired:supersessionScope(context,context.projects.find(p=>p.id===value.projectId),value)&&!supersessionEligible(context,context.projects.find(p=>p.id===value.projectId),value,now),draftDeleteEligible:draftPurgeEligible(context.projects.find(p=>p.id===value.projectId),value,context.workstreams||[]),presentationStatus:issueStatus(context,value,now)};
 if(kind==="pmReviews"){const evidence=deliveryEvidenceProjection(value);return {...value,...evidence!==undefined?{deliveryEvidenceText:evidence}:{},presentationStatus:reviewStatus(value)}}
 if(["reviews","questions"].includes(kind))return {...value,presentationStatus:reviewStatus(value)};
 if(kind==="events"&&value.status)return {...value,presentationStatus:eventStatus(value.status,value.type)};
 return value;
}
// Retained conversation sessions are a read-only history contract. Keep the
// old native wire fields without exposing live-response or claim authority.
function historicalConversation(w){
 const {replyClaim,liveResponse,liveHistory,...record}=w;
 return {...record,available:false,responseStatus:"Historical Conversation",newDecisions:0,newDiscussion:0};
}
export function presentState(state, now = new Date().toISOString(),{history=false}={}) {
 const deck=commandDeck(state,now);
 const projects=state.projects.map(p=>({...presentRecord("projects",p,now,[...state.reviews,...(state.pmReviews||[]),...(state.questions||[])].some(r=>r.projectId===p.id&&r.status==="pending"),state),batchAvailability:batchAvailability(state,p)}));
 const issues=(state.issues||[]).filter(i=>i.status!=="purged").map(i=>presentRecord("issues",i,now,false,state));
 // One compact set of counted units and their membership: no duplicated
 // batch companions, no independent client-side filtering of raw records.
 const keyStatus=(key,reason)=>({...STATUS_CATALOG[key],reason});
 const byProject=new Map(projects.map(p=>[p.id,p])),byIssue=new Map(issues.map(i=>[i.id,i]));
 const planMembers=new Set(),statusItems=[];
 for(const p of projects)for(const plan of p.batchAvailability.plannedBatches?.length?p.batchAvailability.plannedBatches:p.queueControl?.plannedBatches||[]){
  const members=(plan.issueIds||[]).filter(id=>byIssue.get(id)?.projectId===p.id);
  const blocked=plan.blockedReason||p.queueControl?.plannedBlocked?.planId===plan.id&&p.queueControl.plannedBlocked.reason||members.length!==(plan.issueIds||[]).length&&"Planned batch member needs reconciliation";
  const status=p.status==="shelved"?keyStatus("on_hold","Project shelved"):blocked?keyStatus("blocked",blocked):keyStatus("queued","Planned batch awaiting eligible dispatch");
  for(const id of members){const i=byIssue.get(id);if(i.plannedBatchId===plan.id){planMembers.add(id);if(i.status==="open")i.presentationStatus=status;}}
  statusItems.push({id:plan.id,kind:"planned_batch",projectId:p.id,title:"Planned Batch · "+(plan.issueIds||[]).length+" Issues",issueIds:[...(plan.issueIds||[])],presentationStatus:status});
 }
 const grouped=new Map();
 for(const i of issues){const root=byIssue.get(i.batchRootId);if(root&&root.projectId===i.projectId&&!planMembers.has(i.id)){const ids=grouped.get(root.id)||[];ids.push(i.id);grouped.set(root.id,ids);}}
 for(const i of issues){const root=byIssue.get(i.batchRootId);if(planMembers.has(i.id)||root&&root.projectId===i.projectId)continue;
  if(i.plannedBatchId&&!planMembers.has(i.id)&&i.status==="open")i.presentationStatus=keyStatus("blocked","Planned batch record missing; reconciliation required");
  const batch=byProject.get(i.projectId)?.queueControl?.activeBatch,ids=batch?.rootIssueId===i.id?batch.issueIds.filter(id=>byIssue.get(id)?.projectId===i.projectId):[i.id,...grouped.get(i.id)||[]];
  statusItems.push({id:i.id,kind:"issue",projectId:i.projectId,title:i.title,issueIds:ids,presentationStatus:i.presentationStatus});
 }
 const byId=new Map(issues.map(i=>[i.id,i.presentationStatus]));
 const progress=deck.progress.map(w=>{const status=byId.get(w.id),key=status?.key;return {...w,presentationStatus:status,activeEvidence:key==="working"?w.working===true||w.currentLease===true:key==="deploying"?!!w.releaseLabel:key==="verifying"?!!w.verificationEvidence:false}});
 const counts=Object.fromEntries(Object.keys(STATUS_CATALOG).map(k=>[k,0]));
 for(const i of statusItems)counts[i.presentationStatus.key]++;
 return {...state,captures:[],workshopSessions:history?(state.workshopSessions??[]).map(historicalConversation):[],workshopMessages:history?(state.workshopMessages??[]):[],statusCatalog:STATUS_CATALOG,commandDeck:{...deck,progress,statusCounts:counts,statusItems},observedAt:now,projects,issues,intakes:(state.intakes||[]).filter(i=>!i.purged),
 workstreams:state.workstreams.filter(visibleWorkstream).map(w=>({...presentRecord("workstreams",w,now,false,state),...(w.id?.startsWith("issue:")&&byId.has(w.id.slice(6))?{presentationStatus:byId.get(w.id.slice(6))}:{}),orphanRemovalEligible:eligibleOrphan(state,w)})),
 ...Object.fromEntries(["reviews","pmReviews","questions","events"].filter(k=>Array.isArray(state[k])).map(k=>[k,state[k].map(v=>presentRecord(k,v,now,false,state))]))};
}
