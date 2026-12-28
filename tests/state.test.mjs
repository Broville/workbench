import test from "node:test";
import assert from "node:assert/strict";
import {emptyState,demoState,applyAction,APIError} from "../core/state.mjs";
const act=(state,type,payload)=>applyAction(state,{revision:state.revision,type,payload});
test("generic state starts empty; demo is explicit and fictional",()=>{let s=emptyState();assert.equal(s.projects.length,0);assert.equal(s.events.length,0);assert.equal(demoState().projects.length,2)});
test("capture, project, workstream, review, decision, evidence event all persist in one revision ledger",()=>{
  let s=emptyState();s=act(s,"project.create",{name:"Example",objective:"Deliver"});let p=s.projects[0];
  s=act(s,"workstream.create",{projectId:p.id,title:"Build",nextStep:"Test"});
  s=act(s,"workstream.update",{id:s.workstreams[0].id,status:"verified",nextStep:"Review",evidenceUrl:"https://example.com/test"});
  s=act(s,"review.create",{projectId:p.id,title:"Style",options:[{id:"a",label:"A",mediaUrl:"/assets/paper.svg"},{id:"b",label:"B"}]});
  s=act(s,"review.decide",{id:s.reviews[0].id,optionId:"a",grade:"A+",notes:"Strong"});
  s=act(s,"capture.create",{projectId:p.id,text:"Next idea"});s=act(s,"event.record",{projectId:p.id,type:"test",summary:"Observed test pass",evidenceUrl:"https://example.com/report"});
  assert.equal(s.revision,7);assert.equal(s.events.length,7);assert.equal(s.reviews[0].decision.grade,"A+");assert.equal(s.events[6].type,"reported.test");
});
test("conflicts fail closed; review cannot be silently revised",()=>{let s=demoState();assert.throws(()=>applyAction(s,{revision:99,type:"capture.create",payload:{text:"x"}}),e=>e.status===409);let next=act(s,"review.decide",{id:"style",optionId:"a"});assert.throws(()=>act(next,"review.decide",{id:"style",optionId:"b"}),e=>e.status===409);assert.equal(s.reviews[0].status,"pending")});
test("invalid statuses, IDs, URLs, options, grades, commands and oversized strings rejected",()=>{let s=demoState();
 for(const [type,payload] of [
  ["project.create",{name:""}],["project.create",{name:"x",sourceUrl:"javascript:alert(1)"}],["workstream.create",{projectId:"missing",title:"No"}],["workstream.update",{id:"map",status:"done"}],["review.create",{projectId:"atlas",title:"x",options:[{id:"x",label:"x"},{id:"x",label:"y"}]}],["review.decide",{id:"style",optionId:"unknown"}],["review.decide",{id:"style",optionId:"a",grade:"admin"}],["event.record",{type:"x",summary:"y",evidenceUrl:"http://127.0.0.1"}],["capture.create",{text:"x".repeat(4001)}],["deploy",{projectId:"atlas"}]
 ])assert.throws(()=>act(s,type,payload),APIError)
});
