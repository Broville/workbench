import {fixtureAction} from './fixtures/duplicate-qualified.mjs';
import test from "node:test";import assert from "node:assert/strict";
import {demoState,applyAction} from "../core/state.mjs";import {applyReport} from "../core/report.mjs";import {presentState} from "../core/status.mjs";
const repo="https://github.com/example/atlas",pid="atlas",old="1".repeat(40),oldTree="2".repeat(40),next="3".repeat(40),nextTree="4".repeat(40),pr=repo+"/pull/68",date=Date.parse("2026-12-30T02:42:40Z"),at=n=>new Date(date+n).toISOString(),grant={id:"fixture-agent",label:"Fictional",projects:[pid],workstreams:[],types:["ci.observe","ci.health","ci.due","issue.adapter","worker.lifecycle"]};
function base(){const s=demoState();s.reviews=[];s.projects[0].identity={provider:"github",externalId:"101"};s.projects[0].sourceUrl=repo;return s}
function act(s,type,payload){return fixtureAction(s,{revision:s.revision,type,payload},{now:at(1)})}
function observation(over={}){const v={repositoryId:"101",ref:"refs/pull/68/head",head:old,tree:oldTree,currentHead:old,currentTree:oldTree,workflowId:"verify",runId:"52660164865",runNumber:68,attempt:1,jobId:"162966439096",jobKey:"portable",runnerKind:"github",lane:"standardLinux",state:"completed",conclusion:"failure",executed:true,noRunnerConfirmed:false,providerRequired:true,providerCheckVerified:true,prUrl:pr,summary:"Full browser and Guide parity assertion failed",...over};return {...v,sourceEvidenceUrl:repo+"/commit/"+v.currentHead,evidenceUrl:v.runnerKind==="github"?repo+"/actions/runs/"+v.runId+"/job/"+v.jobId:"https://example.com/qualified-local-receipt"}}
let seq=10;const report=(s,record,extra={},g=grant)=>{const now=at(++seq);return applyReport(s,{type:"ci.observe",projectId:pid,reportId:"ci-"+seq,observedAt:now,record,...extra},g,{now})}
async function selected(){let s=base();s=act(s,"intake.request",{projectId:pid,channel:"chat",sourceId:"fixture-ci",text:"Fix fictional issue"});let i=s.issues[0];s=act(s,"issue.approve",{projectId:pid,issueId:i.id,draftRevision:1,title:i.title,body:i.body});i=s.issues[0];const marker="<!-- workbench-request:"+i.id+" -->";
 const receipt={provider:"github",repositoryId:"101",externalId:"999",number:67,url:repo+"/issues/67",state:"open",title:i.title,body:i.body+"\n\n"+marker,marker,matches:1,evidenceUrl:repo+"/issues/67",prUrl:pr,prNumber:68,prHead:old,prIssueId:"999",checksUrl:pr+"/checks",checksHead:old};
 const lookup=async(s,head)=>{const now=at(++seq);return (await applyReport(s,{type:"issue.adapter",projectId:pid,issueId:i.id,draftRevision:1,reportId:"lookup-"+seq,observedAt:now,op:"lookup",receipt:{...receipt,observedAt:now,prHead:head,checksHead:head}},grant,{now})).state};
 s=await lookup(s,old);if(!s.projects[0].queueControl.activeIssueId)s=act(s,"queue.start",{projectId:pid,issueId:i.id,queueRevision:s.projects[0].queueControl.revision});return {s,lookup,i};
}
test("PR68 regression: exact old failure, replay, corrected head verified, late old red never reactivates",async()=>{
 let {s,lookup,i}=await selected();const first=await report(s,observation());s=first.state;assert.equal(first.receipt.route.kind,"selected");assert.equal(first.receipt.route.issueId,i.id);assert.equal(s.issues.length,1);
 let again=await report(s,observation());assert.equal(again.receipt.duplicateObservation,true);assert.equal(again.state,s);
 assert.equal(presentState(s,at(seq)).commandDeck.progress[0].ciLabel,"CI Remediation Pending");
 s=await lookup(s,next);const green=observation({head:next,tree:nextTree,currentHead:next,currentTree:nextTree,runId:"52662000762",runNumber:69,jobId:"162972481544",conclusion:"success",summary:"Corrected exact candidate passed"});s=(await report(s,green)).state;
 assert.equal(presentState(s,at(seq)).projects[0].ciMonitoring.alerts.length,0);assert.equal(Object.values(s.projects[0].ciMonitor.current)[0].resolvedFailure.head,old);
 const late=await report(s,observation({currentHead:next,currentTree:nextTree}));assert.equal(late.receipt.historical,true);assert.equal(late.state,s);assert.equal(s.issues.length,1);
});
test("unrelated idle real failure creates one unapproved attributed draft, repeated attempts dedup; no fake prior success",async()=>{
 let s=base();const first=await report(s,observation({prUrl:null,ref:"refs/heads/main"}));s=first.state;assert.equal(first.receipt.route.kind,"draft");assert.equal(s.issues.length,1);assert.equal(s.issues[0].status,"duplicate_pending");assert.equal(s.intakes[0].source.authority,"scoped-ci-monitor");assert.equal(s.issues[0].approval,undefined);assert.equal(s.issues[0].external,undefined);
 s=(await report(s,observation({prUrl:null,ref:"refs/heads/main",attempt:2,jobId:"162966439097",state:"queued",conclusion:null,executed:false}))).state;assert.equal(s.issues.length,1);assert.ok(Object.values(s.projects[0].ciMonitor.current)[0].priorFailure);
 const stale=await report(s,observation({prUrl:null,ref:"refs/heads/main"}));assert.equal(stale.receipt.historical,true);
 s=(await report(s,observation({prUrl:null,ref:"refs/heads/main",attempt:2,jobId:"162966439097",conclusion:"success"}))).state;assert.equal(s.issues[0].status,"superseded");assert.equal(Object.values(s.projects[0].ciMonitor.current)[0].resolvedFailure.head,old);
 assert.equal(presentState(s,at(seq)).commandDeck.attention.length,0);
});
test("preexecution cancellation requires evidence, no fake green, no blind rerun or unapproved local fallback",async()=>{
 let s=base();const pre=observation({conclusion:"cancelled",executed:false,noRunnerConfirmed:true,providerRequired:false,providerCheckVerified:false});
 s=(await report(s,pre)).state;assert.equal(s.issues.length,0);assert.equal(presentState(s,at(seq)).projects[0].ciMonitoring.alerts[0].status,"unavailable");
 await assert.rejects(report(s,{...pre,noRunnerConfirmed:false,conclusion:"success"}),/execution claim/);
 await assert.rejects(report(s,observation({conclusion:"success",runnerKind:"local",providerRequired:true,providerCheckVerified:false})),/Local receipt/);
 await assert.rejects(report(s,observation({repositoryId:"wrong"})),/repository/);
 await assert.rejects(report(s,observation(),{}, {...grant,types:[]}),/scope/);
 s.projects[0].status="shelved";await assert.rejects(report(s,observation()),/unshelved/);
});
