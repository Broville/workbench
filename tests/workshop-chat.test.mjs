import {duplicateFixtureReport} from './fixtures/duplicate-qualified.mjs';
import test from "node:test";import assert from "node:assert/strict";
import {emptyState,applyAction} from "../core/state.mjs";import {applyReport} from "../core/report.mjs";import {SqlStore,actionSelectors,reportSelectors} from "../server/store.mjs";import {LocalDatabase} from "../server/local-store.mjs";import {presentState} from "../core/status.mjs";import {actionGuards,guardedAction} from "../core/action-preconditions.mjs";
const now="2026-01-01T00:00:00Z";
const grant={id:"workshop-agent",label:"Fictional Agent",projects:["a"],workstreams:[],types:["workshop.observe","workshop.claim","workshop.reply","workshop.generation_claim","workshop.generated"]};
const createProject=(id)=>({id,name:"Fictional "+id,identity:{provider:"github",externalId:id==="a"?"100":"200"},sourceUrl:"https://github.com/example/"+id,queueControl:{revision:0,autoImplementation:true,autoOrder:true,activeIssueId:null}});
const body="## Goal\nUse the selected fictional direction.\n\n## Acceptance Criteria\n- [ ] Verify the exact change.";
test("Actual SQLite persistent isolated Workshop chat, exact generation, ordinary Issue Draft Approval and safe revision",async()=>{
 const db=new LocalDatabase(":memory:"),store=new SqlStore(db);db.seedLegacy({...emptyState(),projects:[createProject("a"),createProject("b")]});await store.migrate();
 const read=()=>store.readSnapshot();const ws=async id=>(await read()).workshopSessions.find(w=>w.id===id);
 const act=async(type,payload)=>{const action={type,payload},before=await store.readMutation(actionSelectors(action)),next=applyAction(before,{...action,revision:before.revision},{now});if(next!==before)assert.ok(await store.commit(before,next));return read()};
 let num=0;const report=async(type,projectId,sessionId,fields={},g=grant)=>{const p={type,projectId,sessionId,reportId:"report-"+ ++num,observedAt:now,...fields},before=await store.readMutation(reportSelectors(p,g)),result=await applyReport(before,p,g,{now});if(result.state!==before)assert.ok(await store.commit(before,result.state));return result.receipt;};
 try{
 for(const [projectId,sessionId] of [["a","s1"],["a","s2"],["b","s3"]])await act("workshop.create",{projectId,sessionId,title:"Session "+sessionId});
 await assert.rejects(act("workshop.create",{projectId:"b",sessionId:"s1",title:"Collision"}),/ID reused/);
 const msg={projectId:"a",sessionId:"s1",messageId:"owner-a",expectedRevision:1,text:"Agree fictional blue layout",agreed:true,artifactIds:[]};
 await act("workshop.message",msg);const replayRev=(await read()).revision;await act("workshop.message",msg);assert.equal((await read()).revision,replayRev);
 await assert.rejects(act("workshop.message",{...msg,text:"Changed content"}),/reused with changed/);
 await act("workshop.message",{...msg,sessionId:"s2",messageId:"owner-b",text:"An unresolved speculation",agreed:false});
 await assert.rejects(report("workshop.observe","b","s3"),/outside scope/);
 await assert.rejects(report("workshop.observe","a","s3"),/session not found/);
 const readReceipt=await report("workshop.observe","a","s1");assert.equal(readReceipt.messages.length,1);assert.equal(readReceipt.messages[0].text,msg.text);assert.equal(readReceipt.executionPermit,false);
 const claim=await report("workshop.claim","a","s1",{expectedRevision:2,claimId:"claim-one"});assert.equal(claim.claim.throughSequence,1);
 await assert.rejects(report("workshop.claim","a","s1",{expectedRevision:3,claimId:"duplicate"}),/No unclaimed/);
 await assert.rejects(report("workshop.reply","a","s1",{expectedRevision:3,claimId:"claim-one",messageId:"reply",text:"Fictional reply"},{...grant,id:"other-agent"}),/active workshop claim/);
 await report("workshop.reply","a","s1",{expectedRevision:3,claimId:"claim-one",messageId:"reply",text:"Actual fixture response"});
 const snapshot=await read(),view=presentState(snapshot,now);assert.equal(view.workshopSessions.find(w=>w.id==="s1").responseStatus,"Agent Replied");assert.deepEqual(snapshot.workshopMessages.filter(m=>m.sessionId==="s1").map(m=>m.role),["owner","agent"]);assert.equal(view.workshopSessions.find(w=>w.id==="s2").responseStatus,"Awaiting Agent Response");
 await assert.rejects(act("workshop.generate",{projectId:"a",sessionId:"s2",expectedRevision:2,generationId:"speculation"}),/No new explicitly agreed/);
 const generate={projectId:"a",sessionId:"s1",expectedRevision:4,generationId:"gen-one"};await act("workshop.generate",generate);
 const genRev=(await read()).revision;await act("workshop.generate",generate);assert.equal((await read()).revision,genRev);
 await report("workshop.generation_claim","a","s1",{expectedRevision:5,generationId:"gen-one",claimId:"gen-claim"});
 const link={expectedRevision:6,generationId:"gen-one",claimId:"gen-claim",snapshotSequence:2,proposals:[{title:"Blue Layout",body,decisionIds:["s1:owner-a"]}]};
 await assert.rejects(report("workshop.generated","a","s1",{...link,proposals:[{...link.proposals[0],decisionIds:["s2:owner-b"]}]}),/new explicitly agreed/);
 const result=await report("workshop.generated","a","s1",link);assert.equal(result.createPermit,false);assert.equal(result.approval,false);let s=await read();assert.equal(s.issues.length,1);assert.equal(s.issues[0].status,"duplicate_pending");assert.equal(s.projects[0].queueControl.activeIssueId,null);assert.equal(s.issues[0].workshop.sessionId,"s1");
 const i=s.issues[0];assert.equal(i.external,undefined);assert.ok(i.body.includes("s1:owner-a"));
 await assert.rejects(act("workshop.generate",{projectId:"a",sessionId:"s1",expectedRevision:7,generationId:"gen-two"}),/No new explicitly agreed/);
 // A new linked decision may safely revise the eligible draft, but does not approve it.
 await act("workshop.message",{projectId:"a",sessionId:"s1",expectedRevision:7,messageId:"owner-change",text:"Agree larger blue buttons",agreed:true,revisesIssueId:i.id});
 await act("workshop.generate",{projectId:"a",sessionId:"s1",expectedRevision:8,generationId:"gen-two"});await report("workshop.generation_claim","a","s1",{expectedRevision:9,generationId:"gen-two",claimId:"gen-two-claim"});
 await report("workshop.generated","a","s1",{expectedRevision:10,generationId:"gen-two",claimId:"gen-two-claim",snapshotSequence:3,proposals:[{title:"Larger Blue Buttons",body,decisionIds:["s1:owner-change"],revisesIssueId:i.id,expectedDraftRevision:1}]});
 s=await read();assert.equal(s.issues.length,1);assert.equal(s.issues[0].draftRevision,2);assert.equal(s.issues[0].status,"duplicate_pending");assert.ok(s.events.some(e=>e.type==="workshop.draft_revision"&&e.prior?.draftRevision===1));
 const proof=duplicateFixtureReport(s.issues[0],"draft",now,"workshop-duplicate-proof"),dg={...grant,types:[...grant.types,"issue.duplicate_check"]},beforeProof=await store.readMutation(reportSelectors(proof,dg)),checked=await applyReport(beforeProof,proof,dg,{now});assert.ok(await store.commit(beforeProof,checked.state));
 await act("issue.approve",{projectId:"a",issueId:i.id,draftRevision:2,title:s.issues[0].title,body:s.issues[0].body});
 // Approved prior scope remains byte-identical; changed decision creates a separate draft.
 const approved=(await read()).issues[0];await act("workshop.message",{projectId:"a",sessionId:"s1",expectedRevision:11,messageId:"owner-third",text:"Agree changed spacing",agreed:true,revisesIssueId:i.id});
 await act("workshop.generate",{projectId:"a",sessionId:"s1",expectedRevision:12,generationId:"gen-three"});await report("workshop.generation_claim","a","s1",{expectedRevision:13,generationId:"gen-three",claimId:"gen-three-claim"});
 await report("workshop.generated","a","s1",{expectedRevision:14,generationId:"gen-three",claimId:"gen-three-claim",snapshotSequence:4,proposals:[{title:"Changed Spacing",body,decisionIds:["s1:owner-third"],revisesIssueId:i.id,expectedDraftRevision:2}]});
 s=await read();assert.deepEqual(s.issues.find(x=>x.id===i.id),approved);assert.ok(s.issues.find(x=>x.id!==i.id&&x.status==="duplicate_pending"&&x.workshop.priorIssueId===i.id));assert.equal(s.projects[0].queueControl.activeIssueId,null);assert.equal(s.workstreams.length,0);
 const final=await ws("s1");assert.equal(final.generationHistory.length,3);assert.equal(final.generated.length,3);assert.equal((await ws("s2")).generated.length,0);
 }finally{db.close()}
});
test("Scoped owner guard deduplicates concurrent retry and denies changed project target",async()=>{
 const db=new LocalDatabase(":memory:"),store=new SqlStore(db);db.seedLegacy({...emptyState(),projects:[createProject("a"),createProject("b")]});await store.migrate();
 try{let current=await store.readSnapshot(),create={type:"workshop.create",payload:{projectId:"a",sessionId:"safe",title:"Safe"},revision:current.revision};assert.ok(await store.commit(current,applyAction(current,create,{now})));
 current=await store.readSnapshot();const guards=await actionGuards(current),action={type:"workshop.message",payload:{projectId:"a",sessionId:"safe",expectedRevision:1,messageId:"repeat",text:"Agree this",agreed:true},revision:current.revision,guardToken:guards["workshop:safe"],actionId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"};
 let partial=await store.readMutation(actionSelectors(action)),next=await guardedAction(partial,action,{now});assert.ok(await store.commit(partial,next));partial=await store.readMutation(actionSelectors(action));assert.equal(await guardedAction(partial,action,{now}),partial);
 current=await store.readSnapshot();const tamper=structuredClone(current);tamper.workshopMessages[0].text="Changed retained transcript";tamper.revision++;await assert.rejects(store.commit(current,tamper));assert.equal((await store.readSnapshot()).workshopMessages[0].text,"Agree this");
 current=await store.readSnapshot();current.projects[0].sourceUrl="https://github.com/example/changed";assert.throws(()=>applyAction(current,{...action,revision:current.revision,payload:{...action.payload,expectedRevision:2,messageId:"new"}},{now}),/source changed/);
 }finally{db.close()}
});
