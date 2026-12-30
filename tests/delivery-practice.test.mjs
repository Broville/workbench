import {test} from "node:test";
import assert from "node:assert/strict";
import {practiceReport,requirePractice} from "../core/delivery-practice.mjs";

const time=(sec)=>new Date(Date.UTC(2026,11,30,12,0,sec)).toISOString();
const base="a".repeat(40),baseTree="b".repeat(40),head="c".repeat(40),tree="d".repeat(40),testHash="e".repeat(64),logHash="f".repeat(64);
const target={identity:{provider:"github",externalId:"151"},sourceUrl:"https://github.com/fictional/project"};
const grant={id:"agent-fixture",projects:["p"],types:["delivery.practice"],workstreams:["issue:i1"]};
const evidence="https://example.test/fixture/evidence";
function fixture(batch=false,legacy=false){
 const create=(id,revision,externalId)=>{
  const title="Fixture change "+id,body="Goal\nFixture\n## Acceptance\n- Correct selected behavior "+id;
  return {id,projectId:"p",title,body,target:structuredClone(target),draftRevision:revision,status:"open",approval:{authority:"authenticated-instance-owner",draftRevision:revision,title,body,target:structuredClone(target),approvedAt:time(-1)},external:{provider:"github",repositoryId:"151",externalId,state:"open"}};
 };
 const root=create("i1",1,"7"),member=create("i2",2,"8");
 if(batch)member.batchRootId=root.id;
 const p={id:"p",...target,status:"active",queueControl:{activeIssueId:root.id,activeWorkstreamId:"issue:i1",...batch?{activeBatch:{rootIssueId:root.id,issueIds:["i1","i2"],original:[{issueId:"i1",draftRevision:1,providerIssueId:"7"},{issueId:"i2",draftRevision:2,providerIssueId:"8"}]}}:{}},worker:{taskId:root.id,workstreamId:"issue:i1",runId:"run-1",generation:1,reporterId:grant.id,phase:"running",startedAt:time(0),lastHeartbeatAt:time(0),leaseExpiresAt:time(59),...legacy?{}:{deliveryPolicyVersion:1}}};
 return {s:{projects:[p],issues:batch?[root,member]:[root]},p,root,member};
}
function member(i,mode="regression"){
 return {issueId:i.id,draftRevision:i.draftRevision,externalId:i.external.externalId,scope:"Exact selected behavior",assumptions:[],risks:["Keep other behavior unchanged"],dependencies:[],acceptance:[{id:"A",criterion:"Correct selected behavior "+i.id}],tasks:[{id:"T",description:"Write targeted regression and implement exact behavior",acceptanceIds:["A"],dependsOn:[]}],tests:[{id:"test",command:"npm run fixture -- --test exact",level:"unit",mode,acceptanceIds:["A"]}]};
}
const common=(f,phase,sec)=>({type:"delivery.practice",projectId:f.p.id,issueId:f.root.id,reportId:phase+"-"+sec,observedAt:time(sec),runId:f.p.worker.runId,generation:f.p.worker.generation,phase});
const plan=(f,opts={})=>({...common(f,"plan",1),baseline:{commit:base,tree:baseTree,evidenceUrl:evidence},members:[member(f.root,opts.mode),...f.s.issues.length>1?[member(f.member)]:[]]});
const proof=(f,stage,sec,opts={})=>({...common(f,"test",sec),memberId:f.root.id,testId:"test",testDigest:testHash,command:"npm run fixture -- --test exact",stage,outcome:stage==="baseline"?"failed":"passed",sourceCommit:stage==="baseline"?base:head,sourceTree:stage==="baseline"?baseTree:tree,testedAt:time(sec),evidenceUrl:evidence,detail:stage==="baseline"?"Exact fixture assertion fails before implementation":"Exact same assertion now passes",exitCode:stage==="baseline"?1:0,logDigest:logHash,...opts});
const record=(f,x)=>practiceReport(f.s,f.p,f.root,x,x.observedAt,grant);
const green=(f)=>{record(f,plan(f));record(f,proof(f,"baseline",2));record(f,proof(f,"candidate",3));};
const terminal=(f)=>{f.p.worker.phase="succeeded";f.p.worker.terminal={outcome:"succeeded",observedAt:time(9),recordedAt:time(9),evidenceUrl:evidence,seq:9};f.p.worker.lastSeq=9;};
test("requires preimplementation plan and exact matching red/green evidence; preserves old worker compatibility",()=>{
 const f=fixture();assert.throws(()=>record(f,proof(f,"baseline",2)),/plan/i);
 terminal(f);assert.throws(()=>requirePractice(f.s,f.p,f.root,head,tree),/plan/i);
 const old=fixture(false,true);terminal(old);assert.equal(requirePractice(old.s,old.p,old.root,head,tree),null);
 const g=fixture();const a=record(g,plan(g));assert.equal(a.receipt.executionPermit,false);
 record(g,proof(g,"baseline",2));assert.throws(()=>record(g,proof(g,"candidate",3,{testDigest:"1".repeat(64)})),/digest|identity/i);
 record(g,proof(g,"candidate",3));terminal(g);
 const result=requirePractice(g.s,g.p,g.root,head,tree);assert.ok(Object.isFrozen(result));assert.equal(result.candidate,head);assert.equal(result.candidateTree,tree);
 assert.equal(result.members[0].tests[0].baseline.outcome,"failed");assert.equal(result.members[0].tests[0].candidate.outcome,"passed");
 assert.throws(()=>requirePractice(g.s,g.p,g.root,"1".repeat(40),tree),/exact|candidate/i);
 assert.throws(()=>requirePractice(g.s,g.p,g.root,head,"1".repeat(40)),/exact|candidate/i);
});
test("rejects mismatched worker, stale lease, forged acceptance, wrong batch order or member revision",()=>{
 const f=fixture(true);
 for(const alter of [
  x=>x.runId="foreign",x=>x.generation=2,x=>x.members.reverse(),
  x=>x.members[1].draftRevision=1,x=>x.members[1].externalId="wrong",
  x=>x.members[0].acceptance[0].criterion="unapproved arbitrary scope",
  x=>x.members[0].tasks[0].dependsOn=["later"],x=>x.members[0].tests[0].acceptanceIds=["missing"],
 ]){const x=plan(f);alter(x);assert.throws(()=>record(f,x));}
 assert.equal(f.root.deliveryPractice,undefined);
 assert.throws(()=>practiceReport(f.s,f.p,f.root,plan(f),time(1),{...grant,id:"agent-foreign"}),/worker|scope/i);
 const expired=plan(f);expired.observedAt=time(59);assert.throws(()=>record(f,expired),/lease|worker/i);
 record(f,plan(f));record(f,proof(f,"baseline",2));record(f,proof(f,"candidate",3));
 terminal(f);assert.throws(()=>requirePractice(f.s,f.p,f.root,head,tree),/missing|member|test/i);
 f.p.worker.phase="running";
 record(f,proof(f,"baseline",4,{memberId:"i2"}));record(f,proof(f,"candidate",5,{memberId:"i2"}));
 terminal(f);assert.equal(requirePractice(f.s,f.p,f.root,head,tree).members.length,2);
 f.member.approval.draftRevision=3;assert.throws(()=>requirePractice(f.s,f.p,f.root,head,tree),/scope|revision/i);
});
test("no fabricated red or green; honest exceptions, exact source, test time and latest failed candidate",()=>{
 const f=fixture();record(f,plan(f));
 assert.throws(()=>record(f,proof(f,"baseline",2,{exitCode:0})),/exit|failure/i);
 assert.throws(()=>record(f,proof(f,"baseline",2,{sourceTree:tree})),/baseline/i);
 assert.throws(()=>record(f,proof(f,"baseline",2,{testedAt:time(0)})),/time|plan/i);
 assert.throws(()=>record(f,proof(f,"baseline",2,{outcome:"not_applicable",exitCode:undefined,logDigest:undefined})),/verification|exception/i);
 assert.throws(()=>record(f,proof(f,"baseline",2,{outcome:"baseline_unavailable",exitCode:1})),/exception|exit/i);
 record(f,proof(f,"baseline",2,{outcome:"baseline_unavailable",detail:"Approved baseline reference exists; historical dependency fetch genuinely unavailable",exitCode:undefined,logDigest:undefined}));
 assert.throws(()=>record(f,proof(f,"candidate",3,{command:"unrelated test"})),/command/i);
 assert.throws(()=>record(f,proof(f,"candidate",3,{exitCode:1})),/exit|pass/i);
 record(f,proof(f,"candidate",3));record(f,proof(f,"candidate",4,{outcome:"failed",exitCode:1,detail:"Exact candidate regression recheck failed"}));
 terminal(f);assert.throws(()=>requirePractice(f.s,f.p,f.root,head,tree),/failed|pass/i);
 f.p.worker.phase="running";record(f,proof(f,"candidate",5));terminal(f);
 const r=requirePractice(f.s,f.p,f.root,head,tree);assert.equal(r.members[0].tests[0].baseline.outcome,"baseline_unavailable");assert.equal(r.members[0].tests[0].baseline.logDigest,undefined);
 assert.equal(f.root.deliveryPractice.runs[0].proofs.length,4);
 const docs=fixture();record(docs,plan(docs,{mode:"verification"}));record(docs,proof(docs,"baseline",2,{outcome:"not_applicable",detail:"Documentation-only formatting has no behavioral failure case; exact lint command verifies formatting",exitCode:undefined,logDigest:undefined}));record(docs,proof(docs,"candidate",3));terminal(docs);assert.equal(requirePractice(docs.s,docs.p,docs.root,head,tree).members[0].tests[0].baseline.outcome,"not_applicable");
});
test("changed harness requires explicit exception and prior real baseline; older proof immutable",()=>{
 const f=fixture();record(f,plan(f));
 const changed="1".repeat(64);
 assert.throws(()=>record(f,proof(f,"baseline",2,{testDigest:changed,outcome:"harness_change",exitCode:undefined,logDigest:undefined})),/prior|harness/i);
 record(f,proof(f,"baseline",2));const first=structuredClone(f.root.deliveryPractice.runs[0].proofs[0]);
 record(f,proof(f,"baseline",3,{testDigest:changed,outcome:"harness_change",detail:"Fixture harness changed; original failure evidence retained, cannot label current test red",exitCode:undefined,logDigest:undefined}));
 assert.throws(()=>record(f,proof(f,"candidate",4)),/digest|identity/i);
 record(f,proof(f,"candidate",4,{testDigest:changed}));terminal(f);
 assert.equal(requirePractice(f.s,f.p,f.root,head,tree).members[0].tests[0].baseline.outcome,"harness_change");
 assert.deepEqual(f.root.deliveryPractice.runs[0].proofs[0],first);
});

test("plan cannot follow a newly designated PR; inherited exact plan and prior baseline remain traceable",()=>{
 const f=fixture();f.root.external.prHead=head;f.root.external.prUrl="https://github.com/fictional/project/pull/1";
 assert.throws(()=>record(f,plan(f)),/before.*PR|retrospective/i);
 delete f.root.external.prHead;delete f.root.external.prUrl;
 record(f,plan(f));record(f,proof(f,"baseline",2));record(f,proof(f,"candidate",3));
 f.root.external.prHead=head;f.root.external.prUrl="https://github.com/fictional/project/pull/1";terminal(f);
 const retained=structuredClone(f.root.deliveryPractice.runs[0]);
 const secondHead="1".repeat(40),secondTree="2".repeat(40);
 Object.assign(f.p.worker,{runId:"run-2",generation:2,phase:"running",startedAt:time(10),lastHeartbeatAt:time(10),leaseExpiresAt:time(59)});
 const inherited=plan(f);inherited.observedAt=time(11);
 const modified=structuredClone(inherited);modified.members[0].tasks[0].description="Unreviewed retrospective plan";
 assert.throws(()=>record(f,modified),/before.*PR|prior plan/i);
 record(f,inherited);assert.equal(f.root.deliveryPractice.runs[1].inheritedFrom.worker.runId,"run-1");
 record(f,proof(f,"candidate",12,{sourceCommit:secondHead,sourceTree:secondTree}));
 Object.assign(f.p.worker,{phase:"succeeded",lastSeq:15,terminal:{outcome:"succeeded",seq:15,observedAt:time(15),recordedAt:time(15),evidenceUrl:evidence}});
 const r=requirePractice(f.s,f.p,f.root,secondHead,secondTree);
 assert.equal(r.members[0].tests[0].baseline.inheritedFromWorker.runId,"run-1");
 assert.deepEqual(f.root.deliveryPractice.runs[0],retained);
});
test("terminal succeeded accepts only exact delayed test observations executed before terminal",()=>{
 const f=fixture();record(f,plan(f));terminal(f);
 assert.throws(()=>record(f,{...plan(f),observedAt:time(10)}),/lease|worker/i);
 record(f,proof(f,"baseline",10,{testedAt:time(2)}));
 assert.throws(()=>record(f,proof(f,"candidate",11,{testedAt:time(10)})),/lineage/i);
 record(f,proof(f,"candidate",11,{testedAt:time(3)}));
 const q=requirePractice(f.s,f.p,f.root,head,tree);
 assert.equal(q.members[0].tests[0].candidate.lateRecorded,true);
 assert.equal(q.members[0].tests[0].candidate.testedAt,time(3));
 assert.equal(q.members[0].tests[0].candidate.recordedAt,time(11));
});

test("all explicitly approved Markdown acceptance bullets need distinct task/test trace",()=>{
 const f=fixture();f.root.body+="\n- [ ] Preserve secondary behavior";f.root.approval.body=f.root.body;
 assert.throws(()=>record(f,plan(f)),/omits.*acceptance criterion/i);
 const all=plan(f);all.members[0].acceptance.push({id:"B",criterion:"Preserve secondary behavior"});all.members[0].tasks[0].acceptanceIds.push("B");all.members[0].tests[0].acceptanceIds.push("B");
 assert.doesNotThrow(()=>record(f,all));
});
