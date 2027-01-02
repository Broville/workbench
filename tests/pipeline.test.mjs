import {fixtureAction,duplicateFixtureReport} from './fixtures/duplicate-qualified.mjs';
import {fixtureSourcePlan,qualifySource} from "./fixtures/source-delivery.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {applyAction,demoState} from "../core/state.mjs";
import {applyReport} from "../core/report.mjs";
import {presentState} from "../core/status.mjs";
import {createWorker} from "../server/worker.mjs";
import {LocalDatabase} from "../server/local-store.mjs";
import {SqlStore,actionSelectors,reportSelectors} from "../server/store.mjs";
const now="2026-12-28T21:00:00.000Z";
const grant={id:"fixture-adapter",label:"Fictional Adapter",projects:["atlas","forge"],types:["issue.adapter","issue.duplicate_check","issue.order","issue.draft","worker.lifecycle"],workstreams:["map","export"]};
function base(provider="github"){const s=demoState();s.reviews=[];s.workstreams.forEach(w=>w.status="queued");s.projects[0].identity={provider,externalId:provider==="github"?"123456":"fixture-atlas"};s.projects[0].sourceUrl=provider==="github"?"https://github.com/example/atlas":"";s.projects[1].identity={provider:"local",externalId:"fixture-forge"};return s}
const act=(s,type,p)=>fixtureAction(s,{revision:s.revision,type,payload:p},{now});
const request=(s,sourceId,channel="chat",projectId="atlas",text="Fictional behavior")=>act(s,"intake.request",{projectId,channel,sourceId,text});
const approve=(s,i)=>act(s,"issue.approve",{projectId:i.projectId,issueId:i.id,draftRevision:i.draftRevision,title:i.title,body:i.body});
const q=(s,id="atlas")=>s.projects.find(p=>p.id===id).queueControl;
const queueAct=(s,type,issueId,extra={})=>act(s,type,{projectId:"atlas",queueRevision:q(s).revision,issueId,...extra});
const report=(type,i,op,reportId,extra={})=>({type,reportId,projectId:i.projectId,issueId:i.id,observedAt:now,op,draftRevision:i.draftRevision,...extra});
const send=(s,i,op,reportId,extra={})=>applyReport(s,report("issue.adapter",i,op,reportId,extra),grant,{now});
const prProof=(head="a".repeat(40))=>({prUrl:"https://github.com/example/atlas/pull/9",prNumber:9,prHead:head,prIssueId:"5001",checksUrl:"https://github.com/example/atlas/pull/9/checks",checksHead:head});
const actual=(i,n=1,over={})=>({provider:"github",repositoryId:"123456",externalId:String(5000+n),number:n,url:"https://github.com/example/atlas/issues/"+n,state:"open",title:i.title,body:i.body+"\n\n<!-- workbench-request:"+i.id+" -->",marker:"<!-- workbench-request:"+i.id+" -->",matches:1,observedAt:now,evidenceUrl:"https://api.github.com/repos/example/atlas/issues/"+n,...over});
test("unified owner intake keeps immutable source, references and automatic split, exact approval, feedback and revision history",async()=>{
 let s=base();s.artifacts=[{id:"fixture-art",ownerNamespace:"instance-owner",mime:"image/png",size:5,sha256:"a".repeat(64)}];
 s=act(s,"intake.request",{projectId:"atlas",channel:"chat",sourceId:"chat-1",text:"- First\n- Second",artifactIds:["fixture-art"]});
 assert.equal(s.issues.length,2);assert.equal(s.intakes[0].source.authority,"authenticated-instance-owner");assert.equal(presentState(s,now).projects[0].lifecycle.lane,"needs_me");
 let repeat=act(s,"intake.request",{projectId:"atlas",channel:"chat",sourceId:"chat-1",text:"- First\n- Second",artifactIds:["fixture-art"]});
 assert.equal(repeat,s);assert.throws(()=>request(s,"chat-1"),/reused/);
 assert.throws(()=>act(s,"intake.request",{projectId:"atlas",channel:"voice",sourceId:"bad",text:"Voice",artifactIds:["not-known"]}),/artifact/);
 assert.throws(()=>act(s,"intake.request",{projectId:"atlas",channel:"voice",sourceId:"bad",text:"Voice",owner:"spoof"}),/field/);
 s=request(s,"voice-1","voice");s=request(s,"workbench-1","workbench");assert.equal(s.intakes.length,3);
 const i=s.issues[0];assert.throws(()=>approve({...s,projects:s.projects.map(p=>p.id==="atlas"?{...p,sourceUrl:"https://github.com/example/new"}:p)},i),/source changed/);
 assert.throws(()=>act(s,"issue.approve",{projectId:"atlas",issueId:i.id,draftRevision:1,title:"Wrong",body:i.body}),/exact/);
 s=act(s,"issue.feedback",{projectId:"atlas",issueId:i.id,draftRevision:1,feedback:"Add scope"});assert.equal(s.issues[0].status,"changes_requested");assert.throws(()=>approve(s,i),/exact/);
 s=(await applyReport(s,{type:"issue.draft",reportId:"rev1",projectId:"atlas",issueId:i.id,observedAt:now,draftRevision:1,title:"Revised",body:"Revised scope"},grant,{now})).state;
 assert.equal(s.issues[0].draftRevision,2);assert.equal(s.events.at(-1).prior.title,i.title);
 assert.throws(()=>approve(s,i),/revision changed/);
 s=approve(s,s.issues[0]);assert.equal(s.issues[0].status,"approved");assert.equal(s.issues[0].approval.draftRevision,2);
 assert.throws(()=>approve(s,s.issues[0]),/decided/);
 const j=s.issues[1];s=act(s,"intake.split",{projectId:"atlas",issueId:j.id,draftRevision:1,scopes:[{title:"A",body:"A scope"},{title:"B",body:"B scope"}]});assert.equal(s.issues[1].status,"superseded");assert.equal(s.issues.length,6);
});
test("provider reservation grants one attempt, lost response verifies only by exact unique fresh lookup, no blind second POST",async()=>{
 let s=request(base(),"one"),i=s.issues[0];await assert.rejects(send(s,i,"reserve","early"),/approved/);
 s=approve(s,i);let r=await send(s,i,"reserve","reserve");s=r.state;assert.equal(r.receipt.createPermit,true);assert.equal(s.issues[0].status,"verification_pending");
 let attemptId=r.receipt.attemptId;
 const duplicate=await send(s,i,"reserve","reserve");assert.equal(duplicate.receipt.createPermit,false);assert.equal(duplicate.receipt.duplicate,true);
 await assert.rejects(send(s,i,"reserve","second"),/already reserved/);
 const observe=await send(s,i,"observe","read");assert.equal(observe.readOnly,true);assert.equal(observe.receipt.createPermit,false);
 s=(await send(s,i,"unknown","unknown",{attemptId})).state;
 assert.equal(presentState(s,now).projects[0].lifecycle.lane,"verification_pending");
 for(const over of [{matches:2},{body:"Wrong"},{repositoryId:"wrong"},{url:"https://github.com/example/other/issues/1"},{observedAt:"2026-12-28T20:00:00Z"}])await assert.rejects(send(s,i,"lookup","bad",{receipt:actual(i,1,over)}));
 s=(await send(s,i,"lookup","verified",{receipt:actual(i)})).state;assert.equal(s.issues[0].status,"open");assert.equal(s.issues[0].queued,true);assert.equal(s.issues[0].external.number,1);
 const dup=await send(s,i,"lookup","verified",{receipt:actual(i)});assert.equal(dup.state,s);assert.equal(dup.receipt.duplicate,true);
 s=queueAct(s,"queue.remove",i.id);assert.equal(s.issues[0].queued,false);
 s=(await send(s,i,"lookup","refresh",{receipt:actual(i)})).state;assert.equal(s.issues[0].queued,false,"manual unqueue preserved across reconciliation");
 s=request(s,"two");let j=s.issues[1];s=approve(s,j);
 // Receipt-only legacy reconciliation uses exact approved body marker, no reserve or second POST.
 await assert.rejects(send(s,j,"lookup","duplicate-id",{receipt:actual(j)}),/Duplicate provider/);
 s=(await send(s,j,"lookup","legacy-exact",{receipt:actual(j,2)})).state;assert.ok(!s.issues[1].attempt);assert.equal(s.issues[1].queued,true);
});
test("independent automation toggles, owner order, agent recommendation, shelf guard and manual start",async()=>{
 for(const autoImplementation of [false,true])for(const autoOrder of [false,true]){
  let s=base("local");s=act(s,"queue.settings",{projectId:"atlas",queueRevision:0,autoImplementation,autoOrder});
  s=request(s,"local-1","workbench");s=approve(s,s.issues[0]);s=request(s,"local-2","voice");s=approve(s,s.issues[1]);s=request(s,"local-3");s=approve(s,s.issues[2]);
  assert.equal(q(s).autoImplementation,autoImplementation);assert.equal(q(s).autoOrder,autoOrder);assert.equal(Boolean(q(s).activeIssueId),autoImplementation);
  assert.equal(s.issues[0].external.number,undefined);assert.equal(s.issues[0].external.provider,"local");
  let ids=s.issues.filter(i=>i.queued).map(i=>i.id).reverse(),rev=q(s).revision;
  const rr={type:"issue.order",projectId:"atlas",reportId:"order",observedAt:now,queueRevision:rev,issueIds:ids,reason:"Fictional priority"};
  if(autoOrder){s=(await applyReport(s,rr,grant,{now})).state;assert.equal(s.issues.find(i=>i.id===ids[0]).position,1)}
  else await assert.rejects(applyReport(s,rr,grant,{now}),/disabled/);
  s=act(s,"queue.order",{projectId:"atlas",queueRevision:q(s).revision,issueIds:ids.reverse()});assert.equal(s.issues.find(i=>i.id===ids[0]).position,1);
  if(!autoImplementation){s=act(s,"project.shelf",{id:"atlas"});assert.throws(()=>queueAct(s,"queue.start",ids[0]),/cannot select/);s=act(s,"project.unshelf",{id:"atlas"});s=queueAct(s,"queue.start",ids[0]);}
  assert.ok(q(s).activeIssueId);assert.throws(()=>queueAct(s,"queue.start",s.issues.find(i=>i.queued).id),/another root/);
  assert.throws(()=>queueAct(s,"queue.remove",q(s).activeIssueId),/Selected root/);
  assert.equal(presentState(s,now).projects[0].lifecycle.lane,"waiting");
 }
});
test("selected root fences actual worker and verifies closure before next automatic root; independent projects",async()=>{
 let s=base();s=act(s,"queue.settings",{projectId:"atlas",queueRevision:0,autoImplementation:true,autoOrder:false});s=request(s,"a");let i=s.issues[0];s=approve(s,i);s=(await send(s,i,"lookup","a-verified",{receipt:actual(i,1)})).state;
 s=request(s,"b");let j=s.issues[1];s=approve(s,j);s=(await send(s,j,"lookup","b-verified",{receipt:actual(j,2)})).state;
 const issueGrant={...grant,workstreams:[...grant.workstreams,"issue:"+i.id]};
 const worker=(op,seq,extra={})=>({type:"worker.lifecycle",projectId:"atlas",workstreamId:"issue:"+i.id,reportId:"w-"+op+seq,observedAt:now,summary:"Fictional "+op,op,seq,generation:1,taskId:i.id,runId:"run-a",...extra});
 await assert.rejects(applyReport(s,worker("start",0,{taskId:j.id}),issueGrant,{now}),/selected managed issue/);
 await assert.rejects(applyReport(s,worker("start",0,{workstreamId:"map"}),issueGrant,{now}),/selected managed issue/);
 assert.equal(s.workstreams.find(w=>w.id==="issue:"+i.id).status,"queued");
 await assert.rejects(send(s,i,"lookup","close-early",{receipt:actual(i,1,{state:"closed"})}),/terminal worker success/);
 s=(await applyReport(s,worker("start",0),issueGrant,{now})).state;assert.equal(presentState(s,now).projects[0].lifecycle.lane,"actively_working");
 s=request(s,"forge-1","chat","forge");s=approve(s,s.issues.at(-1));s=act(s,"queue.start",{projectId:"forge",queueRevision:q(s,"forge").revision,issueId:s.issues.at(-1).id});assert.ok(q(s,"forge").activeIssueId);
 await assert.rejects(send(s,i,"lookup","close-running",{receipt:actual(i,1,{state:"closed"})}),/terminal worker success/);
 s=(await applyReport(s,worker("success",1,{evidenceUrl:"https://example.com/done"}),issueGrant,{now})).state;
 assert.match(presentState(s,now).projects[0].lifecycle.reason,/closure/);
 await assert.rejects(send(s,i,"lookup","close-before-pm",{receipt:actual(i,1,{state:"closed"})}),/PM Testing/);
 s=(await send(s,i,"lookup","pr-verified",{receipt:actual(i,1,prProof())})).state;
 s=act(s,"pm.publish",{projectId:"atlas",issueId:i.id,revision:1,candidate:"a".repeat(40),title:"Fictional PM",changes:["Change"],whatToTest:["Test"],checks:[{label:"Check",status:"passed",required:true,evidenceUrl:"https://example.com/check"}],limitations:[],appUrl:"https://example.com/canary",artifactIds:[],mergeAfterPM:true,releasePlan:fixtureSourcePlan,evidenceUrl:"https://example.com/done"});
 s=act(s,"pm.decide",{projectId:"atlas",issueId:i.id,id:s.pmReviews[0].id,revision:1,candidate:"a".repeat(40),outcome:"approved"});
 s=await qualifySource(s,issueGrant,now,i.id);s=(await send(s,i,"lookup","close-verified",{receipt:actual(i,1,{state:"closed",...prProof()})})).state;assert.equal(q(s).activeIssueId,j.id);assert.equal(s.issues[0].status,"closed");assert.equal(presentState(s,now).projects[0].lifecycle.lane,"waiting");
 await assert.rejects(send(s,i,"lookup","replay-open",{receipt:actual(i,1,prProof())}),/cannot reopen/);
});
test("Site/local materialization has no fictional issue number and requires terminal evidence for local closure",async()=>{
 let s=base("site");s.projects[0].sourceUrl="https://example.com/site";
 s=request(s,"site");let i=s.issues[0];s=approve(s,i);s=queueAct(s,"queue.start",i.id);
 assert.equal(s.issues[0].external.provider,"site");assert.equal(s.issues[0].external.number,undefined);
 assert.throws(()=>queueAct(s,"issue.local_close",i.id),/terminal/);
 const issueGrant={...grant,workstreams:[...grant.workstreams,"issue:"+i.id]};
 const worker=(op,seq,extra={})=>({type:"worker.lifecycle",projectId:"atlas",workstreamId:"issue:"+i.id,reportId:"site-"+op,observedAt:now,summary:"Fixture",op,seq,generation:1,taskId:i.id,runId:"site-run",...extra});
 s=(await applyReport(s,worker("start",0),issueGrant,{now})).state;s=(await applyReport(s,worker("success",1,{evidenceUrl:"https://example.com/done"}),issueGrant,{now})).state;
 assert.throws(()=>queueAct(s,"issue.local_close",i.id),/PM Testing/);
 s=act(s,"pm.publish",{projectId:"atlas",issueId:i.id,revision:1,candidate:"site-version-1",title:"Fictional Site PM",changes:["Change"],whatToTest:["Test"],checks:[{label:"Check",status:"passed",required:true,evidenceUrl:"https://example.com/check"}],limitations:[],appUrl:"https://example.com/site-preview",artifactIds:[],mergeAfterPM:false,evidenceUrl:"https://example.com/done"});
 s=act(s,"pm.decide",{projectId:"atlas",issueId:i.id,id:s.pmReviews[0].id,revision:1,candidate:"site-version-1",outcome:"approved",grade:"B+"});
 s=queueAct(s,"issue.local_close",i.id);assert.equal(s.issues[0].status,"closed");assert.equal(q(s).activeIssueId,null);assert.equal(presentState(s,now).projects[0].lifecycle.lane,"completed");
});
test("structured CAS and authenticated route scope: exact owner ingress, duplicate source, concurrent reservation, paged issue library",async()=>{
 const db=new LocalDatabase(":memory:"),legacy=base(),store=new SqlStore(db);db.seedLegacy(legacy);const w=createWorker({verify:async r=>r.headers.get("x-role")==="owner",reporter:async r=>r.headers.get("x-role")==="adapter"?grant:null});
 const req=(path,role,body)=>new Request("https://example.com"+path,{method:body?"POST":"GET",headers:{"x-role":role,...body?{"content-type":"application/json"}:{}},body:body?JSON.stringify(body):undefined});
 const go=(path,role,body)=>w.fetch(req(path,role,body),{DB:db});
 await store.migrate();const initialRevision=await store.currentRevision();let input={revision:initialRevision,type:"intake.request",payload:{projectId:"atlas",channel:"voice",sourceId:"route-1",text:"Fictional route"}};
 assert.equal((await go("/api/v2/actions","adapter",input)).status,403);
 assert.equal((await go("/api/v2/actions","owner",input)).status,200);
 assert.equal((await go("/api/v2/actions","owner",input)).status,409);
 input.revision=initialRevision+1;assert.equal((await go("/api/v2/actions","owner",input)).status,200);assert.equal(await store.currentRevision(),initialRevision+1);
 let s=await store.readSnapshot(),i=s.issues[0];
 assert.equal((await go("/api/v2/records?kind=issues","adapter")).status,403);
 assert.equal((await (await go("/api/v2/records?kind=issues","owner")).json()).records[0].id,i.id);
 assert.equal((await go("/api/report","adapter",duplicateFixtureReport(i,"draft",new Date().toISOString(),"route-preflight"))).status,201);
 assert.equal((await go("/api/v2/actions","owner",{revision:await store.currentRevision(),type:"issue.approve",payload:{projectId:"atlas",issueId:i.id,draftRevision:1,title:i.title,body:i.body}})).status,200);
 assert.equal((await go("/api/report","adapter",duplicateFixtureReport(i,"create",new Date().toISOString(),"route-create-preflight"))).status,201);
 const realNow=new Date().toISOString(),reserve=report("issue.adapter",i,"reserve","reserve",{observedAt:realNow});
 const other={...reserve,reportId:"reserve-other"};
 const replies=await Promise.all([go("/api/report","adapter",reserve),go("/api/report","adapter",other)]);
 const bodies=await Promise.all(replies.map(r=>r.json()));assert.equal(bodies.filter(x=>x.createPermit).length,1);assert.equal(replies.filter(r=>r.status===409).length,1);
 assert.equal((await go("/api/report","owner",reserve)).status,403);
 assert.equal((await store.readSnapshot()).issues[0].status,"verification_pending");
 await assert.rejects(store.rollbackSnapshot(),/Cannot downgrade/);db.close();
});


test("scope, recommendation and PR/check links stay exact; failed attempts permit lookup only; stored capture fidelity",async()=>{
 let s=base();s=act(s,"intake.request",{projectId:"atlas",channel:"capture",sourceId:"idea",text:s.captures[0].text});assert.equal(s.intakes[0].source.channel,"capture");
 assert.throws(()=>act(s,"intake.request",{projectId:"atlas",channel:"capture",sourceId:"idea",text:"wrong"}),/Capture source/);
 let i=s.issues[0];s=approve(s,i);let r=await send(s,i,"reserve","reserve-failure");s=r.state;
 s=(await send(s,i,"failed","failed",{attemptId:r.receipt.attemptId})).state;await assert.rejects(send(s,i,"reserve","again"),/already reserved/);
 const pr={prUrl:"https://github.com/example/atlas/pull/7",prNumber:7,prIssueId:"5001",prHead:"a".repeat(40),checksUrl:"https://github.com/example/atlas/actions/runs/12",checksHead:"a".repeat(40)};
 await assert.rejects(send(s,i,"lookup","wrong-check",{receipt:actual(i,1,{...pr,checksHead:"b".repeat(40)})}),/exact linked PR head/);
 await assert.rejects(send(s,i,"lookup","wrong-root",{receipt:actual(i,1,{...pr,prIssueId:"5002"})}),/exact linked root/);
 s=(await send(s,i,"lookup","correct-links",{receipt:actual(i,1,pr)})).state;
 assert.equal(s.issues[0].external.prUrl,pr.prUrl);assert.equal(s.issues[0].external.prHead,pr.prHead);
 s=request(s,"second");let j=s.issues[1];s=approve(s,j);s=(await send(s,j,"lookup","second-verified",{receipt:actual(j,2)})).state;
 let rev=q(s).revision;const recommendation={type:"issue.order",reportId:"recommend",projectId:"atlas",observedAt:now,queueRevision:rev,issueIds:[j.id,i.id],reason:"Fictional suggestion",recommendOnly:true};
 s=(await applyReport(s,recommendation,grant,{now})).state;assert.equal(s.issues[0].position,1);assert.equal(q(s).recommendation.issueIds[0],j.id);assert.equal(q(s).revision,rev);
 s=act(s,"queue.order",{projectId:"atlas",queueRevision:rev,issueIds:recommendation.issueIds});assert.equal(s.issues[1].position,1);assert.equal(q(s).recommendation,undefined);
 await assert.rejects(applyReport(s,{...recommendation,reportId:"stale"},grant,{now}),/Queue revision changed/);
});


test("explicit legacy source marker is receipt-only, never a fresh provider POST",async()=>{
 let s=base();let x={projectId:"atlas",channel:"chat",sourceId:"legacy-1",text:"Retained request",scopes:[{title:"Legacy actual title",body:"Legacy actual body"}],legacyMarker:"<!-- workbench-request:legacy-receipt-1 -->"};
 s=act(s,"intake.request",x);const i=s.issues[0];assert.equal(i.legacyReconcileOnly,true);
 assert.throws(()=>act(s,"intake.request",{...x,sourceId:"duplicate"}),/marker already bound/);s=approve(s,i);
 await assert.rejects(send(s,i,"reserve","legacy-reserve"),/receipt-only/);
 const r=actual(i,9,{marker:x.legacyMarker,body:i.body+"\n\n"+x.legacyMarker});
 s=(await send(s,i,"lookup","verified-legacy",{receipt:r})).state;assert.equal(s.issues[0].status,"open");assert.equal(s.issues[0].attempt,undefined);assert.equal(s.issues[0].external.number,9);
});
test("structured Markdown keeps one authored Acceptance Criteria and short input remains proportional",()=>{
 const s=base(),p=s.projects.find(x=>x.identity),raw="# Improve Search\n\n## Goal\nRetain [source](https://example.com).\n\n## Acceptance Criteria\n- [ ] Exact matching\n- [ ] Clear state";
 const made=applyAction(s,{type:"intake.request",revision:s.revision,payload:{projectId:p.id,channel:"workbench",sourceId:"structured-source",text:raw}}),draft=made.issues.find(x=>x.requestId==="workbench:structured-source");
 assert.equal(draft.title,"Improve Search");assert.equal((draft.body.match(/^## Acceptance/gm)||[]).length,1);assert.ok(draft.body.includes("- [ ] Exact matching"));assert.ok(draft.body.includes("[source](https://example.com)"));
 const short=applyAction(made,{type:"intake.request",revision:made.revision,payload:{projectId:p.id,channel:"workbench",sourceId:"brief-source",text:"Improve text spacing"}}).issues.find(x=>x.requestId==="workbench:brief-source");assert.ok(short.body.includes("Acceptance Criteria"));assert.ok(!short.body.includes("Current Behavior"));
});

test("owner summary binds exact draft revision while original approved technical body remains byte-identical",async()=>{
 const body="## Technical Details\nExact source and checks.\n\n## Acceptance Criteria\n- [ ] Verify fixture.";
 const summary={summary:"Make the control easier to use.",whatToTest:["Open the control; it works."],limitations:["Fixture only."]};
 let s=act(base(),"intake.request",{projectId:"atlas",channel:"chat",sourceId:"summary-scope",text:"Fictional summary",scopes:[{title:"Exact draft",body,ownerSummary:summary}]});
 let i=s.issues[0];assert.equal(i.body,body);assert.deepEqual(i.ownerSummary,{draftRevision:1,...summary});
 s=act(s,"issue.revise",{projectId:"atlas",issueId:i.id,draftRevision:1,title:i.title,body,ownerSummary:{...summary,summary:"Revised owner wording."}});
 i=s.issues[0];assert.equal(i.ownerSummary.draftRevision,2);assert.equal(i.body,body);
 assert.throws(()=>act(s,"issue.approve",{projectId:"atlas",issueId:i.id,draftRevision:1,title:i.title,body}),/revision changed/);
 assert.throws(()=>act(s,"issue.revise",{projectId:"atlas",issueId:i.id,draftRevision:2,title:i.title,body,ownerSummary:{...summary,authority:"fake"}}),/summary field/);
 s=approve(s,i);assert.deepEqual(s.issues[0].approval.ownerSummary,i.ownerSummary);assert.equal(s.issues[0].approval.body,body);
 s=request(s,"summary-legacy","chat","atlas","Unstructured legacy fixture");assert.equal(s.issues.at(-1).ownerSummary,undefined);
 const explicit="## Summary\nVisible authored text.\n\n## What To Test\n- Open and check.\n\n## Technical Details\nExact technical.";
 s=act(s,"intake.request",{projectId:"atlas",channel:"chat",sourceId:"explicit-summary",text:"Fixture",scopes:[{title:"Explicit",body:explicit}]});
 assert.equal(s.issues.at(-1).body,explicit);assert.equal(s.issues.at(-1).ownerSummary.summary,"Visible authored text.");assert.deepEqual(s.issues.at(-1).ownerSummary.whatToTest,["Open and check."]);
});
