import test from 'node:test';
import assert from 'node:assert/strict';
import {applyAction,demoState} from '../core/state.mjs';
import {guardedAction,actionGuards} from '../core/action-preconditions.mjs';
import {createWorker} from '../server/worker.mjs';
import {LocalDatabase} from '../server/local-store.mjs';
import {SqlStore} from '../server/store.mjs';
const act=(s,type,payload)=>applyAction(s,{revision:s.revision,type,payload});
test('retired owner Notes fail closed despite retained exact guards; historical identity and provenance are unchanged',async t=>{
 let s=demoState();
 // This raw legacy action is only a fixture constructor, not an allowed owner route.
 s=act(s,'capture.create',{sourceId:'legacy-note',channel:'voice',projectId:'atlas',text:'Original private note'});
 const note=structuredClone(s.captures.at(-1)),id=note.id;
 const guards=await actionGuards(s);
 assert.match(guards['capture:'+id],/^[a-f0-9]{64}$/,'historical guard identity can still be reconciled but cannot authorize a mutation');
 const other=act(s,'event.record',{summary:'Unrelated',type:'test'}),before=structuredClone(other);
 for(const [type,payload] of [['capture.create',{sourceId:'new-owner',projectId:'atlas',text:'New note'}],['capture.edit',{id,noteRevision:0,text:'Edited note'}],['capture.archive',{id,noteRevision:0}],['capture.restore',{id,noteRevision:0}],['capture.delete',{id,noteRevision:0,confirmDelete:true}]]){
  await assert.rejects(guardedAction(other,{type,payload,revision:other.revision,guardToken:guards['capture:'+id],actionId:crypto.randomUUID()}),/retired/);
  assert.deepEqual(other,before);
 }
 const db=new LocalDatabase(':memory:');t.after(()=>db.close());const seed=demoState();seed.captures.push(note);db.seedLegacy(seed);const store=new SqlStore(db);await store.migrate();
 const archived=(await store.readSnapshot()).captures.find(x=>x.id===id);
 assert.equal(archived.noteStatus,'archived');assert.equal(archived.noteArchiveReason,'legacy-unbound');assert.equal(archived.noteRevision,1);
 for(const k of ['id','sourceId','channel','projectId','createdAt','artifactIds','text'])assert.deepEqual(archived[k],note[k]);
 const once=await store.currentRevision();await store.migrate();assert.equal(await store.currentRevision(),once);
});
test('legacy linked intake, notes and attachments are retained; owner ACL and v2 rejection protect exact historical source',async t=>{
 let s=demoState();s.projects[0].identity={provider:'github',externalId:'12345'};s.projects[0].sourceUrl='https://github.com/example/atlas';
 s.captures[0].artifactIds=['retained-artifact'];const legacyNote=structuredClone(s.captures[0]);
 const db=new LocalDatabase(':memory:');t.after(()=>db.close());db.seedLegacy(s);const store=new SqlStore(db);await store.migrate();
 // Construct a retained pre-retirement linked intake through the legacy reducer.
 const old=await store.readSnapshot(),linked=act(old,'intake.request',{projectId:'atlas',channel:'capture',sourceId:'idea',text:legacyNote.text}),legacyIntake=structuredClone(linked.intakes[0]);await store.commit(old,linked);
 let owner=true;const w=createWorker({verify:async()=>owner});
 const post=async(type,payload,route='/api/v2/actions')=>w.fetch(new Request('https://fixture.test'+route,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({revision:await store.currentRevision(),type,payload})}),{DB:db});
 const rev=await store.currentRevision();
 assert.equal((await post('capture.delete',{id:'idea',noteRevision:1,confirmDelete:true})).status,409);
 assert.equal((await post('capture.archive',{id:'idea',noteRevision:1})).status,409);
 owner=false;assert.equal((await post('capture.restore',{id:'idea',noteRevision:1})).status,403);
 owner=true;assert.equal((await post('capture.restore',{id:'idea',noteRevision:0})).status,409);assert.equal((await post('capture.restore',{id:'idea',noteRevision:1})).status,409);
 assert.equal((await post('intake.request',{projectId:'atlas',channel:'capture',sourceId:'new-note',text:'New owner capture'})).status,409);
 assert.equal(await store.currentRevision(),rev);
 assert.equal((await post('intake.request',{projectId:'atlas',channel:'workbench',sourceId:'new-request',text:'New Request Issue'})).status,200);
 const end=await store.readSnapshot(),retained=end.captures.find(x=>x.id==='idea');assert.deepEqual(end.intakes.find(x=>x.id===legacyIntake.id),legacyIntake);
 assert.equal(retained.text,legacyNote.text);assert.deepEqual(retained.artifactIds,legacyNote.artifactIds);assert.equal(retained.noteStatus,'archived');assert.equal(retained.noteRevision,1);
 assert.equal(end.intakes.length,2);assert.ok(end.intakes.some(x=>x.source.sourceId==='new-request'));
});
