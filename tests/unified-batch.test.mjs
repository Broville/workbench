import {fixtureAction} from './fixtures/duplicate-qualified.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {applyAction,demoState} from '../core/state.mjs';
import {applyReport} from '../core/report.mjs';
import {presentState} from '../core/status.mjs';
const now='2026-12-31T00:00:00.000Z',projectId='atlas',repo='https://github.com/example/atlas',q=s=>s.projects[0].queueControl;
const act=(s,type,payload)=>fixtureAction(s,{revision:s.revision,type,payload},{now});
const grant={id:'fixture-agent',label:'Fictional Agent',projects:[projectId],types:['issue.adapter','worker.lifecycle'],workstreams:[]};
async function fixture(count=4,auto=true){
 let s=demoState();s.projects[0].identity={provider:'github',externalId:'123456'};s.projects[0].sourceUrl=repo;s=act(s,'queue.settings',{projectId,queueRevision:0,autoImplementation:auto,autoOrder:true});
 for(let n=1;n<=count;n++){s=act(s,'intake.request',{projectId,channel:'chat',sourceId:'fixture-unified-'+n,text:'Fictional batch '+n});let i=s.issues.at(-1);s=act(s,'issue.approve',{projectId,issueId:i.id,draftRevision:1,title:i.title,body:i.body});i=s.issues.at(-1);const marker='<!-- workbench-request:'+i.id+' -->',url=repo+'/issues/'+n;const r=await applyReport(s,{type:'issue.adapter',projectId,issueId:i.id,draftRevision:1,op:'lookup',reportId:'fixture-receipt-'+n,observedAt:now,receipt:{provider:'github',repositoryId:'123456',externalId:String(5000+n),number:n,url,state:'open',title:i.title,body:i.body+'\n\n'+marker,marker,matches:1,observedAt:now,evidenceUrl:url}},grant,{now});s=r.state;}
 return s;
}
const availability=s=>presentState(s,now).projects[0].batchAvailability;
const group=(s,issueIds,revision=q(s).revision)=>act(s,'queue.batch_group',{projectId,queueRevision:revision,issueIds,reason:'Exact fictional related work'});
test('one unified control sees exact candidates and persists future group without hidden selected root',async()=>{
 let s=await fixture(),[a,b,c,d]=s.issues;
 assert.equal(availability(s).groupAvailable,true);
 assert.deepEqual(availability(s).groupEligibleIssueIds,[a.id,b.id,c.id,d.id]);
 const selected=q(s).activeIssueId;s=group(s,[b.id,d.id]);assert.equal(q(s).activeIssueId,selected);assert.equal(q(s).activeBatch,undefined);assert.deepEqual(q(s).plannedBatches[0].issueIds,[b.id,d.id]);assert.deepEqual(s.issues.filter(x=>x.queued).sort((a,b)=>a.position-b.position).map(x=>x.id),[b.id,d.id,c.id]);assert.equal(availability(s).groupAvailable,true);assert.deepEqual(availability(s).groupEligibleIssueIds,[a.id,c.id]);
 const plan=q(s).plannedBatches[0];s=act(s,'queue.plan_save',{projectId,queueRevision:q(s).revision,planId:plan.id,issueIds:[b.id,d.id,c.id],reason:'Edit actual group'});assert.equal(q(s).plannedBatches[0].id,plan.id);assert.deepEqual(q(s).plannedBatches[0].issueIds,[b.id,d.id,c.id]);assert.equal(availability(s).groupAvailable,false);s=act(s,'queue.plan_split',{projectId,queueRevision:q(s).revision,planId:plan.id});assert.equal(q(s).activeIssueId,a.id);assert.equal(q(s).plannedBatches.length,0);
 s=group(s,[a.id,b.id]);assert.deepEqual(q(s).activeBatch.issueIds,[a.id,b.id]);assert.equal(q(s).activeIssueId,a.id);assert.equal(s.issues.find(x=>x.id===b.id).queued,false);assert.equal(s.workstreams.filter(x=>x.id==='issue:'+b.id).length,0);
});
test('idle Manual or Auto grouping follows existing queue ordering and exact dispatch',async()=>{
 let s=await fixture(4,false),[a,b,c,d]=s.issues;s=group(s,[b.id,d.id]);assert.equal(q(s).activeIssueId,null);assert.deepEqual(q(s).plannedBatches[0].issueIds,[b.id,d.id]);assert.throws(()=>act(s,'queue.start',{projectId,queueRevision:q(s).revision,issueId:b.id}),/first eligible/);
 s=act(s,'queue.settings',{projectId,queueRevision:q(s).revision,autoImplementation:true,autoOrder:true});assert.equal(q(s).activeIssueId,a.id);assert.equal(q(s).activeBatch,undefined);
 let t=await fixture(3,false),[x,y]=t.issues;t=group(t,[x.id,y.id]);assert.equal(q(t).activeIssueId,null);t=act(t,'queue.start',{projectId,queueRevision:q(t).revision,issueId:x.id});assert.deepEqual(q(t).activeBatch.issueIds,[x.id,y.id]);assert.equal(q(t).activeIssueId,x.id);
});
test('started worker remains unchanged, exact eligibility and CAS fail closed',async()=>{
 let s=await fixture(),[a,b,c,d]=s.issues;const g={...grant,workstreams:['issue:'+a.id]};s=(await applyReport(s,{type:'worker.lifecycle',projectId,workstreamId:'issue:'+a.id,taskId:a.id,runId:'fixture-run',generation:1,seq:0,op:'start',observedAt:now,reportId:'fixture-start',summary:'Actual fictional start',evidenceUrl:'https://example.test/fixture'},g,{now})).state;const worker=structuredClone(s.projects[0].worker);assert.deepEqual(availability(s).groupEligibleIssueIds,[b.id,c.id,d.id]);assert.throws(()=>group(s,[a.id,b.id]));assert.throws(()=>group(s,[b.id,c.id],q(s).revision-1),/revision changed/);assert.throws(()=>group(s,[c.id,b.id]),/order/);assert.throws(()=>group(s,[b.id,b.id]));assert.throws(()=>group(s,[b.id,'unknown']));
 s=group(s,[b.id,d.id]);assert.deepEqual(s.projects[0].worker,worker);assert.equal(q(s).activeIssueId,a.id);assert.deepEqual(q(s).plannedBatches[0].issueIds,[b.id,d.id]);assert.equal(availability(s).groupAvailable,false);
 const changed=structuredClone(s);changed.issues.find(x=>x.id===c.id).approval.title='wrong';assert.equal(availability(changed).groupAvailable,false);assert.throws(()=>group(changed,[b.id,c.id]));
});
