import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {demoState} from '../core/state.mjs';
import {LocalDatabase} from '../server/local-store.mjs';
import {SqlStore,SNAPSHOT_MAX} from '../server/store.mjs';
import {createWorker} from '../server/worker.mjs';
import {createSiteWorker} from '../deploy/sites/site-worker.mjs';
const stamp='2026-12-31T10:00:00Z';
const fixture=()=>{
 const s=demoState();
 // Fully synthetic retained history. Each row is within the existing 64 KiB
 // record bound, while the total exceeds the old 7 MiB snapshot limit.
 for(let n=0;n<180;n++)s.events.push({id:'history-'+n,projectId:'atlas',type:'reported.test',summary:'x'.repeat(50000),createdAt:stamp});
 s.reportReceipts=[{reporterId:'fixture',reportId:'receipt-1',digest:'0'.repeat(64),eventId:'history-0',createdAt:stamp}];
 return s;
};
const owner=(route,body)=>new Request('https://fixture.example'+route,{method:body?'POST':'GET',headers:{'x-fixture-owner':'true',...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
test('interactive workspace is readable above the old export limit; legacy export remains bounded; writes preserve historical records',async()=>{
 const db=new LocalDatabase(':memory:'),original=fixture();db.seedLegacy(original);const store=new SqlStore(db);await store.migrate();
 try{
  await assert.rejects(store.readSnapshot(),e=>e.status===413);const full=await store.readWorkspace();assert.equal(full.revision,original.revision+1);assert.deepEqual(full.captures.map(({noteStatus,noteArchivedAt,noteArchiveReason,noteRevision,...r})=>r),original.captures);assert.deepEqual({...full,revision:original.revision,captures:original.captures},original);
  const worker=createWorker({verify:async r=>r.headers.get('x-fixture-owner')==='true'});
  const before=await worker.fetch(owner('/api/state'),{DB:db});assert.equal(before.status,200);const view=await before.json();assert.equal(view.events.length,original.events.length);assert.ok(view.actionGuards['review:style']);assert(Buffer.byteLength(JSON.stringify(view))>SNAPSHOT_MAX);
  const denied=await worker.fetch(new Request('https://fixture.example/api/state'),{DB:db});assert.equal(denied.status,403);
  const decision={revision:view.revision,type:'review.decide',payload:{id:'style',optionId:'a'},guardToken:view.actionGuards['review:style'],actionId:'99999999-9999-4999-8999-999999999999'};
  const result=await worker.fetch(owner('/api/actions',decision),{DB:db});assert.equal(result.status,200);const updated=await result.json();assert.equal(updated.reviews.find(r=>r.id==='style').status,'decided');assert.equal(updated.events.length,original.events.length+1);
  const replay=await worker.fetch(owner('/api/actions',decision),{DB:db});assert.equal(replay.status,200);assert.equal((await replay.json()).revision,updated.revision);
  const final=await store.readWorkspace();assert.deepEqual(final.events.slice(0,original.events.length),original.events);assert.deepEqual(final.reportReceipts,original.reportReceipts);assert.deepEqual(await store.readLegacy(),original);
  assert.equal((await worker.fetch(owner('/api/v2/records?kind=events&limit=32'),{DB:db})).status,200);
 }finally{db.close()}
});
test('multi-page fallback retries a changing revision instead of returning mixed records',async()=>{
 const db=new LocalDatabase(':memory:'),original=fixture();db.seedLegacy(original);const store=new SqlStore(db);await store.migrate();const batch=db.batch.bind(db);let pages=0;
 try{
  db.batch=async statements=>{const result=await batch(statements);if(statements.length===2&&result[1]?.results?.[0]?.ordinal!==undefined&&++pages===1){db.sqlite.prepare('UPDATE workbench_meta SET revision=revision+1 WHERE id=1').run()}return result;};
  const s=await store.readWorkspace();assert.equal(s.revision,original.revision+2);assert.deepEqual(s.events,original.events);assert(pages>=3);
 }finally{db.close()}
});
test('hosted private Site path restores owner workspace and exact review references with long retained history',async()=>{
 const db=new LocalDatabase(':memory:'),original=fixture();db.seedLegacy(original);await new SqlStore(db).migrate();db.sqlite.exec(readFileSync(new URL('../deploy/sites/site-schema.sql',import.meta.url),'utf8'));const site=createSiteWorker({ownerEmail:'owner@example.com',sourceCommit:'1'.repeat(40),assets:{fetch:()=>new Response('fixture')}});
 const req=route=>new Request('https://fixture.example'+route,{headers:{'oai-authenticated-user-id':'fixture-owner','oai-authenticated-user-email':'owner@example.com'}});
 try{
  const r=await site.fetch(req('/api/state'),{DB:db});assert.equal(r.status,200);const state=await r.json();assert.equal(state.events.length,original.events.length);assert.match(state.reviews[0].displayId,/^[A-Z]{3}-\d{4}$/);assert.ok(state.actionGuards['review:style']);
  const forbidden=await site.fetch(new Request('https://fixture.example/api/state'),{DB:db});assert.equal(forbidden.status,403);
 }finally{db.close()}
});

test('large workspace keeps retired Workshop APIs unavailable and exact history intact across adapters',async()=>{
 const db=new LocalDatabase(':memory:'),original=fixture(),store=new SqlStore(db);db.seedLegacy(original);await store.migrate();let calls=0;
 const worker=createWorker({verify:async r=>r.headers.get('x-fixture-owner')==='true',workshopFetch:async()=>{calls++;throw Error('Retired provider must never be contacted')}}),env={DB:db,WORKSHOP_OLLAMA_API_KEY:'fictional-test-only-key',WORKSHOP_OLLAMA_MODEL:'fixture-model:cloud'};
 try{const response=await worker.fetch(owner('/api/state'),env);assert.equal(response.status,200);const view=await response.json();assert.equal(view.events.length,original.events.length);assert.deepEqual(view.workshopSessions,[]);assert.equal(view.workshopProvider,undefined);assert(Buffer.byteLength(JSON.stringify(view))>SNAPSHOT_MAX);assert.doesNotMatch(JSON.stringify(view),/fictional-test-only-key/);
 const retired=await worker.fetch(owner('/api/actions',{revision:view.revision,type:'workshop.create',payload:{projectId:'atlas',sessionId:'denied-live',title:'Unavailable provider'}}),env);assert.equal(retired.status,409);assert.equal((await worker.fetch(owner('/api/workshop/provider'),env)).status,410);assert.equal(calls,0);assert.deepEqual((await store.readWorkspace()).events,original.events);assert.deepEqual((await store.readWorkspace()).reportReceipts,original.reportReceipts);await assert.rejects(store.readSnapshot(),e=>e.status===413);
 }finally{db.close()}
});

test('local loopback adapter keeps large Workspace reads and Workshop response mode guards together',async()=>{
 const {mkdtemp,writeFile}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{spawn}=await import('node:child_process'),{createServer}=await import('node:net'),path=await import('node:path');
 const dir=await mkdtemp(path.join(tmpdir(),'workbench-large-workshop-')),file=path.join(dir,'fictional.json'),s=fixture();s.projects[0].identity={provider:'local',externalId:'fixture-atlas'};s.projects[0].sourceUrl='';await writeFile(file,JSON.stringify(s),{mode:0o600});const socket=createServer();await new Promise(r=>socket.listen(0,'127.0.0.1',r));const port=socket.address().port;await new Promise(r=>socket.close(r));
 const child=spawn(process.execPath,['server/local.mjs','--data',file,'--port',String(port)],{env:{...process.env,WORKSHOP_OLLAMA_API_KEY:'',WORKSHOP_OLLAMA_MODEL:''},stdio:['ignore','pipe','pipe']});
 try{await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Local fixture startup timeout')),10000);child.stdout.once('data',()=>{clearTimeout(timer);resolve()});child.once('exit',code=>{clearTimeout(timer);reject(Error('Local fixture exited '+code))})});
  const base='http://127.0.0.1:'+port,get=async()=>{const r=await fetch(base+'/api/state');assert.equal(r.status,200);return r.json()},act=async(type,payload)=>fetch(base+'/api/actions',{method:'POST',headers:{'content-type':'application/json',origin:base},body:JSON.stringify({revision:(await get()).revision,type,payload})});
  const initial=await get();assert.equal(initial.workshopProvider,undefined);assert.deepEqual(initial.workshopSessions,[]);assert.equal(initial.events.length,s.events.length);assert(Buffer.byteLength(JSON.stringify(initial))>SNAPSHOT_MAX);
  assert.equal((await act('workshop.create',{projectId:'atlas',sessionId:'denied-live',title:'Unavailable provider',mode:'live'})).status,409);
  assert.equal((await act('workshop.create',{projectId:'atlas',sessionId:'capacity-inbox',title:'Fictional local Inbox'})).status,409);assert.deepEqual((await get()).events,s.events);const status=await fetch(base+'/api/workshop/provider');assert.equal(status.status,410);
 }finally{if(child.exitCode===null&&child.signalCode===null){const exited=new Promise(r=>child.once('exit',r));child.kill();await exited}}
});
