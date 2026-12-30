import {fixtureSourcePlan,qualifySource} from "./fixtures/source-delivery.mjs";
import test from 'node:test';import assert from 'node:assert/strict';import {applyAction,demoState} from '../core/state.mjs';import {applyReport} from '../core/report.mjs';import {presentState} from '../core/status.mjs';
const now='2026-12-28T21:00:00.000Z',head='a'.repeat(40),repo='https://github.com/example/atlas',projectId='atlas';
const act=(s,type,payload)=>applyAction(s,{revision:s.revision,type,payload},{now}),q=s=>s.projects[0].queueControl;
const grant={id:'fictional-agent',label:'Fictional Agent',projects:[projectId],types:['issue.adapter','issue.batch','worker.lifecycle','pm.showcase','pm.merge_scope'],workstreams:[]};
const receipt=(i,n,over={})=>({provider:'github',repositoryId:'123456',externalId:String(5000+n),number:n,url:repo+'/issues/'+n,state:'open',title:i.approval.title,body:i.approval.body+'\n\n<!-- workbench-request:'+i.id+' -->',marker:'<!-- workbench-request:'+i.id+' -->',matches:1,observedAt:now,evidenceUrl:repo+'/issues/'+n,prUrl:repo+'/pull/4',prNumber:4,prHead:head,prIssueId:String(5000+n),checksUrl:repo+'/pull/4/checks',checksHead:head,...over});
const report=async(s,p)=>applyReport(s,{projectId,observedAt:now,...p},grant,{now});
const lookup=(s,i,n,reportId,over={})=>report(s,{type:'issue.adapter',issueId:i.id,draftRevision:1,op:'lookup',reportId,receipt:receipt(i,n,over)});
async function fixture(){let s=demoState();s.projects[0].identity={provider:'github',externalId:'123456'};s.projects[0].sourceUrl=repo;s=act(s,'queue.settings',{projectId,queueRevision:0,autoImplementation:true,autoOrder:true});for(let n=1;n<=3;n++){s=act(s,'intake.request',{projectId,channel:'chat',sourceId:'fictional-'+n,text:'Related fixture '+n});let i=s.issues.at(-1);s=act(s,'issue.approve',{projectId,issueId:i.id,draftRevision:1,title:i.title,body:i.body});i=s.issues.at(-1);s=(await lookup(s,i,n,'lookup-'+n)).state}return s}
const batch=(s,ids=s.issues.slice(0,2).map(i=>i.id))=>({type:'issue.batch',projectId,observedAt:now,reportId:'batch-selection',queueRevision:q(s).revision,issueIds:ids,reason:'Related source and tests; preserve queue order.'});
const pm=(s,ids=q(s).activeBatch.issueIds)=>({projectId,issueId:q(s).activeIssueId,revision:1,candidate:head,title:'Combined Fictional PM',changes:['Related fixture changes'],whatToTest:['Each item'],checks:[{label:'Combined tests',status:'passed',required:true,evidenceUrl:repo+'/pull/4/checks'}],appUrl:'https://example.com/canary',evidenceUrl:'https://example.com/fixture',mergeAfterPM:true,releasePlan:fixtureSourcePlan,batchIssues:ids.map(issueId=>({issueId,acceptance:'Verified scoped fixture behavior',evidenceUrl:repo+'/pull/4/checks'}))});
test('exact approved batch is one worker and one PM; every external closure independently verified',async()=>{
 let s=await fixture(),[a,b,c]=s.issues;await assert.rejects(report(s,batch(s,[a.id,'not-approved'])),/approved compatible/);await assert.rejects(report(s,batch(s,[a.id,c.id,b.id])),/queue order/);
 let first=await report(s,batch(s));s=first.state;assert.deepEqual(q(s).activeBatch.issueIds,[a.id,b.id]);assert.equal(first.receipt.executionPermit,false);assert.equal(q(s).activeIssueId,a.id);assert.equal(s.issues.find(i=>i.id===b.id).queued,false);assert.equal(s.workstreams.filter(w=>w.id==='issue:'+b.id).length,0);
 const rootGrant={...grant,workstreams:['issue:'+a.id,'issue:'+b.id]},worker=(task,op,seq)=>({type:'worker.lifecycle',projectId,workstreamId:'issue:'+task,taskId:task,runId:'fixture-run',generation:1,seq,op,observedAt:now,reportId:task+':'+op,summary:'Fictional '+op,evidenceUrl:'https://example.com/proof'});
 await assert.rejects(applyReport(s,worker(b.id,'start',0),rootGrant,{now}),/selected managed issue|outside scope/);
 assert.throws(()=>act(s,'pm.publish',pm(s,[a.id])),/every selected/);
 s=(await applyReport(s,worker(a.id,'start',0),rootGrant,{now})).state;assert.throws(()=>act(s,'queue.batch_split',{projectId,queueRevision:q(s).revision,issueIds:[b.id]}),/active worker/);
 await assert.rejects(lookup(s,s.issues[1],2,'premature-closure',{state:'closed'}),/terminal success/);
 s=act(s,'pm.publish',pm(s));let r=s.pmReviews[0];assert.equal(r.batchIssues.length,2);
 await assert.rejects(lookup(s,s.issues[0],1,'premature-root-closure',{state:'closed'}),/terminal success/);
 s=act(s,'pm.decide',{projectId,issueId:a.id,id:r.id,revision:1,candidate:head,outcome:'approved'});
 const scope=await report(s,{type:'pm.merge_scope',issueId:a.id,id:r.id,revision:1,candidate:head,prUrl:repo+'/pull/4',reportId:'merge-scope'});
 assert.equal(scope.receipt.mergeScope.batchIssues.length,2);assert.equal(scope.receipt.executionPermit,false);
 s=(await applyReport(s,worker(a.id,'success',1),rootGrant,{now})).state;
 s=await qualifySource(s,rootGrant,now,a.id);s=(await lookup(s,s.issues[0],1,'root-closed',{state:'closed'})).state;assert.equal(q(s).activeIssueId,a.id);assert.ok(q(s).activeBatch);
 s=(await lookup(s,s.issues[1],2,'member-closed',{state:'closed'})).state;assert.equal(q(s).activeIssueId,c.id);assert.equal(q(s).activeBatch,undefined);assert.deepEqual(q(s).lastBatch.issueIds,[a.id,b.id]);assert.equal(s.issues[0].status,'closed');assert.equal(s.issues[1].status,'closed');
});
test('batch split before execution requeues only requested members; changed member head invalidates combined PM',async()=>{
 let s=await fixture(),[a,b,c]=s.issues;s=(await report(s,batch(s,[a.id,b.id,c.id]))).state;s=act(s,'queue.batch_split',{projectId,queueRevision:q(s).revision,issueIds:[c.id]});assert.deepEqual(q(s).activeBatch.issueIds,[a.id,b.id]);assert.equal(s.issues[2].queued,true);
 s=act(s,'pm.publish',pm(s));let other='b'.repeat(40);s=(await lookup(s,s.issues[1],2,'changed-member',{prHead:other,checksHead:other})).state;assert.equal(s.pmReviews[0].status,'superseded');assert.throws(()=>act(s,'pm.decide',{projectId,issueId:a.id,id:s.pmReviews[0].id,revision:1,candidate:head,outcome:'approved'}));
});

test('authoritative eligibility excludes reviewed, stale, adopted, evidence-only and previously started scopes; explicit owner selection requeues untouched current root',async()=>{
 let s=await fixture(),[a,b,c]=s.issues;
 const availability=x=>presentState(x,now).projects.find(p=>p.id===projectId).batchAvailability;
 assert.deepEqual(availability(s).eligibleIssueIds,[a.id,b.id,c.id]);
 for(const patch of [{pm:{status:'approved'}},{adoption:{number:2}},{retirement:{status:'pending'}},{release:{phase:'publishing'}},{draftRevision:2},{target:{identity:{provider:'github',externalId:'not-current'},sourceUrl:repo}},{external:{...b.external,state:'closed'}},{batchRootId:a.id}]){
   const bad=structuredClone(s);Object.assign(bad.issues[1],patch);assert.deepEqual(availability(bad).eligibleIssueIds,[a.id,c.id]);assert.throws(()=>act(bad,'queue.batch_select',{projectId,queueRevision:q(bad).revision,issueIds:[a.id,b.id],reason:'Rejected'}));
 }
 const past=structuredClone(s);past.workstreams.push({id:'issue:'+b.id,projectId,workerRun:{retained:false,phase:'succeeded'}});assert.deepEqual(availability(past).eligibleIssueIds,[a.id,c.id]);
 const reviewed=structuredClone(s);reviewed.issues[0].pm={status:'approved'};assert.equal(availability(reviewed).available,false);assert.match(availability(reviewed).reason,/Current Issue Completes/);
 for(const phase of ['running','paused','succeeded','failed','cancelled']){const bad=structuredClone(s);bad.projects[0].worker={taskId:a.id,phase};assert.equal(availability(bad).available,false);}
 await assert.rejects(report(s,batch(s,[b.id,c.id])),/Agent batch cannot preempt/);
 s=act(s,'queue.batch_select',{projectId,queueRevision:q(s).revision,issueIds:[b.id,c.id],reason:'Explicit owner selected related companion scopes only'});
 assert.deepEqual(q(s).activeBatch.issueIds,[b.id,c.id]);assert.equal(q(s).activeIssueId,b.id);assert.equal(s.issues.find(i=>i.id===a.id).queued,true);assert.equal(s.issues.find(i=>i.id===a.id).selection,undefined);assert.equal(availability(s).splitAvailable,true);
 s=act(s,'queue.batch_split',{projectId,queueRevision:q(s).revision,issueIds:[c.id]});assert.equal(q(s).activeIssueId,b.id);assert.equal(q(s).activeBatch,undefined);assert.equal(s.issues.filter(i=>i.queued).length,2);
});
