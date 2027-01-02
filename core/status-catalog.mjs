import {dependencyReadiness} from "./issue-dependencies.mjs";
import {terminalDeliveryAttention} from "./terminal-recovery.mjs";
import {ciSelected} from "./ci-monitor.mjs";
import {releaseProgress} from "./release.mjs";
import {projectObservation} from "./lifecycle.mjs";
import {questionScopeCurrent,evidenceCandidateCurrent} from "./pm-review.mjs";

// The owner-facing vocabulary is independent of retained technical states,
// provider conclusions, and immutable decision outcomes. Never use it as authority.
export const STATUS_CATALOG=Object.freeze(Object.fromEntries([
 ["queued","Queued","waiting"],["working","Working","running"],["verifying","Verifying","stale"],
 ["needs_review","Needs Review","pending"],["deploying","Deploying","pending"],["blocked","Blocked","blocked"],
 ["on_hold","On Hold","paused"],["closed","Closed","complete"],["canceled","Canceled","paused"],
 ["idle","Idle","waiting"],["shelved","Shelved","shelved"]
].map(([key,label,tone])=>[key,Object.freeze({key,label,tone})])));
const view=(key,reason)=>({...STATUS_CATALOG[key],...(reason?{reason}:{})});
const by=(list,id)=>(list||[]).find(v=>v.id===id);
const activeQuestion=(s,p,id)=>(s.questions||[]).some(q=>q.projectId===p.id&&q.status==="pending"&&q.scope?.issueId===id&&questionScopeCurrent(s,p,q));
const currentPM=(s,p,i)=>{const r=by(s.pmReviews,i?.pm?.id);return !!r&&r.status==="pending"&&r.candidate===i.pm.candidate&&(r.candidateType==="evidence_only"?evidenceCandidateCurrent(s,p,i,r):r.source?.provider!=="github"||i.external?.prHead===r.candidate)};
export function selectedStatus(s,p,now){
 const q=p.queueControl||{},id=q.activeIssueId, i=by(s.issues,id),w=p.worker?.taskId===id?p.worker:null,r=releaseProgress(p),ci=ciSelected(p,id);
 if(!id)return null;
 if(i&&!w){const ready=dependencyReadiness(s,i);if(!ready.ready)return view("blocked",ready.reason)}
 if(q.retiringIssueId===id)return view("verifying","Retirement awaiting actual stopped worker and exact provider closure");
 const terminal=terminalDeliveryAttention(s,p);
 if(terminal&&terminal.kind!=="provider_closure")return view(terminal.ownerAction?"needs_review":terminal.kind==="missing_plan"||terminal.kind==="release_blocked"||terminal.kind==="release_target"?"blocked":"verifying",terminal.reason);
 if(r){
  if(r.phase==="blocked")return view("blocked",r.reason);
  if(i?.guideDelivery?.status==="blocked")return view("blocked",i.guideDelivery.production?.reason||i.guideDelivery.candidateObservation?.reason||"Required Guide evidence unavailable");
  if(r.phase==="verified"&&i?.guideDelivery?.status==="candidate_verified"&&i?.release?.plan?.policy!=="source-only-after-pm")return view("verifying","Matching Production Development Field Guide coverage remains to be verified");
  if(r.phase==="restricted")return view("on_hold",r.reason);
  if(r.phase==="target_unverified")return view("blocked",r.reason);
  if(ci.some(o=>o.status==="failed"||o.priorFailure))return view("blocked","Required CI failure; remediation pending");
  return view(i?.release?.plan?.policy==="source-only-after-pm"||r.phase==="merged"||r.phase==="verified"?"verifying":"deploying",r.reason);
 }
 if(activeQuestion(s,p,id)||currentPM(s,p,i)||!i&&q.selectedPMStatus==="pending")return view("needs_review","Exact owner decision needed");
 if(ci.some(o=>o.status==="failed"||o.priorFailure))return view("blocked","CI failure; remediation pending");
 const lane=projectObservation({...p,worker:w,queueControl:{...q,pendingDrafts:0,verificationPending:false}},false,now);
 if(w?.phase==="failed")return view("blocked",w.lastSummary||"Worker reported failure");
 if(w?.phase==="cancelled")return view("blocked","Worker stopped; selected issue still requires reconciliation");
 if(w&&["paused","resume_requested"].includes(w.phase)){
  if(w.hold?.ownerInputRequired)return view("blocked","Owner input is needed; awaiting scoped decision card");
  if(w.hold?.requiresOwnerResume)return view("on_hold",w.hold.reason);
  if(ci.some(o=>o.status==="unavailable"||o.status==="interrupted"))return view("blocked","Required runner unavailable or interrupted");
  if(ci.some(o=>o.status==="pending"||o.status==="verification_pending")||/\b(ci|qualification|verification|checks|test)\b/i.test(w.hold?.reason||""))return view("verifying",w.hold?.reason);
  return view("on_hold",w.hold?.reason||lane.reason);
 }
 if(w?.phase==="hold_ready")return view("queued",lane.reason);
 if(lane.activeWorker&&w)return view("working",lane.reason);
 if(lane.leaseExpired||w?.phase==="recovery_requested")return view("verifying",lane.reason);
 if(i?.guideDelivery?.status==="blocked")return view("blocked",i.guideDelivery.production?.reason||i.guideDelivery.candidateObservation?.reason||"Required Guide evidence unavailable");
 if(w?.phase==="succeeded"&&i?.guideDelivery?.status==="pending")return view("verifying","Matching current candidate Development Field Guide verification pending");
 if(w?.phase==="succeeded")return view("verifying",terminal?.reason||lane.reason);
 if(q.selectedPMStatus==="changes_requested"||q.selectedPMStatus==="superseded")return view("queued",lane.reason);
 if(ci.some(o=>o.status==="unavailable"||o.status==="interrupted"))return view("blocked","Required runner unavailable or interrupted");
 if(ci.length)return view("verifying","Exact checks pending");
 // A selected but unstarted issue is not a live worker. A fresh attributed
 // observation on its exact stream may state why dispatch is waiting, without
 // changing eligibility, queue order or creating a worker lease.
 const stream=by(s.workstreams,"issue:"+id),at=Date.parse(stream?.updatedAt),selectedAt=Date.parse(i?.selectedAt??i?.selection?.observedAt),current=Date.parse(now);
 if(!w&&stream?.projectId===p.id&&stream.reportSource==="agent-report"&&stream.reporterId&&Number.isFinite(at)&&Number.isFinite(selectedAt)&&at>=selectedAt&&at<=current+120000&&current-at<=86400000){
  if(stream.status==="blocked")return view("blocked",stream.nextStep||"Attributed blocker; awaiting reconciliation");
  if(stream.status==="waiting"||stream.status==="queued")return view("queued",stream.nextStep||"Awaiting actual worker start");
 }
 return view("queued",w?lane.reason:"Selected issue awaiting actual worker start");
}
export function projectStatus(s,p,now,hasPending=false){
 if(p.status==="shelved")return view("shelved","Intentionally shelved");
 const selected=selectedStatus(s,p,now);if(selected)return selected;
 const q=p.queueControl||{};
 if(hasPending||q.pendingDrafts)return view("needs_review","Owner action pending");
 const legacy=projectObservation(p,false,now);if(legacy.activeWorker)return view("working",legacy.reason);if(legacy.leaseExpired||p.worker?.phase==="recovery_requested")return view("verifying",legacy.reason);if(["paused","resume_requested"].includes(p.worker?.phase))return view("on_hold",legacy.reason);if(p.worker?.phase==="hold_ready")return view("queued",legacy.reason);
 if(q.verificationPending){const pending=(s.issues||[]).filter(i=>i.projectId===p.id).map(i=>issueStatus(s,i,now));if(pending.some(x=>x.key==="blocked"))return view("blocked","Provider source receipt or eligibility reconciliation required");if(pending.some(x=>x.key==="queued"))return view("queued","Awaiting required provider source check");return view("blocked","Provider source receipt reconciliation required");}
 if(q.plannedBlocked)return view("blocked",q.plannedBlocked.reason);
 if(q.queuedCount||q.approvedDrafts||q.changesRequested)return view("queued","Awaiting eligible issue or revised draft");
 if(p.status==="complete"&&!p.worker?.terminal&&!p.adoptedTerminal)return view("verifying","Legacy reported completion needs verified evidence");
 if(p.worker?.phase==="failed"&&!p.worker?.terminal)return view("verifying","Unverified prior failure");
 return view("idle","No active or queued issue");
}
export function issueStatus(s,i,now){
 const p=by(s.projects,i.projectId),q=p?.queueControl||{},root=i.batchRootId||i.id;
 if(i.status==="closed"){if(q.activeIssueId===i.id&&q.activeBatch&&(q.activeBatch.issueIds||[]).some(id=>by(s.issues,id)?.status!=="closed"))return selectedStatus(s,p,now)||view("verifying","Remaining batch member closure required");return view("closed","Required verified closure recorded");}
 if(i.status==="retired"||i.status==="superseded")return view("canceled","Ended without delivery; history retained");
 if(i.status==="duplicate_pending")return view(i.duplicatePreflight?.draft?.outcome==="unavailable"||i.duplicatePreflight?.draft?.outcome==="ambiguous"?"blocked":"queued",i.duplicatePreflight?.draft?.reason||"Repository duplicate check required before draft review");
 if(i.status==="duplicate_match")return view("on_hold","Existing matching provider issue; use existing tracking or receipt-only Import Issue");
 if(i.status==="approved"&&["match","ambiguous","unavailable"].includes(i.duplicatePreflight?.create?.outcome))return view("blocked",i.duplicatePreflight.create.reason);
 if(i.status==="draft")return view("needs_review","Issue Draft Approval");
 if(i.status==="adoption_pending"||i.status==="verification_pending")return view("blocked","Exact provider receipt required; no verified active work");
 if(i.status==="approved"||i.status==="changes_requested")return view("queued","Awaiting provider or draft revision");
 if(p?.status==="shelved")return view("on_hold","Project shelved");
 if(i.status==="open"&&(!p?.worker||p.worker.taskId!==root)){const readiness=dependencyReadiness(s,i);if(!readiness.ready)return view("blocked",readiness.reason)}
 if(q.activeIssueId===root)return selectedStatus(s,p,now)||view("verifying");
 if(i.status==="open"&&(i.queued||i.queuePending||i.plannedBatchId))return view("queued",i.queuePending?"Awaiting queue capacity":"Awaiting eligible issue and actual worker start");
 return view(i.status==="open"?"on_hold":"verifying","No verified current active selection");
}
export function streamStatus(s,w,observation,now){
 const i=by(s.issues,w.id?.startsWith("issue:")?w.id.slice(6):w.workerRun?.taskId);
 if(i)return issueStatus(s,i,now);
 const status=observation?.effectiveStatus||w.status;if(status==="running"&&w.workerRun?.retained&&w.workerRun.phase==="running")return view("working","Authenticated current lease");
 return view(({queued:"queued",running:"verifying",blocked:"blocked",paused:"on_hold",waiting:"queued",stale:"verifying",verified:"verifying"})[status]||"verifying","Reported status; not provider delivery authority");
}
export function reviewStatus(r){return r.status==="pending"?view("needs_review"):r.status==="draft"?view("queued"):null}
export function eventStatus(raw,type=""){
 // Historical observations have their own literal event vocabulary. They
 // must never be rendered as a current issue/worker lifecycle inference.
 if(raw==="open")return type==="queue.add"?view("queued"):type==="queue.start"?{key:"selected",label:"Selected",tone:"waiting"}:{key:"open",label:"Issue Open",tone:"complete"};
 const labels={queued:["Queued","waiting"],running:["Running","running"],blocked:["Blocked","blocked"],paused:["Paused","paused"],waiting:["Waiting","waiting"],stale:["Stale","stale"],verified:["Verified","complete"],closed:["Closed","complete"],retired:["Retired","paused"],superseded:["Superseded","paused"],draft:["Draft","waiting"],pending:["Pending","pending"],adoption_pending:["Adoption Pending","waiting"],verification_pending:["Reconciliation Pending","stale"],merged:["Merged","complete"],qualified:["Qualified","complete"],prepared:["Prepared","complete"],publishing:["Publishing","pending"],canceled:["Canceled","paused"],cancelled:["Canceled","paused"],recorded:["Recorded","complete"],reported:["Reported","waiting"],captured:["Captured","complete"],created:["Created","complete"],decided:["Decision Recorded","complete"],answered:["Response Recorded","complete"],approved:["Approved","complete"],changes_requested:["Changes Requested","pending"],unavailable:["Unavailable","blocked"],failed:["Failed","blocked"],passed:["Passed","complete"],purged:["Removed","paused"],retirement_pending:["Retirement Pending","pending"],succeeded:["Succeeded","complete"]};
 const [label,tone]=Object.hasOwn(labels,raw)?labels[raw]:labels.reported;return {key:Object.hasOwn(labels,raw)?raw:"reported",label,tone};
}
