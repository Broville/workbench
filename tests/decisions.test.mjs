import test from "node:test";
import assert from "node:assert/strict";
import {decisionInbox} from "../core/decisions.mjs";
import {demoState} from "../core/state.mjs";
import {verifyDecisionReader} from "../server/access.mjs";
import {LocalDatabase} from "../server/local-store.mjs";
import {createWorker} from "../server/worker.mjs";
const dt="2026-12-28T17:00:00.000Z";
const example=(id,projectId,status="decided")=>({id,projectId,title:"Example choice",description:"not returned",status,options:[{id:"a",label:"A",description:"not returned",mediaUrl:""}],decision:status==="decided"?{optionId:"a",grade:"A+",notes:"Good",createdAt:dt}:null});
const state=()=>({...demoState(),reviews:[example("b","atlas"),example("a","forge"),example("c","atlas"),example("pending","atlas","pending")]});
const grant={id:"reader",label:"Decision Reader",clientId:"reader.access",enabled:true,projects:"all"};
const url=q=>new URL("https://workbench.example.com/api/decisions"+q);
test("only decided preferences returned, ordered by timestamp and review id, cursor never skips tied timestamps",()=>{
 const s=state(),first=decisionInbox(s,grant,url("?limit=1"));
 assert.equal(first.decisions[0].reviewId,"a");assert.equal(first.hasMore,true);
 const second=decisionInbox(s,grant,url("?after="+encodeURIComponent(first.nextCursor.after)+"&afterId="+first.nextCursor.afterId+"&limit=1"));
 assert.equal(second.decisions[0].reviewId,"b");assert.equal(second.hasMore,true);
 const third=decisionInbox(s,grant,url("?after="+encodeURIComponent(second.nextCursor.after)+"&afterId="+second.nextCursor.afterId));
 assert.equal(third.decisions[0].reviewId,"c");assert.equal(third.hasMore,false);
 const last=decisionInbox(s,grant,url("?after="+encodeURIComponent(third.nextCursor.after)+"&afterId=c"));
 assert.equal(last.decisions.length,0);assert.equal(last.nextCursor,null);
 const fields=Object.keys(first.decisions[0]).sort();
 assert.deepEqual(fields,["decidedAt","grade","notes","optionId","optionLabel","projectId","projectName","reviewId","reviewPath","title"].sort());
 assert.equal("workstreams" in first,false);assert.equal("revision" in first,false);
});
test("project restriction and malformed cursors",()=>{
 assert.deepEqual(decisionInbox(state(),{projects:["atlas"]},url("")).decisions.map(x=>x.reviewId),["b","c"]);
 assert.throws(()=>decisionInbox(state(),{projects:["no"]},url("?limit=1000")));
 assert.throws(()=>decisionInbox(state(),grant,url("?after=garbage")));
 assert.throws(()=>decisionInbox(state(),grant,url("?afterId=a")));
 assert.throws(()=>decisionInbox(state(),grant,url("?projectId=forge")));
});
test("reader assertion is separate from reporter and owner identity, valid only on GET decisions",async()=>{
 const env={ACCESS_ISSUER:"https://example.cloudflareaccess.com",ACCESS_AUDIENCE:"owner-aud",REPORT_AUDIENCE:"agent-aud",DECISION_AUDIENCE:"reader-aud",WORKBENCH_HOST:"workbench.example.com",DECISION_GRANTS:[grant],REPORTER_GRANTS:[{id:"reporter",clientId:"reporter.access"}]};
 const pair=await crypto.subtle.generateKey({name:"RSASSA-PKCS1-v1_5",modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:"SHA-256"},true,["sign","verify"]);
 const jwk=await crypto.subtle.exportKey("jwk",pair.publicKey);jwk.kid="test";
 const claims={type:"app",iss:env.ACCESS_ISSUER,aud:"reader-aud",common_name:grant.clientId,sub:"",iat:100,exp:300};
 const enc=x=>Buffer.from(JSON.stringify(x)).toString("base64url");
 async function req(over={},p="/api/decisions",method="GET"){
  const msg=enc({alg:"RS256",kid:"test"})+"."+enc({...claims,...over}),sig=await crypto.subtle.sign("RSASSA-PKCS1-v1_5",pair.privateKey,new TextEncoder().encode(msg));
  return new Request("https://"+env.WORKBENCH_HOST+p,{method,headers:{"Cf-Access-Jwt-Assertion":msg+"."+Buffer.from(sig).toString("base64url")}})
 }
 const opts={now:200,fetchKeys:async()=>new Response(JSON.stringify({keys:[jwk]}))};
 assert.equal((await verifyDecisionReader(await req(),env,opts)).id,"reader");
 for(const bad of [{aud:"agent-aud"},{aud:"owner-aud"},{aud:["reader-aud","owner-aud"]},{common_name:"reporter.access"},{email:"owner@example.com"},{exp:200}])assert.equal(await verifyDecisionReader(await req(bad),env,opts),null);
 assert.equal(await verifyDecisionReader(await req({},"/api/report","POST"),env,opts),null);
 assert.equal(await verifyDecisionReader(await req({},"/api/decisions","POST"),env,opts),null);
 assert.equal(await verifyDecisionReader(await req(),{...env,REPORTER_GRANTS:[{id:"reporter",clientId:grant.clientId}]},opts),null);
 assert.equal(await verifyDecisionReader(await req(),{...env,DECISION_GRANTS:[{...grant,enabled:false}]},opts),null);
});
test("decision reader route has no database mutation and no owner or reporter access",async()=>{
 const DB=new LocalDatabase(":memory:");DB.seedLegacy(state());
 const batch=DB.batch.bind(DB);DB.batch=async statements=>{const out=await batch(statements);assert.equal(DB.sqlite.prepare("SELECT count(*) n FROM workbench_meta").get().n,0);return out;};
 const w=createWorker({verify:async()=>false,reporter:async()=>null,decisionReader:async()=>grant});
 const r=await w.fetch(new Request("https://workbench.example.com/api/decisions"),{DB});assert.equal(r.status,200);assert.equal((await r.json()).decisions.length,3);
 for(const p of ["/api/state","/","/api/actions","/api/report"]){const r=await w.fetch(new Request("https://workbench.example.com"+p,{method:p==="/api/report"||p==="/api/actions"?"POST":"GET"}),{DB});assert.equal(r.status,403)}
 assert.equal((await w.fetch(new Request("https://workbench.example.com/api/decisions",{method:"POST"}),{DB})).status,403);DB.close()
});
