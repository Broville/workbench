import {APIError} from "./state.mjs";
import {coverageEvidenceFresh} from "./guide-link.mjs";
const fail=m=>{throw new APIError(m,409)};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const sha=x=>typeof x==="string"&&/^[a-f0-9]{40}$/.test(x);
const exact=(x,fields)=>x&&typeof x==="object"&&!Array.isArray(x)&&Object.keys(x).every(k=>fields.includes(k));
const text=(x,n=1000)=>typeof x==="string"&&!!x.trim()&&x.length<=n;
const https=x=>{try{const u=new URL(x);return u.protocol==="https:"&&!u.username&&!u.password}catch{return false}};
const time=x=>typeof x==="string"&&x.endsWith("Z")&&Number.isFinite(Date.parse(x));
const fresh=(x,now,age=300000)=>time(x)&&Date.parse(x)<=Date.parse(now)+60000&&Date.parse(now)-Date.parse(x)<=age;
const terminal=(p,i)=>p.worker?.taskId===i.id&&p.worker?.phase==="succeeded"&&p.worker.terminal?.outcome==="succeeded"&&p.worker.terminal.seq===p.worker.lastSeq;
const binding=(p,i)=>({issueId:i.id,draftRevision:i.draftRevision,approvedAt:i.approval.approvedAt,target:i.target,externalId:i.external.externalId,candidate:i.external.prHead,prUrl:i.external.prUrl,worker:{runId:p.worker.runId,generation:p.worker.generation,terminal:structuredClone(p.worker.terminal)}});
function selected(p,i){
 return i.status==="open"&&!i.retirement&&!i.pm&&!i.release&&!i.batchRootId&&!p.queueControl?.activeBatch&&p.queueControl?.activeIssueId===i.id&&p.status!=="shelved"&&!p.shelfRequested&&terminal(p,i)&&i.approval?.authority==="authenticated-instance-owner"&&i.approval.draftRevision===i.draftRevision&&i.approval.title===i.title&&i.approval.body===i.body&&same(i.approval.target,i.target)&&same(i.target,{identity:p.identity,sourceUrl:p.sourceUrl})&&i.external?.provider==="github"&&sha(i.external.prHead)&&https(i.external.prUrl)&&https(i.external.checksUrl);
}
function guideMatch(p,x,now){
 const c=p.guideLink?.observation;
 return c?.status==="exists"&&["owner_verified","public_verified"].includes(c.access)&&c.identity?.externalId===p.identity.externalId&&c.sourceUrl===p.sourceUrl&&c.coverage?.some(v=>v.environment.toLowerCase()==="production"&&v.status==="current"&&v.source===x.releaseSource&&v.tree===x.tree&&v.deploymentId===x.deploymentId&&coverageEvidenceFresh(c,v,now)&&https(v.evidenceUrl));
}
// A reporter may attest already-completed facts only. The separate owner
// reconciliation records the prior manual decision; it grants no external action.
export function observeCompletedRecovery(p,i,external,x,now,reporter){
 if(!selected(p,i)||p.worker.reporterId!==reporter||i.external.externalId!==external.externalId||i.external.prHead!==external.prHead||i.external.prUrl!==external.prUrl||external.state!=="closed"||external.stateReason!=="completed"||!fresh(external.receipt.observedAt,now))fail("Recovery requires an exact stopped successful selected root and completed provider receipt");
 if(!exact(x,["tree","mergeSha","parents","mergedAt","releaseSource","deploymentId","deployedAt","healthy","dataPreserved","accessPreserved","qualificationUrl","releaseUrl","mergeUrl","checks","priorApproval"])||!sha(x.tree)||!sha(x.mergeSha)||!Array.isArray(x.parents)||x.parents.length!==2||!sha(x.parents[0])||x.parents[1]!==external.prHead||x.mergeSha===external.prHead||![x.mergeSha,external.prHead].includes(x.releaseSource)||!text(x.deploymentId,200)||x.healthy!==true||x.dataPreserved!==true||x.accessPreserved!==true||![x.qualificationUrl,x.releaseUrl,x.mergeUrl].every(https)||x.mergeUrl!==p.sourceUrl.replace(/\/$/,"")+"/commit/"+x.mergeSha||!Array.isArray(x.checks)||!x.checks.length||x.checks.length>12||!x.checks.some(c=>c.required===true)||x.checks.some(c=>!exact(c,["label","candidate","status","required","evidenceUrl"])||!text(c.label,160)||c.candidate!==external.prHead||c.status!=="passed"||typeof c.required!=="boolean"||!https(c.evidenceUrl))||!time(x.mergedAt)||!time(x.deployedAt)||Date.parse(x.mergedAt)>Date.parse(x.deployedAt)||Date.parse(x.deployedAt)>Date.parse(now)||!exact(x.priorApproval,["channel","sourceId","approvedAt","quote"])||!["chat","voice","workbench"].includes(x.priorApproval.channel)||!text(x.priorApproval.sourceId,160)||!text(x.priorApproval.quote,1000)||!time(x.priorApproval.approvedAt)||Date.parse(x.priorApproval.approvedAt)<Date.parse(i.approval.approvedAt)||Date.parse(x.priorApproval.approvedAt)>Date.parse(x.mergedAt))fail("Exact prior manual decision, actual merge, qualification and verified live delivery evidence required");
 const c=i.guideDelivery?.candidateProof;
 if(!c||c.status!=="verified"||c.candidate!==external.prHead||c.candidateTree!==x.tree||c.prUrl!==external.prUrl||c.worker?.generation!==p.worker.generation||c.worker?.runId!==p.worker.runId||!guideMatch(p,x,now))fail("Exact candidate and current Production Guide evidence required for reconciliation");
 const proof={binding:binding(p,i),external:structuredClone(external),facts:structuredClone(x),reporterId:reporter};
 if(i.manualRecovery){const prior=i.manualRecovery;const stable=v=>({...v,external:{...v.external,receipt:{...v.external.receipt,observedAt:null}}});if(prior.decision||!same(stable(prior.proof),stable(proof)))fail("Retained manual recovery evidence is immutable; changed scope requires investigation");}
 i.manualRecovery={proof,observedAt:now,status:"awaiting_reconciliation"};
 return i.manualRecovery;
}
export function confirmCompletedRecovery(p,i,input,now){
 const r=i.manualRecovery;
 if(!selected(p,i)||!r||r.status!=="awaiting_reconciliation"||!fresh(r.observedAt,now)||!same(r.proof.binding,binding(p,i))||!guideMatch(p,r.proof.facts,now)||input.confirm!==true||input.sourceId!==r.proof.facts.priorApproval.sourceId||input.candidate!==r.proof.binding.candidate||input.draftRevision!==i.draftRevision)fail("Fresh exact already-delivered evidence and owner confirmation of prior manual PM required");
 r.status="reconciled";r.decision={authority:"authenticated-instance-owner",recordedAt:now,priorApproval:structuredClone(r.proof.facts.priorApproval),closureOnly:true,mergeAuthorized:false,productionAuthorized:false,executionPermit:false};
 return r.proof.external;
}
// Stable notification key changes only when the actual blocker/worker/candidate changes.
export function terminalDeliveryAttention(s,p){
 const i=(s.issues||[]).find(x=>x.id===p.queueControl?.activeIssueId&&x.projectId===p.id);
 if(!i||p.status==="shelved"||i.status!=="open"||i.external?.provider!=="github"||!terminal(p,i))return null;
 const w=p.worker,r=(s.pmReviews||[]).find(x=>x.id===i.pm?.id);
 let kind,reason,next,category,evidenceUrl;
 if(i.manualRecovery?.status==="awaiting_reconciliation"){kind="manual_reconciliation";reason="Already Delivered · Prior PM Reconciliation Required";next="Record the exact prior owner decision; do not repeat merge or deployment."}
 else if(r?.status==="pending"||r?.status==="changes_requested"||r?.status==="superseded")return null;
 else if(r?.status==="approved"){
  if(i.release?.phase==="verified"&&i.guideDelivery?.status!=="production_verified"&&i.guideDelivery){kind="production_guide";reason="Verified Release · Matching Production Guide Required";next="Verify and link the exact current Production Guide before closure."}
  else if(!r.releasePlan&&r.candidateType!=="evidence_only"){kind="release_target";reason="Approved PM · Release Target Evidence Required";next="Verify the exact normal delivery target; never repeat an observed completed release."}
  else if(i.release?.phase==="blocked"){kind="release_blocked";category=["platform_confirmation","platform_contract","provider","verification"].includes(i.release.blocker?.kind)?i.release.blocker.kind:"unclassified";evidenceUrl=i.release.blocker?.evidenceUrl;reason=i.release.blocker?.reason||"Actual release blocker";next="Surface the one actual blocker, then resume only with verified next-stage evidence."}
  else if(!r.releasePlan||i.release?.phase==="verified"){kind="provider_closure";reason="Approved Delivery · Provider Closure Verification Required";next="Independently verify the exact provider and submit closure receipt."}
  else return null;
 }else if(i.external?.prHead){
  if(w.deliveryPolicyVersion===1&&![...(i.deliveryPractice?.runs||[]),i.deliveryPractice?.requalification].some(x=>x?.scope?.worker?.runId===w.runId&&x.scope?.worker?.generation===w.generation)){kind="missing_plan";reason="Qualified Worker · Implementation Plan Evidence Missing";next="Investigate retained exact plan; if already delivered use verified manual reconciliation, never invent a prospective plan."}
  else if(i.guideDelivery&&i.guideDelivery.status!=="candidate_verified"){kind="candidate_guide";reason="Qualified Worker · Matching Candidate Guide Required";next="Verify the exact candidate Guide and publish the PM Showcase."}
  else{kind="missing_pm";reason="Qualified Worker · PM Showcase Not Published";next="Publish exact PM Showcase or record the concrete qualification blocker."}
 }else{kind="evidence_scope";reason="Qualified Worker · Evidence-Only Scope And PM Required";next="Verify exact approved read-only scope and unchanged source; publish evidence-only PM, with no fabricated PR."}
 return {key:[p.id,i.id,w.generation,i.external?.prHead??"no-code",kind,...category?[category]:[]].join(":"),kind,...category?{category}:{},projectId:p.id,issueId:i.id,reason,nextStep:next,evidenceUrl:evidenceUrl??w.terminal?.evidenceUrl??i.external?.url,ownerAction:kind==="manual_reconciliation"};
}

export function recordTerminalAlert(s,p,now){
 const a=terminalDeliveryAttention(s,p);
 if(!a||!["missing_plan","manual_reconciliation","release_blocked"].includes(a.kind))return;
 const i=(s.issues||[]).find(x=>x.id===a.issueId);if(!i||i.deliveryAlertKeys?.includes(a.key))return;
 i.deliveryAlertKeys=[...(i.deliveryAlertKeys||[]),a.key].slice(-32);
 s.events??=[];s.events.push({id:"delivery-alert:"+a.key,projectId:p.id,entityId:a.issueId,type:"agent.delivery_attention",summary:a.reason,createdAt:now,evidenceUrl:a.evidenceUrl??"",status:a.ownerAction?"pending":"blocked",nextStep:a.nextStep,deliveryAlertKey:a.key,ownerAction:a.ownerAction});
}
