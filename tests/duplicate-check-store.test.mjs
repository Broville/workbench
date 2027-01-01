import test from 'node:test';
import assert from 'node:assert/strict';
import {applyAction,demoState} from '../core/state.mjs';
import {applyReport} from '../core/report.mjs';
import {LocalDatabase} from '../server/local-store.mjs';
import {SqlStore,reportSelectors} from '../server/store.mjs';
import {duplicateFixtureReport} from './fixtures/duplicate-qualified.mjs';
test('real scoped SQLite duplicate preflight and one atomic provider reservation, uncertain attempt is lookup only',async()=>{
 const db=new LocalDatabase(':memory:'),store=new SqlStore(db),now='2026-12-31T09:00:00.000Z',pid='atlas';
 const seed=demoState();seed.projects[0].identity={provider:'github',externalId:'123456'};seed.projects[0].sourceUrl='https://github.com/example/atlas';
 db.seedLegacy(seed);await store.migrate();const grant={id:'fictional-provider',label:'Fictional provider',projects:[pid],types:['issue.duplicate_check','issue.adapter'],workstreams:[]};
 try{
  let before=await store.readWorkspace(),next=applyAction(before,{revision:before.revision,type:'intake.request',payload:{projectId:pid,channel:'chat',sourceId:'fixture-sql-duplicate',text:'Fictional exact requested scope'}},{now});assert(await store.commit(before,next));
  const i=(await store.readWorkspace()).issues.find(x=>x.requestId==='chat:fixture-sql-duplicate');assert.equal(i.status,'duplicate_pending');
  const send=async p=>{const scoped=await store.readMutation(reportSelectors(p,grant)),r=await applyReport(scoped,p,grant,{now});assert(await store.commit(scoped,r.state));return r};
  await send(duplicateFixtureReport(i,'draft',now,'fictional-draft-check'));before=await store.readWorkspace();
  const draft=before.issues.find(x=>x.id===i.id);next=applyAction(before,{revision:before.revision,type:'issue.approve',payload:{projectId:pid,issueId:draft.id,draftRevision:draft.draftRevision,title:draft.title,body:draft.body}},{now});assert(await store.commit(before,next));
  const approved=(await store.readWorkspace()).issues.find(x=>x.id===i.id);await send(duplicateFixtureReport(approved,'create',now,'fictional-create-check'));
  const reserve={type:'issue.adapter',projectId:pid,issueId:i.id,reportId:'fictional-reserve',observedAt:now,op:'reserve',draftRevision:1};
  const scoped=await store.readMutation(reportSelectors(reserve,grant)),a=await applyReport(scoped,reserve,grant,{now}),b=await applyReport(scoped,{...reserve,reportId:'fictional-concurrent-reserve'},grant,{now});
  assert.equal(a.receipt.createPermit,true);assert.equal(b.receipt.createPermit,true);
  assert(await store.commit(scoped,a.state));assert.equal(await store.commit(scoped,b.state),false);
  const saved=await store.readWorkspace(),item=saved.issues.find(x=>x.id===i.id);assert.equal(item.status,'verification_pending');assert.equal(item.attempt.id,a.receipt.attemptId);assert.equal(item.external,undefined);
  await assert.rejects(applyReport(saved,{...reserve,reportId:'fictional-second-post'},grant,{now}),/lookup only|already reserved/);
  await assert.rejects(applyReport(saved,duplicateFixtureReport(item,'create',now,'fictional-recheck-pending'),grant,{now}),/duplicate-check scope/);
  const replay=await applyReport(saved,reserve,grant,{now});assert.equal(replay.receipt.duplicate,true);assert.equal(replay.receipt.createPermit,false);assert.equal(replay.state.revision,saved.revision);
 }finally{db.close()}
});
