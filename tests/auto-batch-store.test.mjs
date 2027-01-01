import test from 'node:test';
import assert from 'node:assert/strict';
import {demoState} from '../core/state.mjs';
import {applyReport} from '../core/report.mjs';
import {LocalDatabase} from '../server/local-store.mjs';
import {SqlStore,reportSelectors} from '../server/store.mjs';
test('real SQLite scoped Auto-Batch CAS preserves one prospective plan and no worker or provider permit',async()=>{
 const db=new LocalDatabase(':memory:'),store=new SqlStore(db),now='2026-12-31T09:00:00.000Z',pid='atlas',repo='https://github.com/example/atlas',repositoryId='123456';
 const seed=demoState(),project=seed.projects[0];project.identity={provider:'github',externalId:repositoryId};project.sourceUrl=repo;project.queueControl={revision:0,autoImplementation:false,autoOrder:false,autoBatch:true,activeIssueId:null};
 seed.issues=[1,2].map(n=>{const id='fictional-auto-'+n,title='Fictional related approved '+n,body='Fictional separate acceptance '+n,target={identity:project.identity,sourceUrl:repo};return {id,projectId:pid,requestId:'fictional-'+n,target,title,body,draftRevision:1,approval:{authority:'authenticated-instance-owner',draftRevision:1,title,body,target,approvedAt:now},status:'open',queued:true,position:n,external:{provider:'github',repositoryId,externalId:'9'+n,number:n,url:repo+'/issues/'+n,state:'open',receipt:{observedAt:now,evidenceUrl:repo+'/issues/'+n,source:'scoped-provider-adapter'}},createdAt:now,updatedAt:now}});
 db.seedLegacy(demoState());await store.migrate();const initial=await store.readWorkspace();seed.revision=initial.revision+1;assert(await store.commit(initial,seed));const grant={id:'fictional-auto-agent',label:'Fictional agent',projects:[pid],types:['issue.auto_batch'],workstreams:[]};
 const sourceCommit='a'.repeat(40),sourceTree='b'.repeat(40),report={type:'issue.auto_batch',projectId:pid,reportId:'fictional-auto-cas',observedAt:now,queueRevision:0,source:{repositoryId,commit:sourceCommit,tree:sourceTree,evidenceUrl:repo+'/commit/'+sourceCommit},members:[1,2].map(n=>({issueId:'fictional-auto-'+n,draftRevision:1,providerIssueId:'9'+n,paths:['src/fictional-'+n+'.mjs'],resources:[],dependsOn:n===2?['fictional-auto-1']:[],acceptance:'Fictional exact acceptance '+n,evidenceUrl:repo+'/issues/'+n})),excluded:[],reason:'Fictional compatible work, distinct paths',releasePath:'Fictional same verified release',integratedTests:['node --test fictional.test.mjs']};
 try{
  const scoped=await store.readMutation(reportSelectors(report,grant)),a=await applyReport(scoped,report,grant,{now}),b=await applyReport(scoped,{...report,reportId:'fictional-race'},grant,{now});
  assert.equal(a.receipt.executionPermit,false);assert.equal(b.receipt.executionPermit,false);
  assert(await store.commit(scoped,a.state));assert.equal(await store.commit(scoped,b.state),false);
  const saved=await store.readWorkspace(),q=saved.projects.find(p=>p.id===pid).queueControl;assert.equal(q.activeIssueId,null);assert.equal(q.plannedBatches.length,1);assert.deepEqual(q.plannedBatches[0].issueIds,['fictional-auto-1','fictional-auto-2']);assert.equal(q.plannedBatches[0].autoBatchEvidence.source.commit,sourceCommit);assert.equal(saved.workstreams.some(w=>w.id==='issue:fictional-auto-1'),false);
  await assert.rejects(applyReport(saved,{...report,reportId:'fictional-stale'},grant,{now}),/Queue revision changed/);
  const replay=await applyReport(saved,report,grant,{now});assert.equal(replay.receipt.duplicate,true);assert.equal(replay.receipt.createPermit,false);
 }finally{db.close()}
});
