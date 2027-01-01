import {deliveryEvidenceProjection} from "./pm-review.mjs";
import {draftPurgeEligible} from "./draft-purge.mjs";
import {terminalDeliveryAttention} from "./terminal-recovery.mjs";
import {chatProjection} from "./workshop-chat.mjs";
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
 if(kind==="issues")return {...value,draftDeleteEligible:draftPurgeEligible(context.projects.find(p=>p.id===value.projectId),value,context.workstreams||[]),presentationStatus:issueStatus(context,value,now)};
 if(kind==="pmReviews"){const evidence=deliveryEvidenceProjection(value);return {...value,...evidence!==undefined?{deliveryEvidenceText:evidence}:{},presentationStatus:reviewStatus(value)}}
 if(["reviews","questions"].includes(kind))return {...value,presentationStatus:reviewStatus(value)};
 if(kind==="events"&&value.status)return {...value,presentationStatus:eventStatus(value.status)};
 return value;
}
export function presentState(state, now = new Date().toISOString()) {
 const deck=commandDeck(state,now);
 const projects=state.projects.map(p=>({...presentRecord("projects",p,now,[...state.reviews,...(state.pmReviews||[]),...(state.questions||[])].some(r=>r.projectId===p.id&&r.status==="pending"),state),batchAvailability:batchAvailability(state,p)}));
 const issues=(state.issues||[]).filter(i=>i.status!=="purged").map(i=>presentRecord("issues",i,now,false,state));
 const byId=new Map(issues.map(i=>[i.id,i.presentationStatus]));
 const progress=deck.progress.map(w=>({...w,presentationStatus:byId.get(w.id)}));
 const counts=Object.fromEntries(Object.keys(STATUS_CATALOG).map(k=>[k,0]));
 for(const i of issues)if(!i.batchRootId&&!i.plannedBatchId)counts[i.presentationStatus.key]++;
 for(const p of projects)for(const plan of p.batchAvailability.plannedBatches||[])counts[plan.blockedReason?"blocked":"queued"]++;
 return {...state,...(state.workshopSessions?{workshopSessions:state.workshopSessions.map(w=>chatProjection(state,w,now))}:{}),statusCatalog:STATUS_CATALOG,commandDeck:{...deck,progress,statusCounts:counts},observedAt:now,projects,issues,intakes:(state.intakes||[]).filter(i=>!i.purged),
 workstreams:state.workstreams.filter(visibleWorkstream).map(w=>({...presentRecord("workstreams",w,now,false,state),orphanRemovalEligible:eligibleOrphan(state,w)})),
 ...Object.fromEntries(["reviews","pmReviews","questions","events"].filter(k=>Array.isArray(state[k])).map(k=>[k,state[k].map(v=>presentRecord(k,v,now,false,state))]))};
}
