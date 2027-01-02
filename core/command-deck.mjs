import {terminalDeliveryAttention} from "./terminal-recovery.mjs";
import {evidenceCandidateCurrent,questionScopeCurrent} from "./pm-review.mjs";
import {releaseProgress} from "./release.mjs";
import {ciSelected,ciMonitoring} from "./ci-monitor.mjs";
import {projectObservation} from "./lifecycle.mjs";
// One shared read projection for the owner-facing command deck. No dispatch authority.
const priorities={issue_draft:0,pm_testing:1,question:2,visual:3,workshop:4};
export function commandDeck(state,now=new Date().toISOString()){
 const attention=[],projects=state.projects||[];
 const add=(r,kind,label)=>{if(!projects.some(p=>p.id===r.projectId))return;attention.push({id:kind+":"+r.id,targetId:r.id,projectId:r.projectId,title:r.title,kind,actionLabel:label,createdAt:r.createdAt||r.updatedAt||""})};
 for(const x of state.issues||[])if(x.status==="draft")add(x,"issue_draft","Review Issue Draft");
 for(const x of state.pmReviews||[])if(x.status==="pending"){const current=(state.issues||[]).find(i=>i.id===x.issueId);const project=projects.find(p=>p.id===x.projectId);const actionable=current?.pm?.id===x.id&&current.pm.status==="pending"&&current.pm.candidate===x.candidate&&current.target?.sourceUrl===project?.sourceUrl&&(x.candidateType==="evidence_only"?evidenceCandidateCurrent(state,project,current,x):x.source?.provider!=="github"||current.external?.prHead===x.candidate);add(x,"pm_testing",actionable?"Open Showcase":"Review Stale Candidate");}
 for(const x of state.questions||[])if(x.status==="pending"&&questionScopeCurrent(state,projects.find(p=>p.id===x.projectId)||{},x))add(x,"question","Answer Question");
 for(const x of state.reviews||[])if(x.status==="pending")add(x,"visual","Compare Options");
 attention.sort((a,b)=>priorities[a.kind]-priorities[b.kind]||a.createdAt.localeCompare(b.createdAt)||a.id.localeCompare(b.id));
 const progress=projects.flatMap(p=>{
   const i=(state.issues||[]).find(x=>x.id===p.queueControl?.activeIssueId&&x.projectId===p.id);
   if(!i||p.status==="shelved"||i.status!=="open"&&!(i.status==="closed"&&p.queueControl?.activeBatch))return [];
   const release=releaseProgress(p),ci=ciSelected(p,i.id),failure=ci.find(o=>o.status==="failed"||o.priorFailure),ciAlert=failure||ci[0];
   const pending=attention.filter(a=>a.projectId===p.id),w=p.worker?.taskId===i.id?p.worker:null,lane=projectObservation({...p,queueControl:{...p.queueControl,pendingDrafts:0}},false,now),working=!!w&&lane.activeWorker&&w.phase==="running";
   const linked=pending.find(a=>a.kind==="question"&&(state.questions||[]).some(q=>q.id===a.targetId&&q.scope?.issueId===i.id))||pending.find(a=>a.kind==="pm_testing"&&(state.pmReviews||[]).some(r=>r.id===a.targetId&&r.issueId===i.id));
   const missing=w?.phase==="paused"&&w.hold?.ownerInputRequired===true&&!(state.questions||[]).some(q=>q.projectId===p.id&&q.scope&&questionScopeCurrent(state,p,q)&&["pending","answered"].includes(q.status));
   let reason=failure?"CI Failure · Remediation Pending":working?(w.lastSummary||"Verified current worker lease"):linked?.kind==="question"?"Awaiting Owner Response":linked?.kind==="pm_testing"?"Awaiting PM Testing":missing?"Owner input required; agent must publish the linked decision":terminalDeliveryAttention(state,p)?.reason??release?.reason??lane.reason;
   if(!working&&w?.hold&&["paused","resume_requested","hold_ready"].includes(w.phase))reason+=(w.phase==="hold_ready"?"":" · "+w.hold.reason+" · Resume: "+w.hold.resumeCondition);
   if(!working&&w?.phase==="hold_ready"&&!linked)reason="Condition satisfied; awaiting actual worker continuation";
   return [{id:i.id,projectId:p.id,projectName:p.name,title:i.title,working,currentLease:!!w&&lane.activeWorker,verificationEvidence:!!release||w?.phase==="succeeded"&&!!w.terminal||ci.some(o=>o.status==="pending"),reason,...release?{releaseLabel:release.label,releaseEvidenceUrl:release.evidenceUrl}: {},...ciAlert?{ciLabel:failure?"CI Remediation Pending":ciAlert.status==="unavailable"?"CI Runner Unavailable":"CI Verification Pending",ciEvidenceUrl:ciAlert.evidenceUrl}: {},summary:w?.phase==="succeeded"?"":w?.lastSummary||"",...w?.phase==="succeeded"&&w.lastSummary?{historicalWorkerSummary:w.lastSummary}: {},batchCount:p.queueControl?.activeBatch?.issueIds?.length||1,sourceIssue:i.external?.url||null,sourcePR:i.external?.prUrl||null,sourceChecks:i.external?.checksUrl||null,reviewId:linked?.targetId||null}];
 });
 return {schemaVersion:1,attention,progress,reconciliationAlerts:(state.issues??[]).filter(i=>i.status==="superseded"&&i.supersession?.lateReceipt).map(i=>({id:i.id,projectId:i.projectId,title:i.title,issueUrl:i.supersession.lateReceipt.url,observedAt:i.supersession.lateReceipt.receipt.observedAt})),deliveryAlerts:projects.map(p=>terminalDeliveryAttention(state,p)).filter(Boolean),ciMonitoring:projects.map(p=>({projectId:p.id,...ciMonitoring(p,now)})),projectActions:projects.map(p=>{
   const pending=attention.filter(x=>x.projectId===p.id),activeIssue=(state.issues||[]).find(x=>x.id===p.queueControl?.activeIssueId&&x.projectId===p.id);
   const queue=(state.issues||[]).filter(x=>x.projectId===p.id&&x.queued===true);
   const next=pending[0]||null;
   return {projectId:p.id,attentionCount:pending.length,nextAction:next,activeIssueId:activeIssue?.id||null,activeIssueTitle:activeIssue?.title||null,queuedCount:queue.length,sourceIssue:activeIssue?.external?.url||null,sourcePR:activeIssue?.external?.prUrl||null,sourceChecks:activeIssue?.external?.checksUrl||null,ownerDecisionMissing:p.worker?.taskId===activeIssue?.id&&p.worker?.phase==="paused"&&p.worker?.hold?.ownerInputRequired===true&&!((state.questions||[]).some(q=>q.projectId===p.id&&q.scope&&questionScopeCurrent(state,p,q)&&["pending","answered"].includes(q.status)))};
 })};
}
