import {fixtureAction} from './fixtures/duplicate-qualified.mjs';
import test from 'node:test';import assert from 'node:assert/strict';import {applyAction,demoState} from '../core/state.mjs';import {guardedAction,actionGuards} from '../core/action-preconditions.mjs';import {createWorker} from '../server/worker.mjs';import {LocalDatabase} from '../server/local-store.mjs';import {SqlStore} from '../server/store.mjs';
const act=(s,type,payload)=>fixtureAction(s,{revision:s.revision,type,payload});
const make=(revision,type,payload,guardToken,actionId=crypto.randomUUID())=>({revision,type,payload,guardToken,actionId});
test('exact target versions reconcile unrelated heartbeat and other project updates; changed targets cannot approve',async()=>{
 let s=demoState();s.projects[0].identity={provider:'github',externalId:'12345'};s.projects[0].sourceUrl='https://github.com/example/atlas';s=act(s,'intake.request',{projectId:'atlas',channel:'chat',sourceId:'test-scope',text:'Exact test scope'});const i=s.issues[0],guards=await actionGuards(s),approval=make(s.revision,'issue.approve',{projectId:'atlas',issueId:i.id,draftRevision:1,title:i.title,body:i.body},guards['issue:'+i.id]);
 const unrelated=act(s,'project.update',{id:'forge',name:'Other project renamed',description:'',objective:'',sourceUrl:''});unrelated.projects[0].worker={taskId:'other',phase:'running',lastSeq:100};unrelated.revision++;
 const approved=await guardedAction(unrelated,approval);assert.equal(approved.issues[0].status,'approved');assert.equal(approved.events.at(-1).id,'client:'+approval.actionId);assert.equal(await guardedAction(approved,approval),approved);
 await assert.rejects(guardedAction(approved,{...approval,payload:{...approval.payload,title:'changed'}}),/reused/);
 const changed=act(s,'issue.revise',{projectId:'atlas',issueId:i.id,draftRevision:1,title:'Revised scope',body:'New exact scope'});await assert.rejects(guardedAction(changed,approval),/Target changed/);
 const newTarget=structuredClone(s);newTarget.projects[0].sourceUrl='https://github.com/example/new';newTarget.revision++;await assert.rejects(guardedAction(newTarget,approval),/Target changed/);
});
test('real hosted CAS guard, idempotence, unrelated concurrent update, access revocation and stale duplicate clicks',async()=>{
 let s=demoState();const db=new LocalDatabase(':memory:');db.seedLegacy(s);const store=new SqlStore(db);await store.migrate();
 let allowed=true;const w=createWorker({verify:async r=>allowed&&r.headers.get('x-role')==='owner'});const call=(path,body)=>w.fetch(new Request('https://fixture.test'+path,{method:body?'POST':'GET',headers:{'x-role':'owner',...body?{'content-type':'application/json'}:{}},body:body?JSON.stringify(body):undefined}),{DB:db});
 const v=await (await call('/api/state')).json(),r=v.reviews[0],action=make(v.revision,'review.decide',{id:r.id,optionId:r.options[0].id,grade:'A',notes:'Exact fictional preference'},v.actionGuards['review:'+r.id]);
 const capture={revision:v.revision,type:'event.record',payload:{projectId:null,type:'fixture',summary:'Unrelated event'}};
 const first=await call('/api/actions',capture);assert.equal(first.status,200);
 const clicks=await Promise.all([call('/api/v2/actions',action),call('/api/v2/actions',action)]);assert.deepEqual(clicks.map(x=>x.status),[200,200]);let after=await store.readSnapshot();assert.equal(after.events.filter(e=>e.id==='client:'+action.actionId).length,1);assert.equal(after.reviews[0].decision.grade,'A');
 const stale={...action,actionId:crypto.randomUUID()};assert.equal((await call('/api/actions',stale)).status,409);
 allowed=false;assert.equal((await call('/api/actions',make(after.revision,'capture.create',{text:'Do not save'},v.actionGuards.unassigned))).status,403);assert.equal((await store.readSnapshot()).revision,after.revision);db.close();
});
