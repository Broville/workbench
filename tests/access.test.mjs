import test from "node:test";
import assert from "node:assert/strict";
import {verifyAccess} from "../server/access.mjs";
import {createWorker} from "../server/worker.mjs";
const env={ACCESS_ISSUER:"https://example.cloudflareaccess.com",ACCESS_AUDIENCE:"sample-audience",OWNER_EMAIL:"owner@example.com",WORKBENCH_HOST:"workbench.example.com"};
const enc=(x)=>Buffer.from(JSON.stringify(x)).toString("base64url");
test("signed assertion, owner, audience, expiry and issuer are all mandatory",async()=>{
 const pair=await crypto.subtle.generateKey({name:"RSASSA-PKCS1-v1_5",modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:"SHA-256"},true,["sign","verify"]);
 const jwk=await crypto.subtle.exportKey("jwk",pair.publicKey);jwk.kid="test";
 const fetchKeys=async()=>new Response(JSON.stringify({keys:[jwk]}));
 const claims={iss:env.ACCESS_ISSUER,aud:[env.ACCESS_AUDIENCE],email:env.OWNER_EMAIL,iat:100,exp:300};
 const token=async(overrides={},header={alg:"RS256",kid:"test"})=>{
  const message=enc(header)+"."+enc({...claims,...overrides});
  const sig=await crypto.subtle.sign("RSASSA-PKCS1-v1_5",pair.privateKey,new TextEncoder().encode(message));
  return message+"."+Buffer.from(sig).toString("base64url");
 };
 const req=async(override={},header)=>new Request("https://"+env.WORKBENCH_HOST+"/api/state",{headers:{"Cf-Access-Jwt-Assertion":await token(override,header)}});
 const opts={fetchKeys,now:200};
 assert.equal(await verifyAccess(await req(),env,opts),true);
 for(const bad of [{email:"not-owner@example.com"},{aud:["other"]},{aud:[env.ACCESS_AUDIENCE,"other"]},{iss:"https://other.cloudflareaccess.com"},{exp:200},{iat:400},{nbf:300}])assert.equal(await verifyAccess(await req(bad),env,opts),false);
 assert.equal(await verifyAccess(await req({}, {alg:"none",kid:"test"}),env,opts),false);
 assert.equal(await verifyAccess(await req(),{...env,OWNER_EMAIL:""},opts),false);
 assert.equal(await verifyAccess(new Request("https://"+env.WORKBENCH_HOST,{headers:{"Cf-Access-Authenticated-User-Email":env.OWNER_EMAIL}}),env,opts),false);
});
test("worker refuses unauthenticated static routes and API before accessing any binding",async()=>{
 const worker=createWorker({verify:async()=>false});
 for(const path of ["/","/assets/workbench-icon.png","/api/state","/api/actions"]){const response=await worker.fetch(new Request("https://workbench.example.com"+path),{});assert.equal(response.status,403);assert.equal(response.headers.get("cache-control"),"no-store");}
});
test("authenticated worker does not permit cross-site mutations",async()=>{
 const w=createWorker({verify:async()=>true});
 const r=await w.fetch(new Request("https://workbench.example.com/api/actions",{method:"POST",headers:{origin:"https://evil.example","content-type":"application/json"},body:"{}"}),{});assert.equal(r.status,403);
});
