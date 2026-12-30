import test from "node:test";
import assert from "node:assert/strict";
import {activityGroups,paletteIndex} from "../web/activity.mjs";
import {emptyState,applyAction} from "../core/state.mjs";
const fixture={...emptyState(),projects:[{id:"atlas",name:"Atlas"},{id:"forge",name:"Forge"}],workstreams:[{id:"map",projectId:"atlas",title:"Map rendering",nextStep:"Current next step"},{id:"other",projectId:"forge",title:"Map rendering",nextStep:"Don't mix projects"}],events:[
{id:"one",projectId:"atlas",type:"workstream.create",summary:"Queued: Map rendering",createdAt:"2026-12-28T17:00:00Z",evidenceUrl:""},
{id:"two",projectId:"atlas",type:"workstream.update",summary:"Map rendering: verified",createdAt:"2026-12-28T17:10:00Z",evidenceUrl:"https://example.com/evidence"},
{id:"three",projectId:"forge",type:"workstream.update",summary:"Map rendering: blocked",createdAt:"2026-12-28T17:12:00Z",evidenceUrl:""},
{id:"four",projectId:"atlas",type:"agent.event",summary:"Agent reported: completed trial",createdAt:"2026-12-28T17:15:00Z",evidenceUrl:""},
{id:"five",projectId:"atlas",type:"workstream.update",summary:"Map rendering: running",createdAt:"2026-12-28T18:30:00Z",evidenceUrl:"",title:"Map rendering",entityId:"map",status:"running",nextStep:"Historical next step"}
]};
test("milestones group only exact workstream within a short window and retain all raw events",()=>{
 const groups=activityGroups(fixture);assert.equal(groups.length,4);assert.deepEqual(groups.map(g=>g.id),["five","four","three","two"]);
 assert.equal(groups[3].events.length,2);assert.equal(groups[3].latest.currentStep,"Current next step");assert.match(groups[3].reportedVerification,/Reported verified/);assert.deepEqual(groups[3].evidence,["https://example.com/evidence"]);
 assert.equal(groups[0].latest.nextStep,"Historical next step");assert.equal(groups[0].latest.currentStep,"");assert.equal(groups[2].latest.project,"Forge");assert.equal(groups[2].latest.status,"blocked");assert.equal(groups[1].latest.status,"reported");assert.equal(activityGroups(fixture,true).length,5);
 assert.equal(paletteIndex("atlas"),paletteIndex("atlas"));
});
test("ambiguous legacy titles stay untouched; historical evidence not fabricated",()=>{
 const state=structuredClone(fixture);state.workstreams.push({...state.workstreams[0],id:"map2"});const g=activityGroups(state).find(x=>x.id==="two");assert.equal(g.events.length,1);assert.equal(g.latest.status,"reported");assert.equal(g.latest.currentStep,"");
});
test("new event context captures immutable workstream snapshot without changing schema",()=>{
 let s=emptyState();const opts={now:"2026-12-28T17:00:00Z",uuid:(()=>{let n=0;return ()=>"id"+(++n)})()};
 s=applyAction(s,{revision:0,type:"project.create",payload:{name:"Atlas",description:"",objective:"",sourceUrl:""}},opts);
 // Explicit historical legacy rows; the current owner reducer cannot create them.
 s.workstreams.push({id:"historic",projectId:s.projects[0].id,title:"Map",status:"verified",nextStep:"Review",updatedAt:opts.now,evidenceUrl:"https://example.com/evidence"});
 s.events.push({id:"old1",projectId:s.projects[0].id,type:"workstream.create",summary:"Queued: Map",createdAt:opts.now,evidenceUrl:"",entityId:"historic",title:"Map",status:"queued",nextStep:"Test"},{id:"old2",projectId:s.projects[0].id,type:"workstream.update",summary:"Map: verified",createdAt:opts.now,evidenceUrl:"https://example.com/evidence",entityId:"historic",title:"Map",status:"verified",nextStep:"Review"});
 assert.equal(s.events[1].nextStep,"Test");assert.equal(s.events[2].nextStep,"Review");assert.equal(s.events[2].entityId,s.workstreams[0].id);assert.equal(s.schemaVersion,1);assert.equal(activityGroups(s)[0].events.length,2);
});
