import test from 'node:test';
import assert from 'node:assert/strict';
import {LocalDatabase} from '../server/local-store.mjs';
import {SqlStore} from '../server/store.mjs';
import {demoState} from '../core/state.mjs';
import {createWorker} from '../server/worker.mjs';
import {tokenDigest} from '../server/rest-identity.mjs';
const url='https://fixture.test';
// Independent synthetic materialized issue and its exact selected agent lease.
const noteScope={kind:'issue',issueId:'note-fixture-issue',externalId:'1001'};
const noteQuery='?issueId='+noteScope.issueId+'&externalId='+noteScope.externalId;
async function selectNoteWorker(store,projectId,principalId){
 const before=await store.readSnapshot(),s=structuredClone(before),p=s.projects.find(x=>x.id===projectId),now=new Date().toISOString(),sourceUrl='https://github.com/example/notes';
 p.identity={provider:'github',externalId:'12345'};p.sourceUrl=sourceUrl;
 p.queueControl={revision:1,activeIssueId:noteScope.issueId,activeWorkstreamId:'issue:'+noteScope.issueId,autoImplementation:false,autoOrder:false};
 p.worker={taskId:noteScope.issueId,workstreamId:'issue:'+noteScope.issueId,runId:'note-fixture-run',generation:1,phase:'running',reporterId:principalId,lastHeartbeatAt:now,leaseExpiresAt:new Date(Date.now()+120000).toISOString()};
 const target={identity:p.identity,sourceUrl};s.issues??=[];s.issues.push({id:noteScope.issueId,projectId:p.id,title:'Fixture scope',body:'Fixture approved scope',status:'open',draftRevision:1,approval:{draftRevision:1,title:'Fixture scope',body:'Fixture approved scope',target},target,external:{provider:'github',repositoryId:'12345',externalId:noteScope.externalId,number:1,url:sourceUrl+'/issues/1',state:'open',receipt:{observedAt:now}},queued:false});s.revision++;await store.commit(before,s);
}

test('REST scoped staged note attachments and exact download, other machine and revoked credential denied',async t=>{
 const db=new LocalDatabase(':memory:');t.after(()=>db.close());const seed=demoState();db.seedLegacy(seed);const store=new SqlStore(db);await store.migrate();const p=seed.projects[0].id,q=seed.projects[1].id;
 const w=createWorker({verify:req=>req.headers.get('fixture-owner')==='1'}),env={DB:db,REST_API_ENABLED:'1'};
 const request=(path,method='GET',token=null,body=null,headers={})=>w.fetch(new Request(url+path,{method,headers:{...headers,...token?{Authorization:'Bearer '+token}: {},...body?{'Content-Type':'application/json'}:{},...token?{}:{'fixture-owner':'1',Origin:url}},...body?{body:JSON.stringify(body)}:{}}),env);
 const issue=async()=>{const r=await request('/api/v1/access/credentials','POST',null,{kind:'service',name:'Fictional',preset:'full_agent',expiresAt:new Date(Date.now()+86400000).toISOString()});assert.equal(r.status,201);return r.json()};
 const a=await issue(),b=await issue(),base='/api/v1/projects/'+p+'/attachments',buf=Buffer.from('fictional attachment\n'),file={name:'memo.txt',mime:'text/plain',size:buf.length,sha256:await tokenDigest(buf.toString())};
 await selectNoteWorker(store,p,a.credential.principalId);
 let r=await request(base+'/prepare','POST',a.token,{noteKey:'note-with-file',noteScope,files:[file]});assert.equal(r.status,200);const set=await r.json(),fileId=set.files[0].id;
 r=await request(base+'/chunk','POST',b.token,{setId:set.id,fileId,index:0,base64:buf.toString('base64')});assert.equal(r.status,403);
 r=await request(base+'/chunk','POST',a.token,{setId:set.id,fileId,index:0,base64:buf.toString('base64')});assert.equal(r.status,200);
 r=await request(base+'/finish','POST',a.token,{setId:set.id,fileId});assert.equal(r.status,200);
 r=await request(base+'/seal','POST',a.token,{setId:set.id,digest:set.digest});assert.equal(r.status,200);assert.equal((await r.json()).state,'sealed');
 const rev=await store.currentRevision();r=await request('/api/v1/projects/'+p+'/notes','POST',a.token,{text:'Fictional note',artifactIds:[fileId],scope:noteScope},{'Idempotency-Key':'note-with-file','If-Match':'"'+rev+'"'});assert.equal(r.status,201);
 r=await request(base+'/files/'+fileId,'GET',a.token);assert.equal(r.status,200);assert.deepEqual(Buffer.from(await r.arrayBuffer()),buf);
 r=await request('/api/v1/projects/'+q+'/attachments/files/'+fileId,'GET',a.token);assert.equal(r.status,403);
 r=await request('/api/v1/access/credentials/'+a.credential.id+'/revoke','POST',null,{version:a.credential.version});assert.equal(r.status,200);r=await request(base+'/files/'+fileId,'GET',a.token);assert.equal(r.status,401);
});
test('same-transaction credential revocation fences state commit; expired credentials rejected',async t=>{
 const db=new LocalDatabase(':memory:');t.after(()=>db.close());const seed=demoState();db.seedLegacy(seed);const store=new SqlStore(db);await store.migrate();const p=seed.projects[0].id;
 const w=createWorker({verify:req=>req.headers.get('fixture-owner')==='1'}),env={DB:db,REST_API_ENABLED:'1'};
 const request=(path,method='GET',token=null,body=null,headers={})=>w.fetch(new Request(url+path,{method,headers:{...headers,...token?{Authorization:'Bearer '+token}: {},...body?{'Content-Type':'application/json'}:{},...token?{}:{'fixture-owner':'1',Origin:url}},...body?{body:JSON.stringify(body)}:{}}),env);
 const issue=async()=>{const r=await request('/api/v1/access/credentials','POST',null,{kind:'service',name:'Fictional',preset:'full_agent',expiresAt:new Date(Date.now()+86400000).toISOString()});assert.equal(r.status,201);return r.json()};
 const a=await issue(),b=await issue();await selectNoteWorker(store,p,a.credential.principalId);await db.prepare('UPDATE workbench_rest_credentials SET expires_at=? WHERE id=?').bind(new Date(Date.now()-1000).toISOString(),b.credential.id).run();assert.equal((await request('/api/v1/projects/'+p+'/notes'+noteQuery,'GET',b.token)).status,401);
 const original=db.batch.bind(db),prepare=db.prepare.bind(db);let forced=false;
 db.prepare=sql=>({bind:(...args)=>Object.assign(prepare(sql).bind(...args),{fixtureSQL:sql})});
 db.batch=async statements=>{if(!forced&&statements.some(x=>x.fixtureSQL?.startsWith('UPDATE workbench_meta SET revision='))){forced=true;await db.prepare('UPDATE workbench_rest_credentials SET revoked_at=?,version=version+1 WHERE id=?').bind(new Date().toISOString(),a.credential.id).run()}return original(statements)};
 const revision=await store.currentRevision();const response=await request('/api/v1/projects/'+p+'/notes','POST',a.token,{text:'Must never be written',scope:noteScope},{'Idempotency-Key':'race','If-Match':'"'+revision+'"'});assert.ok([401,409].includes(response.status));assert.ok(forced);db.batch=original;assert.equal(await store.currentRevision(),revision);assert.ok(!(await store.readWorkspace()).captures.some(x=>x.text==='Must never be written'));
});
test('mid-transaction expiry aborts every scoped write instead of retaining partial rows',async t=>{
 const db=new LocalDatabase(':memory:');t.after(()=>db.close());const seed=demoState();db.seedLegacy(seed);const store=new SqlStore(db);await store.migrate();const p=seed.projects[0].id;
 const w=createWorker({verify:req=>req.headers.get('fixture-owner')==='1'}),env={DB:db,REST_API_ENABLED:'1'};
 const request=(path,method,token,body,headers={})=>w.fetch(new Request(url+path,{method,headers:{...headers,...token?{Authorization:'Bearer '+token}:{'fixture-owner':'1',Origin:url},'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})}),env);
 const mint=await request('/api/v1/access/credentials','POST',null,{kind:'service',name:'Expiry fixture',preset:'full_agent',expiresAt:new Date(Date.now()+86400000).toISOString()});assert.equal(mint.status,201);const key=await mint.json();await selectNoteWorker(store,p,key.credential.principalId);
 const original=db.batch.bind(db),prepare=db.prepare.bind(db);let injected=false;
 db.prepare=sql=>({bind:(...args)=>Object.assign(prepare(sql).bind(...args),{fixtureSQL:sql})});
 db.batch=async statements=>{
  if(injected||!statements.some(s=>s.fixtureSQL?.startsWith('UPDATE workbench_meta SET revision=CASE WHEN')))return original(statements);
  db.sqlite.exec('BEGIN IMMEDIATE');try{const results=[];for(const st of statements){results.push(st.execute());if(!injected&&st.fixtureSQL?.startsWith('INSERT INTO workbench_records')){injected=true;db.sqlite.prepare('UPDATE workbench_rest_credentials SET expires_at=? WHERE id=?').run(new Date(Date.now()-1000).toISOString(),key.credential.id)}}db.sqlite.exec('COMMIT');return results;}catch(e){db.sqlite.exec('ROLLBACK');throw e}
 };
 const revision=await store.currentRevision(),r=await request('/api/v1/projects/'+p+'/notes','POST',key.token,{text:'Partial write must rollback',scope:noteScope},{'Idempotency-Key':'mid-expiry','If-Match':'"'+revision+'"'});assert.equal(r.status,409);assert.equal(injected,true);db.batch=original;
 const after=await store.readWorkspace();assert.equal(after.revision,revision);assert.ok(!after.captures.some(x=>x.text==='Partial write must rollback'));assert.ok(!after.events.some(x=>x.summary?.includes('Partial write must rollback')));assert.ok(db.sqlite.prepare('SELECT expires_at FROM workbench_rest_credentials WHERE id=?').get(key.credential.id).expires_at>new Date().toISOString());
});
