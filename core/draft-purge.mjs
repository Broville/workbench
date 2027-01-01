import {APIError} from "./state.mjs";
const fail=m=>{throw new APIError(m,409)};
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function draftPurgeEligible(p,i,streams=[]){
 return !!p&&!!i&&i.projectId===p.id&&["draft","changes_requested","duplicate_pending","duplicate_match"].includes(i.status)&&!i.approval&&!i.external&&!i.attempt&&!i.adoption&&!i.legacyReconcileOnly&&!i.queued&&!i.queuePending&&!i.selection&&!i.selectedAt&&!i.batchRootId&&!i.plannedBatchId&&!i.pm&&!i.release&&!i.retirement&&p.queueControl?.activeIssueId!==i.id&&!p.queueControl?.activeBatch?.issueIds?.includes(i.id)&&!p.queueControl?.plannedBatches?.some(v=>v.issueIds.includes(i.id))&&p.worker?.taskId!==i.id&&!streams.some(w=>w.id==="issue:"+i.id)&&eq(i.target,{identity:p.identity,sourceUrl:p.sourceUrl});
}
// Keep only non-content exact replay/identity metadata. The owner is deleting a
// draft, not a provider issue, attachment, note, independent workshop, or sibling.
export function purgeDraft(s,p,i,now){
 if(!draftPurgeEligible(p,i,s.workstreams||[]))fail("Only an exact unapproved unmaterialized draft may be deleted");
 const request=(s.intakes||[]).find(r=>r.id===i.requestId&&r.projectId===p.id);
 if(!request)fail("Exact original draft request is unavailable; reconcile before deletion");
 const siblings=(s.issues||[]).filter(v=>v.id!==i.id&&v.projectId===p.id&&v.requestId===i.requestId&&v.status!=="purged"&&v.status!=="superseded");
 // Preserve siblings' previously recorded scopes; never preserve the combined
 // free-text intake verbatim because it may reproduce the discarded scope.
 const original=(s.events||[]).filter(e=>e.projectId===p.id&&e.entityId===i.id&&e.prior?.draftRevision===1).sort((a,b)=>a.createdAt.localeCompare(b.createdAt))[0]?.prior??i;
 let proposals=(request.input.proposals||[]).filter(v=>v.title!==original.title||v.body!==original.body);
 if(!siblings.length){request.input={text:"",artifactIds:[],proposals:[],purgeFenced:true};request.purged=true;}
 else{
  if(!proposals.length)proposals=siblings.map(v=>({title:v.title,body:v.body,...v.ownerSummary?{ownerSummary:structuredClone(v.ownerSummary)}:{}}));
  request.input={...request.input,text:proposals.map(v=>v.title+"\n"+v.body).join("\n\n"),proposals,purgeFenced:true};
 }
 request.redactedAt=now;
 const tombstone={id:i.id,projectId:i.projectId,requestId:i.requestId,draftRevision:i.draftRevision,status:"purged",queued:false,createdAt:i.createdAt,updatedAt:now,purgedAt:now,target:structuredClone(i.target)};
 for(const k of Object.keys(i))delete i[k];Object.assign(i,tombstone);
 // Activities previously contained the exact revision body and feedback.
 // Redact their content; retain IDs, dates and opaque action replay digests.
 for(const e of s.events||[])if(e.projectId===p.id&&e.entityId===i.id){
  const marker={id:e.id,projectId:p.id,entityId:i.id,type:"issue.draft_purged_history",summary:"Discarded unapproved draft (content removed)",createdAt:e.createdAt,status:"purged",draftPurged:true,...e.actionDigest?{actionDigest:e.actionDigest}:{}};
  for(const k of Object.keys(e))delete e[k];Object.assign(e,marker);
 }
 return tombstone;
}
