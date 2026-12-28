import test from "node:test";
import assert from "node:assert/strict";
import {demoState} from "../core/state.mjs";
import {applyReport} from "../core/report.mjs";
import {createWorker} from "../server/worker.mjs";
import {LocalDatabase} from "../server/local-store.mjs";
import {SqlStore} from "../server/store.mjs";
import {verifyReporter} from "../server/access.mjs";
const now="2026-12-28T17:00:00.000Z",options={now};
const grant={id:"robot",label:"Build Bot",clientId:"robot.access",enabled:true,projects:["atlas"],types:["progress","event","review.request"],workstreams:["map"]};
const base={type:"progress",reportId:"build-1",projectId:"atlas",observedAt:now,summary:"Test completed",evidenceUrl:"https://example.com/results",workstreamId:"map",status:"verified",nextStep:"Review results"};
function seed(){const s=demoState();s.workstreams.forEach(w=>w.updatedAt="2026-12-28T16:00:00.000Z");return s;}
test("progress is attributed, scoped, tested state immutably updated, exact retry deduplicates",async()=>{
 const s=seed(),first=await applyReport(s,base,grant,options);
 assert.equal(s.revision,0);assert.equal(first.state.revision,1);assert.equal(first.state.workstreams[0].status,"verified");
 assert.equal(first.state.workstreams[0].reporterLabel,"Build Bot");assert.match(first.state.events.at(-1).summary,/Build Bot reported/);
 assert.deepEqual(Object.keys(first.receipt).sort(),["accepted","duplicate","reportId"]);
 const second=await applyReport(first.state,{...base},grant,options);assert.equal(second.receipt.duplicate,true);assert.equal(second.state.revision,1);
 await assert.rejects(applyReport(first.state,{...base,summary:"Different event"},grant,options),e=>e.status===409);
});
test("scope, timestamps, pause, evidence, arbitrary fields and untrusted media fail closed",async()=>{
 const s=seed();
 for(const bad of [
  {...base,projectId:"forge"}, {...base,workstreamId:"export"}, {...base,status:"verified",evidenceUrl:""},
  {...base,summary:"bogus",run:"shell"}, {...base,observedAt:"2026-12-28T00:00:00Z"}, {...base,observedAt:"2026-12-29T00:00:00Z"},
  {...base,type:"review.decide"}, {...base,type:"deploy"}
 ])await assert.rejects(applyReport(s,bad,grant,options));
 s.workstreams[0].status="paused";await assert.rejects(applyReport(s,base,grant,options),e=>e.status===409);
 const badReview={type:"review.request",reportId:"rev1",projectId:"atlas",observedAt:now,summary:"Review",title:"Pick",options:[{id:"a",label:"A",mediaUrl:"https://tracker.example.com/a.png"},{id:"b",label:"B"}]};
 await assert.rejects(applyReport(s,badReview,grant,options));
});
test("stable keyed streams and review requests do not create duplicates or decisions",async()=>{
 let s=seed();const p={type:"progress",reportId:"new-1",projectId:"atlas",observedAt:now,summary:"Started",workstreamKey:"review-ui",title:"Review UI",status:"running",nextStep:"Check"};
 s=(await applyReport(s,p,grant,options)).state;
 s=(await applyReport(s,{...p,reportId:"new-2",status:"waiting",summary:"Waiting"},grant,options)).state;
 assert.equal(s.workstreams.filter(x=>x.id==="agent:robot:atlas:review-ui").length,1);
 const review={type:"review.request",reportId:"rev1",projectId:"atlas",observedAt:now,summary:"Choose style",title:"Pick",options:[{id:"a",label:"A"},{id:"b",label:"B"}]};
 s=(await applyReport(s,review,grant,options)).state;
 assert.equal(s.reviews.at(-1).status,"pending");assert.equal(s.reviews.at(-1).decision,null);
 assert.equal((await applyReport(s,review,grant,options)).state.reviews.length,s.reviews.length);
});
test("reporter JWT requires separate audience, service identity, explicit enabled grant and POST path",async()=>{
 const env={ACCESS_ISSUER:"https://example.cloudflareaccess.com",ACCESS_AUDIENCE:"owner-aud",REPORT_AUDIENCE:"agent-aud",WORKBENCH_HOST:"workbench.example.com",REPORTER_GRANTS:[grant]};
 const pair=await crypto.subtle.generateKey({name:"RSASSA-PKCS1-v1_5",modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:"SHA-256"},true,["sign","verify"]);
 const jwk=await crypto.subtle.exportKey("jwk",pair.publicKey);jwk.kid="test";
 const claims={type:"app",iss:env.ACCESS_ISSUER,aud:["agent-aud"],common_name:grant.clientId,sub:"",iat:100,exp:300};
 const enc=x=>Buffer.from(JSON.stringify(x)).toString("base64url");
 async function request(over={},path="/api/report",method="POST"){
  const msg=enc({alg:"RS256",kid:"test"})+"."+enc({...claims,...over}); const sig=await crypto.subtle.sign("RSASSA-PKCS1-v1_5",pair.privateKey,new TextEncoder().encode(msg));
  return new Request("https://"+env.WORKBENCH_HOST+path,{method,headers:{"Cf-Access-Jwt-Assertion":msg+"."+Buffer.from(sig).toString("base64url")}});
 }
 const opts={now:200,fetchKeys:async()=>new Response(JSON.stringify({keys:[jwk]}))};
 assert.equal((await verifyReporter(await request(),env,opts)).id,"robot");
 assert.equal((await verifyReporter(await request({aud:"agent-aud"}),env,opts)).id,"robot");
 for(const over of [{aud:["owner-aud"]},{aud:["agent-aud","owner-aud"]},{aud:["agent-aud","reader-aud"]},{common_name:"other.access"},{sub:"owner"},{email:"owner@example.com"},{exp:200}])assert.equal(await verifyReporter(await request(over),env,opts),null);
 assert.equal(await verifyReporter(await request({},"/api/state","GET"),env,opts),null);
 assert.equal(await verifyReporter(await request({},"/api/report","GET"),env,opts),null);
 assert.equal(await verifyReporter(await request(),{...env,REPORTER_GRANTS:[{...grant,enabled:false}]},opts),null);
 assert.equal(await verifyReporter(await request(),{...env,DECISION_AUDIENCE:"reader-aud",DECISION_GRANTS:[{id:"reader",clientId:grant.clientId,enabled:true}]},opts),null);
 assert.equal(await verifyReporter(await request(),{...env,DECISION_AUDIENCE:env.REPORT_AUDIENCE},opts),null);
 assert.equal(await verifyReporter(await request(),{...env,REPORTER_GRANTS:[grant,{...grant,clientId:"other.access"}]},opts),null);
});
test("service credentials can't access owner endpoints; API receipts don't expose private state",async()=>{
 const DB=new LocalDatabase(":memory:");DB.seedLegacy(seed());
 const worker=createWorker({verify:async()=>false,reporter:async()=>grant});
 let r=await worker.fetch(new Request("https://workbench.example.com/api/state"),{DB});assert.equal(r.status,403);
 r=await worker.fetch(new Request("https://workbench.example.com/api/actions",{method:"POST",body:"{}"}),{DB});assert.equal(r.status,403);
 r=await worker.fetch(new Request("https://workbench.example.com/"),{DB});assert.equal(r.status,403);
 const input={...base,observedAt:new Date().toISOString()};let req=()=>new Request("https://workbench.example.com/api/report",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(input)});
 r=await worker.fetch(req(),{DB});assert.equal(r.status,201);assert.deepEqual(await r.json(),{accepted:true,duplicate:false,reportId:"build-1"});
 r=await worker.fetch(req(),{DB});assert.equal(r.status,200);assert.equal((await r.json()).duplicate,true);assert.equal((await new SqlStore(DB).readSnapshot()).revision,1);DB.close();
});
