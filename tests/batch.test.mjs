import {fixtureSourcePlan,qualifySource} from "./fixtures/source-delivery.mjs";
import test from 'node:test';import assert from 'node:assert/strict';import {applyAction,demoState} from '../core/state.mjs';import {applyReport} from '../core/report.mjs';import {presentState} from '../core/status.mjs';
import {pmContextCurrent} from '../core/pm-review.mjs';
const now='2026-12-28T21:00:00.000Z',head='a'.repeat(40),repo='https://github.com/example/atlas',projectId='atlas';
import {fixtureAction} from './fixtures/duplicate-qualified.mjs';
const act=(s,type,payload)=>fixtureAction(s,{revision:s.revision,type,payload},{now}),q=s=>s.projects[0].queueControl;
const grant={id:'fictional-agent',label:'Fictional Agent',projects:[projectId],types:['issue.adapter','issue.batch','worker.lifecycle','pm.showcase','pm.merge_scope'],workstreams:[]};
const receipt=(i,n,over={})=>({provider:'github',repositoryId:'123456',externalId:String(5000+n),number:n,url:repo+'/issues/'+n,state:'open',title:i.approval.title,body:i.approval.body+'\n\n<!-- workbench-request:'+i.id+' -->',marker:'<!-- workbench-request:'+i.id+' -->',matches:1,observedAt:now,evidenceUrl:repo+'/issues/'+n,prUrl:repo+'/pull/4',prNumber:4,prHead:head,prIssueId:String(5000+n),checksUrl:repo+'/pull/4/checks',checksHead:head,...over});
const report=async(s,p)=>applyReport(s,{projectId,observedAt:now,...p},grant,{now});
const lookup=(s,i,n,reportId,over={})=>report(s,{type:'issue.adapter',issueId:i.id,draftRevision:1,op:'lookup',reportId,receipt:receipt(i,n,over)});
async function fixture(count=3){let s=demoState();s.projects[0].identity={provider:'github',externalId:'123456'};s.projects[0].sourceUrl=repo;s=act(s,'queue.settings',{projectId,queueRevision:0,autoImplementation:true,autoOrder:true});for(let n=1;n<=count;n++){s=act(s,'intake.request',{projectId,channel:'chat',sourceId:'fictional-'+n,text:'Related fixture '+n});let i=s.issues.at(-1);s=act(s,'issue.approve',{projectId,issueId:i.id,draftRevision:1,title:i.title,body:i.body});i=s.issues.at(-1);s=(await lookup(s,i,n,'lookup-'+n)).state}return s}
const batch=(s,ids=s.issues.slice(0,2).map(i=>i.id))=>({type:'issue.batch',projectId,observedAt:now,reportId:'batch-selection',queueRevision:q(s).revision,issueIds:ids,reason:'Related source and tests; preserve queue order.'});
const pm=(s,ids=q(s).activeBatch.issueIds)=>({projectId,issueId:q(s).activeIssueId,revision:1,candidate:head,title:'Combined Fictional PM',changes:['Related fixture changes'],whatToTest:['Each item'],checks:[{label:'Combined tests',status:'passed',required:true,evidenceUrl:repo+'/pull/4/checks'}],appUrl:'https://example.com/canary',evidenceUrl:'https://example.com/fixture',mergeAfterPM:true,releasePlan:fixtureSourcePlan,batchIssues:ids.map(issueId=>({issueId,acceptance:'Verified scoped fixture behavior',evidenceUrl:repo+'/pull/4/checks'}))});
test('exact approved batch is one worker and one PM; every external closure independently verified',async()=>{
 let s=await fixture(),[a,b,c]=s.issues;assert.throws(()=>act(s,'queue.batch_select',{projectId,queueRevision:q(s).revision,issueIds:[a.id,'not-approved'],reason:'Invalid fixture'}),/approved compatible/);await assert.rejects(report(s,batch(s,[a.id,c.id,b.id])),/compatibility proof/);
 s=act(s,'queue.batch_select',{projectId,queueRevision:q(s).revision,issueIds:[a.id,b.id],reason:'Explicit fictional owner group'});assert.deepEqual(q(s).activeBatch.issueIds,[a.id,b.id]);assert.equal(q(s).activeIssueId,a.id);assert.equal(s.issues.find(i=>i.id===b.id).queued,false);assert.equal(s.workstreams.filter(w=>w.id==='issue:'+b.id).length,0);
 const rootGrant={...grant,workstreams:['issue:'+a.id,'issue:'+b.id]},worker=(task,op,seq)=>({type:'worker.lifecycle',projectId,workstreamId:'issue:'+task,taskId:task,runId:'fixture-run',generation:1,seq,op,observedAt:now,reportId:task+':'+op,summary:'Fictional '+op,evidenceUrl:'https://example.com/proof'});
 await assert.rejects(applyReport(s,worker(b.id,'start',0),rootGrant,{now}),/selected managed issue|outside scope/);
 assert.throws(()=>act(s,'pm.publish',pm(s,[a.id])),/every selected/);
 s=(await applyReport(s,worker(a.id,'start',0),rootGrant,{now})).state;assert.throws(()=>act(s,'queue.batch_split',{projectId,queueRevision:q(s).revision,issueIds:[b.id]}),/active worker/);
 await assert.rejects(lookup(s,s.issues[1],2,'premature-closure',{state:'closed'}),/terminal success/);
 s=act(s,'pm.publish',pm(s));let r=s.pmReviews[0];assert.equal(r.batchIssues.length,2);
 await assert.rejects(lookup(s,s.issues[0],1,'premature-root-closure',{state:'closed'}),/terminal success/);
 s=act(s,'pm.decide',{projectId,issueId:a.id,id:r.id,revision:1,candidate:head,outcome:'approved'});
 assert.equal(pmContextCurrent(s,s.projects[0],s.issues[0],s.pmReviews[0]),true);const staleMember=structuredClone(s);staleMember.issues[1].external.prHead='b'.repeat(40);assert.equal(pmContextCurrent(staleMember,staleMember.projects[0],staleMember.issues[0],staleMember.pmReviews[0]),false);
 const scope=await report(s,{type:'pm.merge_scope',issueId:a.id,id:r.id,revision:1,candidate:head,prUrl:repo+'/pull/4',reportId:'merge-scope'});
 assert.equal(scope.receipt.mergeScope.batchIssues.length,2);assert.equal(scope.receipt.executionPermit,false);
 s=(await applyReport(s,worker(a.id,'success',1),rootGrant,{now})).state;
 s=await qualifySource(s,rootGrant,now,a.id);s=(await lookup(s,s.issues[0],1,'root-closed',{state:'closed'})).state;assert.equal(q(s).activeIssueId,a.id);assert.ok(q(s).activeBatch);assert.equal(pmContextCurrent(s,s.projects[0],s.issues[0],s.pmReviews[0]),true);
 s=(await lookup(s,s.issues[1],2,'member-closed',{state:'closed'})).state;assert.equal(q(s).activeIssueId,c.id);assert.equal(q(s).activeBatch,undefined);assert.deepEqual(q(s).lastBatch.issueIds,[a.id,b.id]);assert.equal(s.issues[0].status,'closed');assert.equal(s.issues[1].status,'closed');
});
test('batch split before execution requeues only requested members; changed member head invalidates combined PM',async()=>{
 let s=await fixture(),[a,b,c]=s.issues;s=act(s,'queue.batch_select',{projectId,queueRevision:q(s).revision,issueIds:[a.id,b.id,c.id],reason:'Explicit fictional owner group'});s=act(s,'queue.batch_split',{projectId,queueRevision:q(s).revision,issueIds:[c.id]});assert.deepEqual(q(s).activeBatch.issueIds,[a.id,b.id]);assert.equal(s.issues[2].queued,true);
 s=act(s,'pm.publish',pm(s));let other='b'.repeat(40);s=(await lookup(s,s.issues[1],2,'changed-member',{prHead:other,checksHead:other})).state;assert.equal(s.pmReviews[0].status,'superseded');assert.throws(()=>act(s,'pm.decide',{projectId,issueId:a.id,id:s.pmReviews[0].id,revision:1,candidate:head,outcome:'approved'}));
});

test('ordinary multi-member source iteration retains first historic supersession and owner decision',async()=>{
 let s=await fixture(),[a,b,c]=s.issues;s=act(s,'queue.batch_select',{projectId,queueRevision:q(s).revision,issueIds:[a.id,b.id,c.id],reason:'Explicit fictional owner group'});s=act(s,'pm.publish',pm(s));const pmId=s.pmReviews[0].id;
 s=act(s,'pm.decide',{projectId,issueId:a.id,id:pmId,revision:1,candidate:head,outcome:'approved'});const decision=structuredClone(s.pmReviews[0].decision),first='b'.repeat(40),later='c'.repeat(40);
 for(const [idx,n] of [1,2,0].entries())s=(await lookup(s,s.issues[n],n+1,'first-changed-'+idx,{prHead:first,checksHead:first})).state;
 assert.equal(s.pmReviews[0].priorStatus,'approved');assert.equal(s.pmReviews[0].supersededByHead,first);assert.deepEqual(s.pmReviews[0].decision,decision);
 for(const [idx,n] of [0,1,2].entries())s=(await lookup(s,s.issues[n],n+1,'ordinary-later-'+idx,{prHead:later,checksHead:later})).state;
 assert.ok(s.issues.every(i=>i.external.prHead===later));assert.equal(s.pmReviews[0].priorStatus,'approved');assert.equal(s.pmReviews[0].supersededByHead,first);assert.deepEqual(s.pmReviews[0].decision,decision);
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
 await assert.rejects(report(s,batch(s,[b.id,c.id])),/compatibility proof/);
 s=act(s,'queue.batch_select',{projectId,queueRevision:q(s).revision,issueIds:[b.id,c.id],reason:'Explicit owner selected related companion scopes only'});
 assert.deepEqual(q(s).activeBatch.issueIds,[b.id,c.id]);assert.equal(q(s).activeIssueId,b.id);assert.equal(s.issues.find(i=>i.id===a.id).queued,true);assert.equal(s.issues.find(i=>i.id===a.id).selection,undefined);assert.equal(availability(s).splitAvailable,true);
 s=act(s,'queue.batch_split',{projectId,queueRevision:q(s).revision,issueIds:[c.id]});assert.equal(q(s).activeIssueId,b.id);assert.equal(q(s).activeBatch,undefined);assert.equal(s.issues.filter(i=>i.queued).length,2);
});

test("future plan survives an active worker, rejects member-alone dispatch and stale CAS, and automatically selects all only after real closure",async()=>{
 let s=await fixture(5),[a,b,c,d,e]=s.issues;
 const g={...grant,types:[...grant.types,"issue.plan"],workstreams:["issue:"+a.id,"issue:"+b.id]};
 const worker=(task,op,seq)=>({type:"worker.lifecycle",projectId,workstreamId:"issue:"+task,taskId:task,runId:"planned-fixture",generation:1,seq,op,observedAt:now,reportId:task+":"+op,summary:"Actual synthetic "+op,evidenceUrl:"https://example.com/proof"});
 s=(await applyReport(s,worker(a.id,"start",0),g,{now})).state;let current=structuredClone(s.projects[0].worker);
 const save=(ids,planId)=>act(s,"queue.plan_save",{projectId,queueRevision:q(s).revision,issueIds:ids,reason:"Shared dependency and tests",...planId?{planId}:{}});
 assert.throws(()=>save([a.id,b.id]),/exact approved eligible/);
 s=save([b.id,d.id]);let plan=q(s).plannedBatches[0];assert.deepEqual(plan.issueIds,[b.id,d.id]);assert.deepEqual(s.projects[0].worker,current);assert.equal(q(s).activeIssueId,a.id);
 assert.deepEqual(s.issues.filter(i=>i.queued).sort((x,y)=>x.position-y.position).map(i=>i.id),[b.id,d.id,c.id,e.id]);
 assert.throws(()=>act(s,"queue.plan_save",{projectId,queueRevision:q(s).revision-1,issueIds:[c.id,e.id],reason:"Stale"}),/revision changed/);
 assert.throws(()=>save([b.id,c.id]),/exact approved eligible/);assert.throws(()=>act(s,"queue.remove",{projectId,issueId:b.id,queueRevision:q(s).revision}),/whole planned batch/);
 assert.throws(()=>act(s,"queue.order",{projectId,queueRevision:q(s).revision,issueIds:[b.id,c.id,d.id,e.id]}),/one complete group/);
 s=save([b.id,d.id,e.id],plan.id);plan=q(s).plannedBatches[0];assert.deepEqual(plan.issueIds,[b.id,d.id,e.id]);assert.equal(presentState(s,now).projects[0].batchAvailability.plannedBatches[0].blockedReason,null);
 s=JSON.parse(JSON.stringify(s));assert.deepEqual(q(s).plannedBatches[0].issueIds,[b.id,d.id,e.id]);
 // Active root still needs ordinary current exact independent PM and delivery.
 s=act(s,"pm.publish",{projectId,issueId:a.id,revision:1,candidate:head,title:"Current Fictional PM",changes:["Fixture"],whatToTest:["Fixture"],checks:[{label:"Tests",status:"passed",required:true,evidenceUrl:repo+"/pull/4/checks"}],appUrl:"https://example.com/canary",evidenceUrl:"https://example.com/fixture",mergeAfterPM:true,releasePlan:fixtureSourcePlan});let r=s.pmReviews[0];
 s=act(s,"pm.decide",{projectId,issueId:a.id,id:r.id,revision:1,candidate:head,outcome:"approved"});s=(await applyReport(s,worker(a.id,"success",1),g,{now})).state;
 s=await qualifySource(s,g,now,a.id);s=(await lookup(s,s.issues[0],1,"planned-prior-closed",{state:"closed"})).state;
 assert.equal(q(s).activeIssueId,b.id);assert.deepEqual(q(s).activeBatch.issueIds,[b.id,d.id,e.id]);assert.equal(q(s).activeBatch.plannedBatchId,plan.id);assert.equal(q(s).plannedBatches.length,0);assert.equal(s.issues.find(i=>i.id===d.id).batchRootId,b.id);assert.equal(s.workstreams.some(w=>w.id==="issue:"+d.id),false);
});

test("future plan preserves manual order and stops safely on an invalid member; split repairs without altering approval",async()=>{
 let s=await fixture(4),[a,b,c,d]=s.issues;s=act(s,"queue.plan_save",{projectId,queueRevision:q(s).revision,issueIds:[b.id,c.id],reason:"Related"});const plan=q(s).plannedBatches[0];
 const before=structuredClone(s.issues[2].approval);
 const stale=structuredClone(s);stale.issues[2].draftRevision=2;assert.ok(presentState(stale,now).projects[0].batchAvailability.plannedBatches[0].blockedReason);
 s=act(stale,"queue.plan_split",{projectId,queueRevision:q(stale).revision,planId:plan.id});assert.deepEqual(s.issues[2].approval,before);assert.equal(q(s).activeIssueId,a.id);
 s=await fixture(3);[a,b,c]=s.issues;s=act(s,"queue.plan_save",{projectId,queueRevision:q(s).revision,issueIds:[b.id,c.id],reason:"Related"});q(s).activeIssueId=null;q(s).activeWorkstreamId=null;q(s).autoImplementation=false;s.issues[0].status="closed";s.issues[0].queued=false;
 assert.throws(()=>act(s,"queue.start",{projectId,queueRevision:q(s).revision,issueId:c.id}),/first eligible member/);
 s=act(s,"queue.start",{projectId,queueRevision:q(s).revision,issueId:b.id});assert.deepEqual(q(s).activeBatch.issueIds,[b.id,c.id]);assert.equal(q(s).autoImplementation,false);
});

test("10/11 member batch is not limited by provider PR link metadata: independently verified delivery, exact one-shot open completion scope and every actual provider closure",async()=>{
 let s=await fixture(12),ids=s.issues.slice(0,11).map(i=>i.id),[a]=s.issues;
 s=act(s,'queue.batch_select',{projectId,queueRevision:q(s).revision,issueIds:ids,reason:'Explicit fictional owner group'});
 const rootGrant={...grant,workstreams:["issue:"+a.id]},w=(op,seq)=>({type:"worker.lifecycle",projectId,workstreamId:"issue:"+a.id,taskId:a.id,runId:"eleven",generation:1,seq,op,observedAt:now,reportId:"eleven-"+op,summary:"Synthetic "+op,evidenceUrl:"https://example.com/proof"});
 s=(await applyReport(s,w("start",0),rootGrant,{now})).state;
 s=act(s,"pm.publish",pm(s,ids));const r=s.pmReviews[0];assert.equal(r.batchIssues.length,11);
 const last=()=>s.issues.find(i=>i.id===ids[10]);const closeScope=()=>report(s,{type:"issue.adapter",issueId:last().id,draftRevision:1,op:"close_scope",reportId:"eleven-close-scope",receipt:receipt(last(),11)});
 await assert.rejects(closeScope(),/delivered combined PM/);
 s=act(s,"pm.decide",{projectId,issueId:a.id,id:r.id,revision:1,candidate:head,outcome:"approved"});s=(await applyReport(s,w("success",1),rootGrant,{now})).state;s=await qualifySource(s,rootGrant,now,a.id);
 // Synthetic provider models ten automatic closures, one still open. No GitHub write.
 for(let n=1;n<=10;n++){s=(await lookup(s,s.issues[n-1],n,"eleven-close-"+n,{state:"closed",stateReason:"completed"})).state;assert.ok(q(s).activeBatch)}
 const scope=await closeScope();s=scope.state;assert.equal(scope.receipt.completionScope.stateReason,"completed");assert.equal(scope.receipt.executionPermit,false);assert.equal(last().status,"open");
 await assert.rejects(report(s,{type:"issue.adapter",issueId:last().id,draftRevision:1,op:"close_scope",reportId:"eleven-duplicate-attempt",receipt:receipt(last(),11)}),/lookup only/);
 s=(await lookup(s,last(),11,"eleven-last-verified",{state:"closed",stateReason:"completed"})).state;
 assert.equal(q(s).activeBatch,undefined);assert.equal(q(s).lastBatch.issueIds.length,11);assert.equal(q(s).activeIssueId,s.issues[11].id);
});
