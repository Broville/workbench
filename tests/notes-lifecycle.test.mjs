import test from 'node:test';
import assert from 'node:assert/strict';
import {applyAction,demoState} from '../core/state.mjs';
import {guardedAction,actionGuards} from '../core/action-preconditions.mjs';
import {createWorker} from '../server/worker.mjs';
import {LocalDatabase} from '../server/local-store.mjs';
import {SqlStore} from '../server/store.mjs';
const act=(s,type,payload)=>applyAction(s,{revision:s.revision,type,payload});
test('Notes preserve identity/provenance and exact revisions; deletion only scraps unbound note content',async()=>{
 let s=demoState();s=act(s,'capture.create',{sourceId:'test-note',channel:'voice',projectId:'atlas',text:'Original private note'});let note=s.captures.at(-1),id=note.id;
 const base={id,noteRevision:0},guards=await actionGuards(s),action={type:'capture.edit',payload:{...base,text:'Edited note'},revision:s.revision,guardToken:guards['capture:'+id],actionId:crypto.randomUUID()};
 const other=act(s,'event.record',{summary:'Unrelated',type:'test'});
 s=await guardedAction(other,action);let updated=s.captures.at(-1);assert.equal(updated.text,'Edited note');assert.equal(updated.noteRevision,1);for(const k of ['id','sourceId','channel','projectId','createdAt','artifactIds'])assert.deepEqual(updated[k],note[k]);
 await assert.rejects(guardedAction(s,{...action,actionId:crypto.randomUUID()}),/Target changed/);
 s=act(s,'capture.archive',{id,noteRevision:1});assert.equal(s.captures.at(-1).noteStatus,'archived');
 assert.throws(()=>act(s,'capture.edit',{id,noteRevision:2,text:'bad'}),/Restore/);
 s=act(s,'capture.restore',{id,noteRevision:2});assert.equal(s.captures.at(-1).noteStatus,'active');
 assert.throws(()=>act(s,'capture.delete',{id,noteRevision:3}),/Confirm deletion/);
 s=act(s,'capture.delete',{id,noteRevision:3,confirmDelete:true});assert.equal(s.captures.at(-1).noteStatus,'deleted');assert.equal(s.captures.at(-1).text,'');assert.equal(s.captures.at(-1).noteRevision,4);assert.equal(s.captures[0].text,'Try a shorter onboarding flow');assert.equal(s.events.at(-1).summary,'Deleted note (audit identity retained)');
 assert.throws(()=>act(s,'capture.create',{sourceId:'test-note',channel:'voice',projectId:'atlas',text:'Original private note'}),/different content/);
});
test('retained issue intake and attachment notes cannot be destroyed; owner ACL and v2 CAS apply',async()=>{
 let s=demoState();s.projects[0].identity={provider:'github',externalId:'12345'};s.projects[0].sourceUrl='https://github.com/example/atlas';
 s=act(s,'intake.request',{projectId:'atlas',channel:'capture',sourceId:'idea',text:s.captures[0].text});
 const db=new LocalDatabase(':memory:');db.seedLegacy(demoState());const store=new SqlStore(db);await store.migrate();const old=await store.readSnapshot();
 // durable fixture includes note and exact intake through normal owner action
 s=await store.readSnapshot();s.projects[0].identity={provider:'github',externalId:'12345'};s.projects[0].sourceUrl='https://github.com/example/atlas';s.revision++;
 await store.commit(old,s);
 let owner=true;const w=createWorker({verify:async()=>owner});
 const post=async(type,payload,route='/api/v2/actions')=>w.fetch(new Request('https://fixture.test'+route,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({revision:await store.currentRevision(),type,payload})}),{DB:db});
 assert.equal((await post('intake.request',{projectId:'atlas',channel:'capture',sourceId:'idea',text:s.captures[0].text})).status,200);
 assert.equal((await post('capture.delete',{id:'idea',noteRevision:0,confirmDelete:true})).status,409);
 assert.equal((await post('capture.archive',{id:'idea',noteRevision:0})).status,200);
 owner=false;assert.equal((await post('capture.restore',{id:'idea',noteRevision:1})).status,403);
 owner=true;assert.equal((await post('capture.restore',{id:'idea',noteRevision:0})).status,409);assert.equal((await post('capture.restore',{id:'idea',noteRevision:1})).status,200);
 const end=await store.readSnapshot();assert.equal(end.intakes.length,1);assert.equal(end.captures[0].text,s.captures[0].text);assert.equal(end.captures[0].noteRevision,2);
 end.captures[0].artifactIds=['retained-artifact'];assert.throws(()=>act(end,'capture.delete',{id:'idea',noteRevision:2,confirmDelete:true}),/Archive/);db.close();
});
