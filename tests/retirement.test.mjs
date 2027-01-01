import {fixtureAction} from './fixtures/duplicate-qualified.mjs';
import {fixtureSourcePlan,qualifySource} from "./fixtures/source-delivery.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {applyAction,demoState} from "../core/state.mjs";
import {applyReport} from "../core/report.mjs";
import {presentState} from "../core/status.mjs";
import {LocalDatabase} from "../server/local-store.mjs";
import {SqlStore,actionSelectors,reportSelectors} from "../server/store.mjs";
import {createWorker} from "../server/worker.mjs";
const now="2026-12-29T17:00:00.000Z",source="https://github.com/example/retirement",pId="atlas",head="a".repeat(40);
const grant={id:"fictional",label:"Synthetic only",projects:[pId],types:["issue.adapter","worker.lifecycle","pm.showcase","pm.merge_scope","issue.batch"],workstreams:[]};
const act=(s,type,payload)=>fixtureAction(s,{revision:s.revision,type,payload},{now});
const report=(s,p)=>applyReport(s,{observedAt:now,projectId:pId,...p},grant,{now});
const selected=s=>s.projects[0].queueControl.activeIssueId;
const issue=(s,id)=>s.issues.find(x=>x.id===id);
const provider=(i,n,extra={})=>({provider:"github",repositoryId:"101",externalId:String(400+n),number:n,url:source+"/issues/"+n,state:"open",title:i.title,body:i.body+"\n\n<!-- workbench-request:"+i.id+" -->",marker:"<!-- workbench-request:"+i.id+" -->",matches:1,observedAt:now,evidenceUrl:source+"/issues/"+n,...extra});
const adapter=(s,i,op,reportId,extra={})=>report(s,{type:"issue.adapter",reportId,issueId:i.id,draftRevision:i.draftRevision,op,...extra});
async function seed(kind="github",withWorker=true){
 let s=demoState();s.reviews=[];s.projects[0].identity={provider:kind,externalId:kind==="github"?"101":"local-fixture"};s.projects[0].sourceUrl=kind==="github"?source:"";
 s=act(s,"queue.settings",{projectId:pId,queueRevision:0,autoImplementation:true,autoOrder:true});
 for(const [n,title] of [[1,"Fictional obsolete Mac qualification"],[2,"Fictional web-first candidate"]]){
  s=act(s,"intake.request",{projectId:pId,channel:"workbench",sourceId:"fictional-"+n,text:title});
  const i=s.issues.at(-1);s=act(s,"issue.approve",{projectId:pId,issueId:i.id,draftRevision:1,title:i.title,body:i.body});
  if(kind==="github")s=(await adapter(s,i,"lookup","materialize-"+n,{receipt:provider(i,n)})).state;
 }
 const root=s.issues[0],next=s.issues[1];assert.equal(selected(s),root.id);
 const common={type:"worker.lifecycle",workstreamId:"issue:"+root.id,taskId:root.id,runId:"fixture-worker",generation:1,summary:"Fictional only"};
 grant.workstreams=[common.workstreamId,"issue:"+next.id];
 if(withWorker){s=(await report(s,{...common,reportId:"start",op:"start",seq:0})).state;s=(await report(s,{...common,reportId:"hold",op:"hold",seq:1,checkpointId:"fictional-checkpoint",evidenceUrl:"https://example.test/paused",holdReason:"Obsolete qualification",resumeCondition:"Owner determines direction"})).state;}
 return {s,root,next,common};
}
function ownerPayload(s,root,next,extra={}){const p=s.projects[0],w=p.worker?.taskId===root.id?p.worker:null;return {projectId:pId,issueId:root.id,draftRevision:root.draftRevision,queueRevision:p.queueControl.revision,externalId:issue(s,root.id).external.externalId,worker:w?{taskId:w.taskId,runId:w.runId,generation:w.generation,phase:w.phase,checkpointId:w.checkpoint?.id??null}:null,reason:"Owner chose fictional web-first path",replacementIssueId:next?.id??null,confirmRetirement:true,...extra};}
test("owner-authorized retirement cancels retained paused worker, reserves one exact GitHub not_planned closure, retains checkpoint and selects next exactly once",async()=>{
 let {s,root,next,common}=await seed();root=issue(s,root.id);const originalApproval=structuredClone(root.approval),oldCheckpoint=structuredClone(s.projects[0].worker.checkpoint);
 await assert.rejects(adapter(s,root,"retire_scope","no-owner",{retirementId:"bad",receipt:provider(root,1)}),/No current exact owner/);
 await assert.rejects(adapter(s,root,"lookup","arbitrary-closed",{receipt:provider(root,1,{state:"closed",stateReason:"not_planned"})}),/Retirement is distinct/);
 for(const bad of [{confirmRetirement:false},{draftRevision:2},{queueRevision:0},{externalId:"999"},{worker:null},{replacementIssueId:root.id}])assert.throws(()=>act(s,"issue.retire",ownerPayload(s,root,next,bad)));
 s=act(s,"issue.retire",ownerPayload(s,root,next));let r=issue(s,root.id).retirement;
 assert.equal(r.authority,"authenticated-instance-owner");assert.equal(r.replacement.issueId,next.id);assert.equal(s.projects[0].worker.phase,"cancel_requested");assert.equal(selected(s),root.id);
 await assert.rejects(adapter(s,root,"retire_scope","still-live",{retirementId:r.id,receipt:provider(root,1)}),/not acknowledged/);
 assert.throws(()=>act(s,"worker.control",{projectId:pId,taskId:root.id,runId:common.runId,generation:1,action:"resume"}),/Retirement/);
 await assert.rejects(report(s,{...common,reportId:"wrong-cancel",op:"cancel_ack",seq:2,controlId:"wrong",evidenceUrl:"https://example.test/stopped"}),/exact control/);
 s=(await report(s,{...common,reportId:"cancel",op:"cancel_ack",seq:2,controlId:s.projects[0].worker.control.id,evidenceUrl:"https://example.test/stopped"})).state;
 assert.equal(s.projects[0].worker.phase,"cancelled");assert.equal(selected(s),root.id);
 const scope={retirementId:r.id,receipt:provider(root,1)};
 await assert.rejects(adapter(s,root,"retire_scope","wrong-source",{...scope,receipt:provider(root,1,{externalId:"999"})}),/changed/);
 const a=await adapter(s,root,"retire_scope","reserve-retirement",scope);s=a.state;assert.equal(a.receipt.retirementPermit,true);assert.equal(a.receipt.stateReason,"not_planned");assert.equal(a.receipt.mergeAuthorized,false);assert.equal(a.receipt.productionAuthorized,false);
 const replay=await adapter(s,root,"retire_scope","reserve-retirement",scope);assert.equal(replay.state,s);assert.equal(replay.receipt.retirementPermit,false);
 await assert.rejects(adapter(s,root,"retire_scope","second-retirement",scope),/lookup only/);
 const lookup={retirementId:r.id,attemptId:a.receipt.attemptId};
 const uncertain=await adapter(s,root,"retire_lookup","still-open",{...lookup,receipt:provider(root,1)});s=uncertain.state;assert.equal(uncertain.receipt.retirementPermit,false);assert.equal(selected(s),root.id);
 for(const bad of [undefined,"completed","duplicate"])await assert.rejects(adapter(s,root,"retire_lookup","bad-reason-"+bad,{...lookup,receipt:provider(root,1,{state:"closed",stateReason:bad})}),/not_planned/);
 const finalPayload={...lookup,receipt:provider(root,1,{state:"closed",stateReason:"not_planned"})};
 const done=await adapter(s,root,"retire_lookup","verified-retirement",finalPayload);s=done.state;
 assert.equal(issue(s,root.id).status,"retired");assert.equal(issue(s,root.id).external.stateReason,"not_planned");assert.deepEqual(issue(s,root.id).approval,originalApproval);assert.deepEqual(issue(s,root.id).retirement.checkpoint,oldCheckpoint);assert.equal(issue(s,root.id).retirement.terminal.outcome,"cancelled");assert.equal(s.pmReviews?.length??0,0);assert.equal(selected(s),next.id);assert.equal(s.projects[0].worker.phase,"cancelled");
 const again=await adapter(s,root,"retire_lookup","verified-retirement",finalPayload);assert.equal(again.state,s);assert.equal(again.receipt.retirementPermit,false);await assert.rejects(adapter(s,root,"retire_lookup","replay-with-new-id",finalPayload),/No current exact/);
});
test("untouched root cannot start after decision; local retirement uses internal proof, does not fabricate provider action or success",async()=>{
 let {s,root,next,common}=await seed("local",false);const before=ownerPayload(s,root,next);s=act(s,"issue.retire",before);const r=issue(s,root.id).retirement;
 await assert.rejects(report(s,{...common,reportId:"late-start",op:"start",seq:0}),/Retirement fences|retirement fences/);
 assert.throws(()=>act(s,"issue.local_close",{projectId:pId,issueId:root.id,queueRevision:s.projects[0].queueControl.revision}),/terminal success/);
 const a=await adapter(s,root,"retire_scope","local-retire",{retirementId:r.id});s=a.state;assert.equal(a.receipt.retirementPermit,false);assert.equal(issue(s,root.id).external.receipt.source,"local-owner-retirement");assert.equal(issue(s,root.id).retirement.terminal,null);assert.equal(selected(s),next.id);assert.equal(presentState(s,now).projects[0].lifecycle.lane,"waiting");
});
test("retirement preserves and invalidates prior PM authority, cannot retire active batch or altered exact source",async()=>{
 let {s,root,next,common}=await seed("github",false);root=issue(s,root.id);
 let grouped=act(s,"queue.batch_select",{projectId:pId,queueRevision:s.projects[0].queueControl.revision,issueIds:[root.id,next.id],reason:"Synthetic batch"});assert.throws(()=>act(grouped,"issue.retire",ownerPayload(grouped,root,next)),/exact current/);
 s=(await report(s,{...common,reportId:"start",op:"start",seq:0})).state;
 const pr={prUrl:source+"/pull/2",prNumber:2,prHead:head,prIssueId:"401",checksUrl:source+"/pull/2/checks",checksHead:head};
 s=(await adapter(s,root,"lookup","pr",{receipt:provider(root,1,pr)})).state;
 s=(await report(s,{...common,reportId:"done",op:"success",seq:1,evidenceUrl:"https://example.test/done"})).state;
 s=act(s,"pm.publish",{projectId:pId,issueId:root.id,revision:1,candidate:head,title:"Fictional PM",changes:["Fictional"],whatToTest:["Fictional"],checks:[{label:"Check",status:"passed",required:true,evidenceUrl:"https://example.test/check"}],appUrl:"https://example.test/canary",evidenceUrl:"https://example.test/done",artifactIds:[],mergeAfterPM:true,releasePlan:fixtureSourcePlan});
 const pm=s.pmReviews.at(-1);s=act(s,"pm.decide",{projectId:pId,issueId:root.id,id:pm.id,revision:1,candidate:head,outcome:"approved"});
 const decision=structuredClone(s.pmReviews.at(-1).decision);s=act(s,"issue.retire",ownerPayload(s,root,next));const r=issue(s,root.id).retirement;assert.equal(s.pmReviews.at(-1).status,"superseded");assert.deepEqual(s.pmReviews.at(-1).decision,decision);
 await assert.rejects(report(s,{type:"pm.merge_scope",reportId:"no-merge",issueId:root.id,id:pm.id,revision:1,candidate:head,prUrl:pr.prUrl}),/outside scope|selected open root/);
 await assert.rejects(adapter(s,root,"retire_scope","stale-pr",{retirementId:r.id,receipt:provider(root,1,{...pr,prHead:"b".repeat(40),checksHead:"b".repeat(40)})}),/changed/);
});
test("structured D1 retirement mutation retains records, and unauthorized reporter cannot perform owner decision",async()=>{
 let {s,root,next}=await seed("github",false);const db=new LocalDatabase(":memory:");db.seedLegacy(demoState());const store=new SqlStore(db);const initial=await store.readSnapshot();s.revision=initial.revision+1;assert.equal(await store.commit(initial,s),true);const w=createWorker({verify:async r=>r.headers.get("x-role")==="owner",reporter:async r=>r.headers.get("x-role")==="adapter"?grant:null});
 const req=(role,body)=>w.fetch(new Request("https://example.test/api/v2/actions",{method:"POST",headers:{"x-role":role,"content-type":"application/json"},body:JSON.stringify(body)}),{DB:db});
 const body={type:"issue.retire",revision:s.revision,payload:ownerPayload(s,root,next)};
 assert.equal((await req("adapter",body)).status,403);
 const actual={...body,revision:await store.currentRevision()};assert.equal((await req("owner",actual)).status,200);
 s=await store.readSnapshot();assert.equal(issue(s,root.id).retirement.authority,"authenticated-instance-owner");assert.equal(selected(s),root.id);db.close();
});
