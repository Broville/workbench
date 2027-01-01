import {fixtureAction} from './fixtures/duplicate-qualified.mjs';
import test from "node:test";
import assert from "node:assert/strict";
import {applyAction,demoState} from "../core/state.mjs";
import {applyReport} from "../core/report.mjs";
import {terminalDeliveryAttention,recordTerminalAlert} from "../core/terminal-recovery.mjs";
import {presentState} from "../core/status.mjs";
import {actionGuards,guardedAction} from "../core/action-preconditions.mjs";
const now="2026-06-01T00:05:00.000Z",prior="2026-06-01T00:01:00.000Z",base="https://github.com/example/atlas",head="a".repeat(40),tree="b".repeat(40),merged="c".repeat(40),parent="d".repeat(40),guide="https://guide.example.test";
const act=(s,type,payload,at=now)=>fixtureAction(s,{revision:s.revision,type,payload},{now:at});
const grant={id:"fixture",label:"Fictional Reporter",projects:["atlas"],types:["issue.adapter","worker.lifecycle","delivery.guide","delivery.practice"],workstreams:[]};
const receipt=(i,state="open",extra={})=>({provider:"github",repositoryId:"101",externalId:"999",number:1,url:base+"/issues/1",state,title:i.approval.title,body:i.approval.body+"\n\n<!-- workbench-request:"+i.id+" -->",marker:"<!-- workbench-request:"+i.id+" -->",observedAt:now,evidenceUrl:base+"/issues/1",matches:1,prUrl:base+"/pull/2",prNumber:2,prIssueId:"999",prHead:head,checksUrl:base+"/pull/2/checks",checksHead:head,...extra});
const send=(s,x)=>applyReport(s,{observedAt:now,...x},grant,{now});
async function setup(){
 let s=demoState(),p=s.projects[0];p.identity={provider:"github",externalId:"101"};p.sourceUrl=base;
 s=act(s,"intake.request",{projectId:"atlas",channel:"chat",sourceId:"fixture",text:"Fix fictional state",scopes:[{title:"Fix fictional state",body:"## Acceptance Criteria\n- [ ] Verify fictional output."}]},prior);let i=s.issues[0];
 s=act(s,"issue.approve",{projectId:"atlas",issueId:i.id,draftRevision:1,title:i.title,body:i.body},prior);
 s=(await send(s,{type:"issue.adapter",reportId:"open",projectId:"atlas",issueId:i.id,draftRevision:1,op:"lookup",receipt:receipt(s.issues[0])})).state;
 s=act(s,"queue.start",{projectId:"atlas",issueId:i.id,queueRevision:s.projects[0].queueControl.revision});
 grant.workstreams=["issue:"+i.id];const w={type:"worker.lifecycle",projectId:"atlas",workstreamId:"issue:"+i.id,taskId:i.id,runId:"fictional-work",generation:1,summary:"Fictional test"};
 s=(await send(s,{...w,op:"start",seq:0,reportId:"start"})).state;s=(await send(s,{...w,op:"success",seq:1,reportId:"success",evidenceUrl:base+"/pull/2"})).state;
 i=s.issues[0];p=s.projects[0];p.guideLink={revision:1,known:{identity:p.identity,sourceUrl:base,url:guide},observation:{identity:p.identity,sourceUrl:base,url:guide,status:"exists",access:"public_verified",observedAt:now,coverage:[{environment:"Production",release:"1.0",source:head,tree,deploymentId:"dep1",status:"current",evidenceUrl:guide}]}};
 i.guideDelivery={status:"candidate_verified",candidateProof:{status:"verified",candidate:head,candidateTree:tree,prUrl:i.external.prUrl,worker:{runId:p.worker.runId,generation:p.worker.generation}}};
 return s;
}
const facts={tree,mergeSha:merged,parents:[parent,head],mergedAt:"2026-06-01T00:03:00.000Z",releaseSource:head,deploymentId:"dep1",deployedAt:"2026-06-01T00:04:00.000Z",healthy:true,dataPreserved:true,accessPreserved:true,qualificationUrl:base+"/pull/2/checks",releaseUrl:"https://app.example.test",mergeUrl:base+"/commit/"+merged,checks:[{label:"Exact checks",candidate:head,status:"passed",required:true,evidenceUrl:base+"/pull/2/checks"}],priorApproval:{channel:"chat",sourceId:"fictional-actual-prior-decision",approvedAt:"2026-06-01T00:02:00.000Z",quote:"I approve exact fictional candidate."}};
function observe(s,x={},extra={},id="recovery"){const i=s.issues[0];return send(s,{type:"issue.adapter",op:"recover_observe",reportId:id,projectId:"atlas",issueId:i.id,draftRevision:1,receipt:receipt(i,"closed",{stateReason:"completed",...extra}),recovery:{...facts,...x}})}
function confirm(s,extra={}){const i=s.issues[0],p=s.projects[0];return {projectId:"atlas",issueId:i.id,queueRevision:p.queueControl.revision,draftRevision:1,candidate:head,sourceId:facts.priorApproval.sourceId,confirm:true,...extra};}
test("actual terminal missing plan alerts once and retains actionable stage without fake owner review",async()=>{
 let s=await setup(),p=s.projects[0],i=s.issues[0];const a=terminalDeliveryAttention(s,p);assert.equal(a.kind,"missing_plan");assert.equal(presentState(s,now).projects[0].presentationStatus.key,"blocked");assert.equal(s.events.filter(e=>e.deliveryAlertKey===a.key).length,1);
 s=(await send(s,{type:"issue.adapter",reportId:"refresh",projectId:"atlas",issueId:i.id,draftRevision:1,op:"lookup",receipt:receipt(i)})).state;assert.equal(s.events.filter(e=>e.deliveryAlertKey===a.key).length,1);
 const alt=structuredClone(s),v=alt.issues[0],q=alt.projects[0];v.deliveryPractice={runs:[{scope:{worker:{runId:q.worker.runId,generation:q.worker.generation}}}]};v.guideDelivery.status="pending";assert.equal(terminalDeliveryAttention(alt,q).kind,"candidate_guide");v.guideDelivery.status="candidate_verified";assert.equal(terminalDeliveryAttention(alt,q).kind,"missing_pm");
 assert.equal(presentState(s,now).commandDeck.deliveryAlerts[0].key,a.key);
});
test("already completed exact provider receipt cannot close without current authenticated reconciliation; one guarded owner action retains actual prior decision",async()=>{
 let s=await setup();await assert.rejects(send(s,{type:"issue.adapter",op:"lookup",reportId:"ordinary-close",projectId:"atlas",issueId:s.issues[0].id,draftRevision:1,receipt:receipt(s.issues[0],"closed",{stateReason:"completed"})}),/PM Testing approval/);
 let result=await observe(s);s=result.state;assert.equal(result.receipt.executionPermit,false);assert.equal(result.receipt.mergeAuthorized,false);assert.equal(s.issues[0].status,"open");assert.equal(terminalDeliveryAttention(s,s.projects[0]).kind,"manual_reconciliation");
 assert.throws(()=>act(s,"issue.reconcile_completed",confirm(s,{candidate:"f".repeat(40)})),/Fresh exact/);
 const guards=await actionGuards(s),input=confirm(s);const action={revision:s.revision,type:"issue.reconcile_completed",payload:input,actionId:crypto.randomUUID(),guardToken:guards["retirement:"+s.issues[0].id]};
 const next=await guardedAction(s,action,{now});assert.equal(next.issues[0].status,"closed");assert.equal(next.projects[0].queueControl.activeIssueId,null);assert.equal(next.issues[0].manualRecovery.decision.priorApproval.approvedAt,facts.priorApproval.approvedAt);assert.equal(next.issues[0].manualRecovery.decision.recordedAt,now);assert.equal(next.issues[0].manualRecovery.decision.mergeAuthorized,false);assert.equal((next.pmReviews||[]).length,0);
 assert.equal(await guardedAction(next,action,{now}),next);
});
test("recovery rejects stale/changed/foreign/unapproved evidence and never relabels prospective qualification",async()=>{
 const s=await setup();
 await assert.rejects(observe(s,{}, {stateReason:"not_planned"}),/completed provider/);
 await assert.rejects(observe(s,{tree:"e".repeat(40)}),/Candidate|candidate/);
 await assert.rejects(observe(s,{checks:[{...facts.checks[0],status:"failed"}]}),/Exact prior manual/);
 await assert.rejects(observe(s,{priorApproval:{...facts.priorApproval,approvedAt:"2026-06-01T00:04:00.000Z"}}),/Exact prior manual/);
 const a=(await observe(s)).state;
 await assert.rejects(observe(a,{priorApproval:{...facts.priorApproval,quote:"Changed"}},{},"changed"),/immutable/);
 assert.throws(()=>act(a,"issue.reconcile_completed",confirm(a),"2026-06-01T00:11:00.000Z"),/Fresh exact/);
 const wrong=structuredClone(a);wrong.projects[0].guideLink.observation.coverage[0].deploymentId="other";assert.throws(()=>act(wrong,"issue.reconcile_completed",confirm(wrong)),/Fresh exact/);
});

test("verified release suppresses stale worker summary in current progress and retains historic text separately",async()=>{
 let s=await setup(),p=s.projects[0],i=s.issues[0];
 p.worker.lastSummary="Old candidate: no approval or release claimed";
 i.pm={id:"pm:fixture",candidate:head,status:"approved"};s.pmReviews=[{id:"pm:fixture",status:"approved",releasePlan:{policy:"current-main-after-pm"}}];i.release={phase:"verified",plan:{policy:"current-main-after-pm"}};p.queueControl.selectedPMStatus="approved";p.queueControl.selectedRelease={issueId:i.id,reviewId:i.pm.id,phase:"verified"};
 const progress=presentState(s,now).commandDeck.progress[0];
 assert.equal(progress.summary,"");assert.equal(progress.historicalWorkerSummary,p.worker.lastSummary);assert.equal(progress.reason,"Verified Release · Matching Production Guide Required");
 i.guideDelivery.status="production_verified";const next=presentState(s,now).commandDeck.progress[0];assert.equal(next.reason,"Approved Delivery · Provider Closure Verification Required");assert.equal(next.summary,"");
});

test("same typed release blocker is quiet; distinct verified category on same worker/head is actionable",async()=>{
 let s=await setup(),p=s.projects[0],i=s.issues[0];
 i.pm={id:"pm:fixture",candidate:head,status:"approved"};s.pmReviews=[{id:"pm:fixture",status:"approved",releasePlan:{policy:"current-main-after-pm"}}];
 i.release={phase:"blocked",blocker:{kind:"platform_contract",reason:"Fictional contract missing",evidenceUrl:base+"/pull/2"}};
 const a=terminalDeliveryAttention(s,p);recordTerminalAlert(s,p,now);
 i.release.blocker.reason="Same category, changed explanatory wording";recordTerminalAlert(s,p,now);
 assert.equal(terminalDeliveryAttention(s,p).key,a.key);assert.equal(s.events.filter(e=>e.deliveryAlertKey===a.key).length,1);
 i.release.blocker={kind:"verification",reason:"Fictional live verification failed",evidenceUrl:base+"/pull/2/checks"};
 const b=terminalDeliveryAttention(s,p);recordTerminalAlert(s,p,now);
 assert.notEqual(b.key,a.key);assert.equal(b.evidenceUrl,base+"/pull/2/checks");assert.equal(s.events.filter(e=>e.deliveryAlertKey===b.key).length,1);
 recordTerminalAlert(s,p,now);assert.equal(s.events.filter(e=>e.deliveryAlertKey===b.key).length,1);
});
