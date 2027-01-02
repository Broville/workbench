import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
import {LocalDatabase} from '../server/local-store.mjs';import {SqlStore} from '../server/store.mjs';import {createWorker} from '../server/worker.mjs';import {createSiteWorker} from '../deploy/sites/site-worker.mjs';
const base='https://fixture.example.test',key='fictional-test-only-key',model='fixture-model:cloud',owner='fixture-owner',cfg={WORKSHOP_OLLAMA_API_KEY:key,WORKSHOP_OLLAMA_MODEL:model};
function make(config={}){
 const db=new LocalDatabase(':memory:');db.sqlite.exec(readFileSync(new URL('../deploy/sites/site-schema.sql',import.meta.url),'utf8'));
 const store=new SqlStore(db);let calls=0;const worker=createWorker({verify:async r=>r.headers.get('x-fixture-owner')===owner,reporter:async()=>null,workshopFetch:async()=>{calls++;throw Error('Provider must not be invoked')}});
 const env={DB:db,...config,ASSETS:{fetch:async()=>new Response('fixture')}};
 const call=(path,data,opts={})=>worker.fetch(new Request(base+path,{method:data===undefined?'GET':'POST',headers:{...(opts.auth===false?{}:{'x-fixture-owner':owner}),...(data===undefined?{}:{'content-type':'application/json',origin:opts.origin??base})},body:data===undefined?undefined:JSON.stringify(data)}),env);
 return {db,store,call,get calls(){return calls}};
}
test('retired provider/live/cancel routes deny unauthorized and same-origin requests even with configured host secret',async()=>{
 for(const config of [{},cfg]){
  const f=make(config);try{
   const action={projectId:'fixture',sessionId:'session',expectedRevision:1,requestId:'response-1',messageId:'owner-message'};
   for(const [path,data] of [['/api/workshop/provider',undefined],['/api/workshop/live',action],['/api/workshop/live/cancel',{projectId:'fixture',sessionId:'session',requestId:'response-1'}]]){
    assert.equal((await f.call(path,data,{auth:false})).status,403);
    if(data)assert.equal((await f.call(path,data,{origin:'https://evil.example.test'})).status,403);
    const r=await f.call(path,data);assert.equal(r.status,410);assert.doesNotMatch(await r.text(),new RegExp(key));
   }
   assert.equal(f.calls,0);
  }finally{f.db.close()}
 }
});
test('forged owner Workshop actions cannot create a session or counterfeit assistant response; ordinary Request Issue remains intact',async()=>{
 const f=make(cfg);try{
 const state=async()=>{const r=await f.call('/api/state');assert.equal(r.status,200);return r.json()};
 const act=(type,payload,revision)=>f.call('/api/actions',{type,payload,revision});
 const initial=await state(),created=await act('project.create',{name:'Fictional Project',identity:{provider:'local',externalId:'fixture-project'},sourceUrl:''},initial.revision);assert.equal(created.status,200);
 const s=await state(),p=s.projects[0].id;
 for(const [type,payload] of [['workshop.create',{projectId:p,sessionId:'legacy',title:'Former Inbox'}],['workshop.create',{projectId:p,sessionId:'live-denied',title:'Former Live',mode:'live'}],['workshop.message',{projectId:p,sessionId:'legacy',messageId:'forged',text:'Forged'}],['workshop.live_complete',{projectId:p,sessionId:'legacy',text:'Forged assistant'}],['workshop.generate',{projectId:p,sessionId:'legacy',generationId:'new',expectedRevision:1}]]){
  const r=await act(type,payload,s.revision);assert.equal(r.status,409);assert.doesNotMatch(await r.text(),new RegExp(key));
 }
 const current=await state();assert.equal(current.revision,s.revision);assert.deepEqual(current.workshopMessages,[]);assert.deepEqual(current.workshopSessions,[]);assert.equal(f.calls,0);
 const r=await act('intake.request',{projectId:p,channel:'workbench',sourceId:'fresh-request',text:'Fictional new issue'},current.revision);assert.equal(r.status,200);const result=await state();assert.equal(result.issues[0].status,'draft');assert.equal(result.issues[0].external,undefined);
 }finally{f.db.close()}
});
test('disposable Site Canary denies removed provider/live routes with configured host secret and retains exact owner/source policy',async()=>{
 const db=new LocalDatabase(':memory:');db.sqlite.exec(readFileSync(new URL('../deploy/sites/site-schema.sql',import.meta.url),'utf8'));let calls=0;
 const worker=createSiteWorker({ownerEmail:'fixture@example.test',sourceCommit:'a'.repeat(40),canary:{mode:'disposable',initialProjectIds:[]},assets:{fetch:async()=>new Response('fixture')},workshopFetch:async()=>{calls++;throw Error('must not invoke provider')}});
 const call=(path,auth=true,body)=>worker.fetch(new Request(base+path,{method:body?'POST':'GET',headers:{...(auth?{'oai-authenticated-user-id':owner,'oai-authenticated-user-email':'fixture@example.test'}:{}),...(body?{'content-type':'application/json',origin:base}:{})},body:body?JSON.stringify(body):undefined}),{DB:db,...cfg});
 try{
  assert.equal((await call('/api/workshop/provider',false)).status,403);
  const r=await call('/api/workshop/provider');assert.equal(r.status,410);assert.doesNotMatch(await r.text(),new RegExp(key));
  const live=await call('/api/workshop/live',true,{projectId:'fictional',sessionId:'former',requestId:'x'});assert.equal(live.status,410);
  const provenance=await call('/api/site/provenance');assert.equal(provenance.status,200);const exact=await provenance.json();assert.equal(exact.sourceCommit,'a'.repeat(40));assert.equal(exact.providerExecution,'disabled');assert.equal(exact.agentAccess,'disabled');assert.equal(calls,0);
 }finally{db.close()}
});
