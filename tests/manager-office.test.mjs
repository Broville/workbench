import {test} from "node:test";
import assert from "node:assert/strict";
import {managerOffice} from "../web/manager-office.mjs";
const now=Date.parse("2026-01-01T00:00:00Z");
function state(){
 const p={id:"p1",name:"Fictional Project",sourceUrl:"https://example.com/repo",status:"active",lifecycle:{activeWorker:true},worker:{phase:"running",taskId:"i1",leaseExpiresAt:"2026-01-01T00:01:00Z"}};
 const i={id:"i1",projectId:"p1",title:"Selected work",status:"open",presentationStatus:{key:"working"},target:{sourceUrl:p.sourceUrl},pm:{id:"review",status:"pending",candidate:"candidate"}};
 return {revision:1,observedAt:new Date(now).toISOString(),projects:[p],issues:[i,{id:"q",projectId:"p1",title:"Queued task",status:"open",queued:true,position:2,presentationStatus:{key:"queued"}},{id:"closed",projectId:"p1",title:"Finished task",status:"closed",presentationStatus:{key:"closed"}}],pmReviews:[{id:"review",projectId:"p1",issueId:"i1",status:"pending",candidate:"candidate",checks:[{required:true,status:"passed"},{required:true,status:"failed"}],artifactIds:["fictional"],evidenceUrl:"https://example.com/test"}],commandDeck:{schemaVersion:1,progress:[{id:"i1",projectId:"p1",title:"Selected work",working:true,presentationStatus:{key:"working"},reviewId:"review"}],attention:[{targetId:"review",projectId:"p1",title:"Review exact candidate",kind:"pm_testing",actionLabel:"Open Showcase"}]}};
}
test("unknown, disconnected and stale are not presented as active",()=>{
 let s=state();assert.equal(managerOffice(s,{connected:false,now}).available,false);assert.equal(managerOffice(s,{connected:true,now:now+120001}).available,false);s.observedAt=new Date(now+1).toISOString();assert.equal(managerOffice(s,{connected:true,now}).available,false);
});
test("exact projection reports live lease, queue, closed and owner decision",()=>{
 const s=state(),copy=structuredClone(s),m=managerOffice(s,{connected:true,now});assert.equal(m.available,true);assert.equal(m.active.total,1);assert.equal(m.upcoming.total,1);assert.equal(m.completed.total,1);assert.equal(m.decisions.total,1);assert.equal(m.recommendation[0],"Review the first owner decision");assert.match(m.decisions.items[0].checks.summary,/1 of 2 required checks reported passed/);assert.match(m.decisions.items[0].checks.summary,/not established/);assert.equal(m.decisions.items[0].checks.artifacts,1);assert.deepEqual(s,copy);
});
test("expired worker lease or wrong worker identity is not working",()=>{
 const s=state();s.projects[0].worker.leaseExpiresAt=new Date(now-1).toISOString();let m=managerOffice(s,{connected:true,now});assert.equal(m.active.total,0);assert.equal(m.selected.total,1);assert.equal(m.selected.items[0].status,"Checking");s.projects[0].worker.leaseExpiresAt=new Date(now+60000).toISOString();s.projects[0].worker.taskId="wrong";m=managerOffice(s,{connected:true,now});assert.equal(m.active.total,0);
});
test("mismatched review candidate must not claim checks; unsafe links omitted",()=>{
 const s=state();s.pmReviews[0].candidate="wrong";s.commandDeck.progress[0].sourceIssue="https://user:password@example.com";s.commandDeck.progress[0].sourceChecks="javascript:alert(1)";const m=managerOffice(s,{connected:true,now});assert.equal(m.decisions.items[0].checks.current,false);assert.equal(m.decisions.items[0].checks.artifacts,0);assert.equal(m.active.items[0].source,null);assert.equal(m.active.items[0].evidence,null);
});
test("batch companions and canceled items are not counted as completed or queued",()=>{
 const s=state();s.issues.push({id:"comp",projectId:"p1",status:"open",queued:true,batchRootId:"i1",title:"Companion"},{id:"cancel",projectId:"p1",status:"retired",presentationStatus:{key:"canceled"},title:"Canceled"},{id:"planned",projectId:"p1",status:"open",queued:true,plannedBatchId:"plan",title:"Planned member"});
 const m=managerOffice(s,{connected:true,now});assert.equal(m.upcoming.total,1);assert.equal(m.completed.total,1);
});
test("reports list count and omission rather than silently hiding work",()=>{
 const s=state();for(let i=0;i<20;i++)s.issues.push({id:"other"+i,projectId:"p1",title:"Task "+i,status:"open",queued:true,presentationStatus:{key:"queued"}});const m=managerOffice(s,{connected:true,now});assert.equal(m.upcoming.total,21);assert.equal(m.upcoming.items.length,12);assert.equal(m.upcoming.omitted,9);
});
