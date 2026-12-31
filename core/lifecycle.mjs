import {releaseProgress} from "./release.mjs";
import {APIError} from "./state.mjs";
export const LEASE_MS=5*60*1000;
export const FRESH_MS=60*1000;
export const TERMINAL=new Set(["succeeded","failed","cancelled"]);
const reject=message=>{throw new APIError(message,409);};
export const ownsRun=w=>!!w&&!TERMINAL.has(w.phase);
export function leaseFresh(w,now){
 const lease=Date.parse(w?.leaseExpiresAt),seen=Date.parse(w?.lastHeartbeatAt),n=Date.parse(now);
 return Number.isFinite(lease)&&Number.isFinite(seen)&&Number.isFinite(n)&&seen<=n&&n<lease;
}
function exact(w,p){return w&&w.runId===p.runId&&w.taskId===p.taskId&&w.generation===p.generation;}
function checkpoint(w,p,now){if(!p.checkpointId||!p.evidenceUrl)reject("Checkpoint acknowledgement needs an exact checkpoint ID and evidence");w.checkpoint={id:p.checkpointId,evidenceUrl:p.evidenceUrl,observedAt:p.observedAt,recordedAt:now};}
function freshObservation(p,now){const delta=Date.parse(now)-Date.parse(p.observedAt);if(!Number.isFinite(delta)||delta>FRESH_MS||delta< -FRESH_MS)reject("Lease operation requires a fresh worker observation");}
function renew(w,now){w.lastHeartbeatAt=now;w.leaseExpiresAt=new Date(Date.parse(now)+LEASE_MS).toISOString();}
function finalizeShelf(project){if(project.shelfRequested){project.beforeShelfStatus=project.status==="shelved"?"waiting":project.status;project.status="shelved";project.shelfRequested=false;}}
function holdText(v,name){if(typeof v!=="string"||!v.trim()||v.length>300)reject("Provide "+name);return v.trim();}
function requestPause(w,now,uuid,reason,resumeCondition){w.phase="pause_requested";w.control={id:uuid(),action:"pause",requestedAt:now,reason:holdText(reason,"pause reason"),resumeCondition:holdText(resumeCondition,"resume condition")};}
function retainHold(w,p,now,reason,resumeCondition,source){w.hold={reason:holdText(reason,"hold reason"),resumeCondition:holdText(resumeCondition,"resume condition"),checkpointId:w.checkpoint.id,observedAt:p.observedAt,recordedAt:now,source,requiresOwnerResume:source!=="worker-report"};w.phase="paused";w.leaseExpiresAt=null;w.control=null;}
export function shelfProject(project,action,now,uuid=()=>crypto.randomUUID()){
 const w=project.worker;
 if(action==="shelf"){
  if(project.status==="shelved"||project.shelfRequested)reject("Project is already shelved or awaiting acknowledgement");
  project.shelfRequested=true;
  if(ownsRun(w)&&!["paused","hold_ready"].includes(w.phase)){
   if(!["pause_requested","cancel_requested"].includes(w.phase))requestPause(w,now,uuid,"Owner requested shelving","Unshelve and request resume from the retained checkpoint");
  }else{if(["paused","hold_ready"].includes(w?.phase)&&w.hold){w.hold.requiresOwnerResume=true;w.phase="paused";}finalizeShelf(project);}
 }else{
  if(project.shelfRequested){project.shelfRequested=false;return;} // Do not reverse an already requested worker pause.
  if(project.status!=="shelved")reject("Project is not shelved");
  project.status=["active","waiting","complete"].includes(project.beforeShelfStatus)?project.beforeShelfStatus:"waiting";
  delete project.beforeShelfStatus;
 }
}
export function controlWorker(project,p,now,uuid=()=>crypto.randomUUID()){
 const w=project.worker;
 if(!ownsRun(w)||!exact(w,p))reject("Worker control does not match the active task and generation");
 const action=p.action;
 if(project.queueControl?.retiringIssueId===w.taskId&&action!=="cancel")reject("Retirement is stopping this root; no resume or recovery");
 if(action==="pause"){
  if(!["running","resume_requested","recovery_requested"].includes(w.phase))reject("Worker cannot pause in this phase");
  requestPause(w,now,uuid,p.reason,p.resumeCondition);
 }else if(action==="resume"){
  if(project.status==="shelved"||project.shelfRequested||w.phase!=="paused"||!w.checkpoint)reject("Unshelve and obtain a verified checkpoint before requesting resume");
  w.phase="resume_requested";w.control={id:uuid(),action:"resume",requestedAt:now};
 }else if(action==="recover"){
  if(project.status==="shelved"||project.shelfRequested||w.phase!=="running"||leaseFresh(w,now)||!w.checkpoint)reject("Only an expired owned run with a checkpoint can request recovery");
  if(!p.evidenceUrl)reject("Recovery requires evidence of reconciliation");
  w.phase="recovery_requested";w.control={id:uuid(),action:"recover",requestedAt:now,evidenceUrl:p.evidenceUrl};
 }else if(action==="cancel"){
  if(w.phase==="cancel_requested")reject("Cancellation already requested");
  w.phase="cancel_requested";w.control={id:uuid(),action:"cancel",requestedAt:now};
 }else reject("Unsupported control");
}
export function workerReceipt(w){return {taskId:w.taskId,runId:w.runId,generation:w.generation,lastSeq:w.lastSeq,phase:w.phase,leaseExpiresAt:w.leaseExpiresAt??null,checkpointId:w.checkpoint?.id??null,requestedAction:w.control?.action??null,controlId:w.control?.id??null,holdReason:w.hold?.reason??null,resumeCondition:w.hold?.resumeCondition??null,holdRequiresOwnerResume:w.hold?.requiresOwnerResume??null,ownerInputRequired:w.hold?.ownerInputRequired??false,...w.deliveryPolicyVersion?{deliveryPolicyVersion:w.deliveryPolicyVersion}:{},...w.deliveryWaveVersion?{deliveryWaveVersion:w.deliveryWaveVersion}:{}};}
export function applyWorkerReport(project,stream,p,owner,now){
 let w=project.worker;const op=p.op;
 const bound=exact(w,p)&&w.reporterId===owner.id&&w.workstreamId===stream.id;
 if(op==="observe"){
  if(!bound)throw new APIError("Worker is outside scope",403);return {readOnly:true,worker:workerReceipt(w)};
 }
 if(op==="start"){
  freshObservation(p,now);
  if(project.queueControl?.retiringIssueId===p.taskId)reject("Owner retirement fences this selected root");
  if(project.queueControl&&(project.queueControl.activeIssueId!==p.taskId||project.queueControl.activeWorkstreamId!==stream.id))reject("Worker task and workstream must match the selected managed issue root");
  if(project.status==="shelved"||project.shelfRequested)reject("Shelved or transitioning project cannot start work");
  if(ownsRun(w)||stream.workerRun?.retained)reject("Project already has a retained worker; no duplicate dispatch");
  if(stream.status==="paused")reject("Owner must resume a manually paused workstream before start");
  if(p.generation!==(w?.generation??0)+1||p.seq!==0)reject("Start requires next project generation and sequence zero");
  if(w?.runId===p.runId)reject("Reuse of prior run ID is not allowed");
  w={taskId:p.taskId,runId:p.runId,generation:p.generation,workstreamId:stream.id,reporterId:owner.id,reporterLabel:owner.label,phase:"running",startedAt:now,checkpoint:null,control:null,...owner.deliveryPolicyVersion===1&&project.queueControl?.activeIssueId===p.taskId?{deliveryPolicyVersion:1,...owner.deliveryWaveVersion===1?{deliveryWaveVersion:1}:{}}:{}};
  project.worker=w;renew(w,now);
 }else{
  if(!bound)throw new APIError("Worker is outside scope",403);
  if(!ownsRun(w))reject("Worker already reached a terminal state");
  if(p.seq<=w.lastSeq||Date.parse(p.observedAt)<Date.parse(w.lastObservedAt))reject("Stale or out-of-order worker observation");
  if(["pause_ack","resume_ack","recover_ack","cancel_ack"].includes(op)&&(!w.control?.id||p.controlId!==w.control.id))reject("Acknowledgement does not match the current exact control request");
  if(op==="heartbeat"||op==="checkpoint"){
   freshObservation(p,now);
   if(!["running","pause_requested","cancel_requested"].includes(w.phase)||!leaseFresh(w,now))reject("Lease expired or worker not running; retained ownership needs reconciliation");
   if(op==="checkpoint")checkpoint(w,p,now);
   renew(w,now);
  }else if(op==="hold"){
   freshObservation(p,now);
   if(w.phase!=="running"||!leaseFresh(w,now))reject("Only a currently leased worker can acknowledge an intentional hold");
   checkpoint(w,p,now);retainHold(w,p,now,p.holdReason,p.resumeCondition,"worker-report");if(p.ownerInputRequired===true)w.hold.ownerInputRequired=true;
  }else if(op==="pause_ack"){
   if(w.phase!=="pause_requested")reject("Pause was not requested");
   checkpoint(w,p,now);retainHold(w,p,now,w.control.reason,w.control.resumeCondition,"owner-request-acknowledged");finalizeShelf(project);
  }else if(op==="hold_ready"||op==="hold_resume"){
   freshObservation(p,now);
   if((op==="hold_ready"?w.phase!=="paused":!["paused","hold_ready"].includes(w.phase))||w.hold?.source!=="worker-report"||w.hold.requiresOwnerResume||!w.checkpoint||p.checkpointId!==w.checkpoint.id||!p.evidenceUrl||project.status==="shelved"||project.shelfRequested)reject("Worker-origin hold resume requires matching checkpoint and condition evidence without owner pause or shelf");
   if(op==="hold_ready"){w.phase="hold_ready";w.hold.readyEvidenceUrl=p.evidenceUrl;w.hold.readyAt=now;w.leaseExpiresAt=null;}else{w.phase="running";w.control=null;delete w.hold;renew(w,now);}
  }else if(op==="resume_ack"||op==="recover_ack"){
   freshObservation(p,now);
   const expected=op==="resume_ack"?"resume_requested":"recovery_requested";
   if(w.phase!==expected||!w.checkpoint||p.checkpointId!==w.checkpoint.id||project.status==="shelved"||project.shelfRequested)reject("Resume or recovery does not match the requested checkpoint");
   w.phase="running";w.control=null;delete w.hold;renew(w,now);
  }else if(["success","failure","cancel_ack"].includes(op)){
   if(!p.evidenceUrl)reject("Terminal result requires evidence");
   if(op==="cancel_ack"&&w.phase!=="cancel_requested")reject("Cancellation was not requested");
   if(op!=="cancel_ack"&&!(["running","pause_requested","cancel_requested"].includes(w.phase)))reject("Worker must be executing or stopping to report this outcome");
   w.phase=op==="success"?"succeeded":op==="failure"?"failed":"cancelled";w.control=null;w.leaseExpiresAt=null;
   w.terminal={outcome:w.phase,observedAt:p.observedAt,recordedAt:now,evidenceUrl:p.evidenceUrl,summary:p.summary,seq:p.seq};
   finalizeShelf(project);
  }else reject("Unsupported worker operation");
 }
 w.lastSeq=p.seq;w.lastObservedAt=p.observedAt;w.lastSummary=p.summary;
 if(p.evidenceUrl)w.evidenceUrl=p.evidenceUrl;
 stream.workerRun={taskId:w.taskId,runId:w.runId,generation:w.generation,retained:ownsRun(w),phase:w.phase,leaseExpiresAt:w.leaseExpiresAt??null};
 stream.status=w.phase==="succeeded"?"verified":w.phase==="failed"?"blocked":w.phase==="cancelled"||w.phase==="paused"?"paused":w.phase==="hold_ready"?"waiting":"running";
 stream.updatedAt=p.observedAt;stream.nextStep=p.summary;stream.reporterId=owner.id;stream.reporterLabel=owner.label;stream.reportSource="agent-report";
 if(p.evidenceUrl)stream.evidenceUrl=p.evidenceUrl;
 return {worker:workerReceipt(w),context:{entityId:stream.id,title:stream.title,status:stream.status,nextStep:stream.nextStep,worker:structuredClone(w)}};
}
export const LANES=["needs_me","actively_working","on_hold","waiting","releasing","verification_pending","completed","shelved"];
export function projectObservation(project,hasPendingReview,now){
 const w=project.worker;let lane="waiting",reason="No current worker lease";
 if(project.status==="shelved"){lane="shelved";reason="Shelved; existing history retained";}
 else if(hasPendingReview||project.queueControl?.pendingDrafts){lane="needs_me";reason=project.queueControl?.pendingDrafts?"Issue Draft Approval required":"Review awaiting owner feedback";}
 else if(w&&ownsRun(w)){
  if(["running","pause_requested","cancel_requested"].includes(w.phase)){
   if(leaseFresh(w,now)){lane="actively_working";reason=w.phase==="running"?"Current authenticated worker lease":w.phase==="pause_requested"?"Pause requested; worker still retained":"Cancellation requested; worker still retained";}
   else if(w.phase==="cancel_requested"&&w.leaseExpiresAt===null){lane="waiting";reason="Cancellation requested; awaiting worker acknowledgement";}
   else{lane="verification_pending";reason="Worker lease expired; retained ownership needs reconciliation";}
  }else if(w.phase==="recovery_requested"){lane="verification_pending";reason="Recovery requested; awaiting exact worker acknowledgement";}
  else if(w.phase==="paused"||w.phase==="resume_requested"){lane="on_hold";reason=w.phase==="paused"?"Checkpoint acknowledged; intentional hold":"Resume requested; checkpointed worker remains on hold";}
  else if(w.phase==="hold_ready"){lane="waiting";reason="Resource ready; awaiting actual worker continuation";}
  else{lane="waiting";reason="Awaiting worker acknowledgement";}
 }else if(project.queueControl?.retiringIssueId){lane="verification_pending";reason="Owner retirement approved; awaiting exact stopped worker and provider closure";}
 else if(project.queueControl?.verificationPending){lane="verification_pending";reason="Provider issue creation awaiting verified source receipt";}
 else if(project.queueControl?.activeIssueId){const release=releaseProgress(project);lane=release?"releasing":"waiting";reason=release?.reason??(project.queueControl.selectedPMStatus==="changes_requested"?"PM feedback received; awaiting revised candidate":project.queueControl.selectedPMStatus==="superseded"?"Source changed; awaiting fresh PM Testing Showcase":w?.taskId===project.queueControl.activeIssueId&&w?.phase==="succeeded"?"Worker succeeded; awaiting verified issue closure":"Selected issue awaiting actual worker start");}
 else if(project.queueControl?.queuedCount){lane="waiting";reason="Issues queued; source and selection checks apply";}
 else if(project.queueControl?.approvedDrafts){lane="waiting";reason="Draft approved; awaiting scoped provider adapter";}
 else if(project.queueControl?.changesRequested){lane="waiting";reason="Draft changes requested; awaiting revision";}
 else if(project.queueControl?.lastRetirement&&Date.parse(project.queueControl.lastRetirement.completedAt)>=Math.max(Date.parse(w?.terminal?.recordedAt)||0,Date.parse(project.adoptedTerminal?.observedAt)||0)){reason="Selected root retired; not a successful completion";}
 else if(!ownsRun(w)&&project.adoptedTerminal&&(!w?.terminal?.recordedAt||Date.parse(project.adoptedTerminal.observedAt)>=Date.parse(w.terminal.recordedAt))){lane="completed";reason="Adopted exact candidate closed using attributed prior qualification; no fabricated worker run";}
 else if(w?.phase==="succeeded"){lane="completed";reason="Latest task has an attributed terminal success receipt";}
 else if(w?.phase==="failed"){reason="Latest task reported failure";}
 else if(w?.phase==="cancelled"){reason="Latest task cancellation acknowledged";}
 else if(project.status==="complete"){lane="verification_pending";reason="Legacy completion reported without a verified terminal receipt";}
 const expired=ownsRun(w)&&["running","pause_requested","cancel_requested"].includes(w.phase)&&w.leaseExpiresAt!==null&&!leaseFresh(w,now);
 return {lane,reason,...lane==="releasing"?{releaseLabel:releaseProgress(project)?.label}: {},needsOwner:!!(hasPendingReview||project.queueControl?.pendingDrafts),activeWorker:ownsRun(w)&&["running","pause_requested","cancel_requested"].includes(w.phase)&&leaseFresh(w,now),leaseExpired:!!expired,shelfPending:!!project.shelfRequested,observedAt:now};
}
