import test from "node:test";
import assert from "node:assert/strict";
import {applyAction,demoState} from "../core/state.mjs";
import {presentState} from "../core/status.mjs";
import {defaultCIPolicy,planCI} from "../core/ci-policy.mjs";
import {applyReport} from "../core/report.mjs";
import {guardedAction,actionGuards} from "../core/action-preconditions.mjs";
const head="a".repeat(40),tree="b".repeat(40),check={id:"unit",lane:"standardLinux",os:"linux",command:"npm test",required:true,providerRequired:false};
const runner=(kind,os="linux",more={})=>({kind,os,runnerId:kind+"-"+os,location:kind==="local"?"Fictional isolated local":"Fictional hosted",online:true,toolchain:true,resources:true,authorized:true,permissionSatisfied:true,paid:false,...more});
const evidence=(kind,status,more={})=>({checkId:"unit",head,tree,os:"linux",command:check.command,kind,runnerId:kind+"-linux",location:"Fictional exact runner",status,verified:true,executed:status!=="unavailable",evidenceUrl:"https://example.test/log",...more});
const plan=(policy=defaultCIPolicy(),extra={})=>planCI(policy,{head,tree,checks:[check],observations:[],runners:[runner("github"),runner("local")],requirementsVerified:true,...extra});
test("defaults are projected without mutating existing per-project settings; exact owner action CAS and no reporter write",async()=>{
 let s=demoState(),p=defaultCIPolicy();assert.equal(s.projects[0].ciPolicy,undefined);assert.equal(presentState(s).projects[0].ciPolicy.standardLinux.priority,"github");assert.equal(presentState(s).projects[0].ciPolicy.compatibility.macos.required,false);
 const payload={projectId:"atlas",policyRevision:0,standardLinux:{...p.standardLinux,priority:"local"},compatibility:p.compatibility};
 const action={type:"ci.configure",revision:s.revision,payload,guardToken:(await actionGuards(s))["ci:atlas"],actionId:"11111111-1111-1111-1111-111111111111"};
 s=await guardedAction(s,action);assert.equal(s.projects[0].ciPolicy.revision,1);assert.equal(s.projects[0].ciPolicy.standardLinux.priority,"local");assert.equal(s.projects[1].ciPolicy,undefined);
 assert.throws(()=>applyAction(s,{type:"ci.configure",revision:s.revision,payload}),/policy changed/);
 await assert.rejects(applyReport(s,{type:"ci.configure",projectId:"atlas",reportId:"not-owner"},{id:"agent",label:"Agent",projects:["atlas"],types:["ci.configure"],workstreams:[]}),/Unsupported report/);
});
test("priority, exact success, failure, running, fallback only genuine preexecution unavailability, no runner authority",()=>{
 const p=defaultCIPolicy();assert.equal(plan(p).checks[0].kind,"github");p.standardLinux.priority="local";assert.equal(plan(p).checks[0].kind,"local");
 const alt=plan(p,{runners:[runner("github"),runner("local",undefined,{authorized:false})]});assert.equal(alt.checks[0].kind,"github");assert.equal(alt.executionPermit,false);assert.equal(alt.providerStatusWritten,false);
 assert.equal(plan(p,{observations:[evidence("local","unavailable")]}).checks[0].kind,"github");
 assert.equal(plan(p,{observations:[evidence("local","failed")]}).checks[0].status,"blocked");
 assert.equal(plan(p,{observations:[evidence("local","queued")]}).checks[0].status,"pending");
 assert.equal(plan(p,{observations:[evidence("github","passed")]}).checks[0].status,"reuse");
 assert.equal(plan(p,{observations:[evidence("github","passed",{tree:"c".repeat(40)})]}).checks[0].status,"recommend");
 assert.equal(plan(p,{observations:[evidence("github","passed",{executed:false})]}).checks[0].status,"recommend");
 assert.equal(plan(p,{runners:[runner("local","macos"),runner("github",undefined,{paid:true})]}).checks[0].status,"blocked");
 assert.throws(()=>plan(p,{requirementsVerified:false}),/independently verified/);
});
test("standard Linux is independent of Linux native and optional Mac/Windows; provider-required hosted checks cannot be substituted",()=>{
 const p=defaultCIPolicy();p.compatibility.macos.required=true;p.compatibility.windows.required=true;
 let v=plan(p);assert.deepEqual(v.checks.filter(x=>x.status==="blocked").map(x=>x.lane),["macos","windows"]);
 const mac={id:"mac",lane:"macos",os:"macos",command:"build native",required:true,providerRequired:true},win={id:"win",lane:"windows",os:"windows",command:"test native",required:true,providerRequired:false};
 v=plan(p,{checks:[check,mac,win],runners:[runner("github"),runner("local","macos"),runner("local","windows")]});assert.match(v.checks.find(x=>x.checkId==="mac").reason,/provider check/);assert.equal(v.checks.find(x=>x.checkId==="win").kind,"local");
 p.compatibility.windows.github=false;p.compatibility.windows.local=false;v=plan(p,{checks:[check,mac,win],runners:[runner("github"),runner("github","macos"),runner("local","windows")]});assert.equal(v.checks.find(x=>x.checkId==="win").status,"blocked");assert.equal(v.checks.find(x=>x.checkId==="mac").kind,"github");
 p.compatibility.macos.required=false;v=plan(p,{checks:[check,mac],runners:[runner("github"),runner("local","macos")]});assert.equal(v.checks.find(x=>x.checkId==="mac").status,"blocked"); // independent provider requirement not erased
});
