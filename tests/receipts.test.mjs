import test from "node:test";
import assert from "node:assert/strict";
import {applyAction,demoState,pinnedReviewUrl} from "../core/state.mjs";
import {decisionInbox} from "../core/decisions.mjs";
import {applyReport} from "../core/report.mjs";
import {LocalDatabase} from "../server/local-store.mjs";
import {SqlStore} from "../server/store.mjs";
import {createWorker} from "../server/worker.mjs";
const now="2026-12-28T18:00:00.000Z",later="2026-12-28T18:01:00.000Z",pagesOrigin="https://pages.example.com";
const pin=pagesOrigin+"/view/revision-a?version="+encodeURIComponent(now)+"&etag=0123456789abcdef";
const act=(s,type,payload,ts=now)=>applyAction(s,{revision:s.revision,type,payload},{now:ts,pagesOrigin});
function decided(){return act(demoState(),"review.decide",{id:"style",optionId:"a"});}
function receipt(stage,extras={}){return {id:"style",optionId:"a",decidedAt:now,stage,note:"Confirmed by recipient",...extras};}
test("recording or reading a decision does not fabricate acknowledgment; manual receipts follow real attestation",()=>{
 let s=decided(),before=JSON.stringify(s);
 assert.equal(s.reviews[0].receipts,undefined);
 const inbox=decisionInbox(s,{projects:["atlas"]},new URL("https://workbench.example.com/api/decisions"));
 assert.equal(inbox.decisions.length,1);assert.equal(JSON.stringify(s),before);
 assert.throws(()=>act(s,"review.receipt",receipt("handled")),e=>e.status===409);
 assert.throws(()=>act(s,"review.receipt",receipt("acknowledged",{optionId:"b"})),e=>e.status===409);
 assert.throws(()=>act(s,"review.receipt",receipt("acknowledged",{note:""})));
 s=act(s,"review.receipt",receipt("acknowledged"),later);
 assert.deepEqual(s.reviews[0].receipts.acknowledged,{at:later,actor:"Owner",source:"owner",note:"Confirmed by recipient",evidenceUrl:""});
 assert.throws(()=>act(s,"review.receipt",receipt("acknowledged")),e=>e.status===409);
 s=act(s,"review.receipt",receipt("handled",{note:"Confirmed complete",evidenceUrl:"https://example.com/result"}),later);
 assert.equal(s.reviews[0].receipts.handled.at,later);assert.equal(s.events.at(-1).type,"review.receipt");
 assert.equal(s.events.at(-1).evidenceUrl,"https://example.com/result");
 assert.deepEqual(decisionInbox(s,{projects:["atlas"]},new URL("https://workbench.example.com/api/decisions")),inbox);
});
test("explicit project next action is scoped to an existing project, recorded, and can be cleared",()=>{
 let s=act(demoState(),"project.nextAction",{id:"atlas",nextAction:"Review test results"});
 assert.equal(s.projects[0].nextAction,"Review test results");assert.equal(s.projects[0].nextActionAt,now);
 assert.equal(s.events.at(-1).nextStep,"Review test results");assert.equal(s.projects[1].nextAction,undefined);
 assert.throws(()=>act(s,"project.nextAction",{id:"missing",nextAction:"No"}));
 s=act(s,"project.nextAction",{id:"atlas",nextAction:""},later);assert.equal(s.projects[0].nextAction,"");assert.equal(s.projects[0].nextActionAt,later);
});
test("exact Pages pin is owner-controlled, opaque, inaccessible to reader and frozen on decision",()=>{
 assert.equal(pinnedReviewUrl(pin,pagesOrigin),pin);
 for (const bad of [pin.replace("pages.example.com","evil.example.com"),pin.replace("https:","http:"),pin.replace("https://","https://owner:secret@"),pin.replace("/view/","/s/"),pin+"&secret=abc",pin+"&etag=another",pin+"#hash",pin.replace(encodeURIComponent(now),""),pin.split("&")[0],pin.replace("0123456789abcdef",""),pin.replace("revision-a","../thing")])assert.throws(()=>pinnedReviewUrl(bad,pagesOrigin));
 assert.throws(()=>pinnedReviewUrl(pin,undefined)); // default closed
 let s=act(demoState(),"review.pin",{id:"style",reviewUrl:pin});
 assert.equal(s.reviews[0].reviewUrl,pin);
 s=act(s,"review.decide",{id:"style",optionId:"a"});
 assert.throws(()=>act(s,"review.pin",{id:"style",reviewUrl:""}),e=>e.status===409);
 assert.equal("reviewUrl" in decisionInbox(s,{projects:["atlas"]},new URL("https://workbench.example.com/api/decisions")).decisions[0],false);
});
test("opt-in machine receipts are restricted to reporter-owned decisions and preserve exact retries",async()=>{
 let s=decided();
 const grant={id:"bot",label:"Build Agent",projects:["atlas"],types:["progress","review.request"],workstreams:[]};
 const p={type:"decision.receipt",reportId:"r1",projectId:"atlas",reviewId:"style",optionId:"a",decidedAt:now,stage:"acknowledged",observedAt:later,summary:"Confirmed in agent conversation"};
 await assert.rejects(applyReport(s,p,grant,{now:later}),e=>e.status===403);
 const optIn={...grant,types:[...grant.types,"decision.receipt"]};
 await assert.rejects(applyReport(s,p,optIn,{now:later}),e=>e.status===403);
 s.reviews[0].reporterId="bot";
 await assert.rejects(applyReport(s,{...p,projectId:"forge"},optIn,{now:later}),e=>e.status===403);
 await assert.rejects(applyReport(s,{...p,decidedAt:later},optIn,{now:later}),e=>e.status===409);
 let r=await applyReport(s,p,optIn,{now:later});s=r.state;
 assert.deepEqual(s.reviews[0].receipts.acknowledged,{at:later,actor:"bot",source:"reporter",note:p.summary,evidenceUrl:""});
 assert.equal((await applyReport(s,p,optIn,{now:later})).receipt.duplicate,true);
 await assert.rejects(applyReport(s,{...p,summary:"changed"},optIn,{now:later}),e=>e.status===409);
 const handled={...p,stage:"handled",reportId:"r2",summary:"Verified result"};
 await assert.rejects(applyReport(s,handled,optIn,{now:later}));
 r=await applyReport(s,{...handled,evidenceUrl:"https://example.com/result"},optIn,{now:later});assert.equal(r.state.reviews[0].receipts.handled.actor,"bot");
 assert.deepEqual(Object.keys(r.receipt).sort(),["accepted","duplicate","reportId"]);
});
test("owner-only pin and receipt persist through v2 selected-record Worker actions; machine scope unchanged",async()=>{
 const DB=new LocalDatabase(":memory:");DB.seedLegacy(demoState());const store=new SqlStore(DB);
 const input={revision:0,type:"review.pin",payload:{id:"style",reviewUrl:pin}};
 const req=(x=input)=>new Request("https://workbench.example.com/api/v2/actions",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(x)});
 assert.equal((await createWorker({verify:async()=>false}).fetch(req(),{DB,PAGES_REVIEW_ORIGIN:pagesOrigin})).status,403);
 const w=createWorker({verify:async()=>true});
 assert.equal((await w.fetch(req(),{DB})).status,400);
 assert.equal((await w.fetch(req(),{DB,PAGES_REVIEW_ORIGIN:pagesOrigin})).status,200);
 let state=await store.readSnapshot();assert.equal(state.reviews[0].reviewUrl,pin);
 assert.equal((await w.fetch(req({revision:state.revision,type:"review.decide",payload:{id:"style",optionId:"a"}}),{DB})).status,200);
 state=await store.readSnapshot();assert.equal(state.reviews[0].receipts,undefined);
 const d=state.reviews[0].decision;
 assert.equal((await w.fetch(req({revision:state.revision,type:"review.receipt",payload:receipt("acknowledged",{decidedAt:d.createdAt})}),{DB})).status,200);
 state=await store.readSnapshot();assert.equal(state.reviews[0].receipts.acknowledged.source,"owner");
 assert.equal((await w.fetch(req({revision:state.revision,type:"project.nextAction",payload:{id:"atlas",nextAction:"Check fixture"}}),{DB})).status,200);
 assert.equal((await store.readSnapshot()).projects[0].nextAction,"Check fixture");
 DB.close();
});
test("opt-in reporter receipt uses selected review, remains idempotent, and persists without touching other records",async()=>{
 const s=decided();s.reviews[0].reporterId="bot";const DB=new LocalDatabase(":memory:");DB.seedLegacy(s);const store=new SqlStore(DB);
 const grant={id:"bot",label:"Build Agent",projects:["atlas"],types:["decision.receipt"],workstreams:[]};
 const worker=createWorker({verify:async()=>false,reporter:async()=>grant});
 const body={type:"decision.receipt",reportId:"r1",projectId:"atlas",reviewId:"style",optionId:"a",decidedAt:now,stage:"acknowledged",observedAt:new Date().toISOString(),summary:"Confirmed synthetic receipt"};
 const req=()=>new Request("https://workbench.example.com/api/report",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
 assert.equal((await worker.fetch(req(),{DB})).status,201);
 assert.equal((await worker.fetch(req(),{DB})).status,200);
 const out=await store.readSnapshot();assert.equal(out.reviews[0].receipts.acknowledged.actor,"bot");assert.equal(out.revision,s.revision+1);assert.deepEqual(out.workstreams,s.workstreams);
 DB.close();
});
test("workshop and structured approval pathways are not repurposed as preference receipts",()=>{
 let s=decided();s.reviews[0].mode="workshop";
 assert.throws(()=>act(s,"review.receipt",receipt("acknowledged")),e=>e.status===409);
});
