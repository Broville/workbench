import test from 'node:test';
import assert from 'node:assert/strict';
import {LocalDatabase} from '../server/local-store.mjs';
import {SqlStore} from '../server/store.mjs';
import {demoState} from '../core/state.mjs';
import {createWorker} from '../server/worker.mjs';
import {tokenDigest} from '../server/rest-identity.mjs';
import {mkdtemp} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
const origin='https://workbench.fixture.test',owner='owner:cloudflare',future=()=>new Date(Date.now()+86400000).toISOString(),past=()=>new Date(Date.now()-86400000).toISOString();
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

// Byte-equivalent issued GH111 DDL. Seed before the new code has touched this DB.
const legacyDDL=`CREATE TABLE workbench_rest_credentials(
 id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, principal_id TEXT NOT NULL UNIQUE, kind TEXT NOT NULL CHECK(kind IN ('personal','service')), name TEXT NOT NULL, digest TEXT NOT NULL CHECK(length(digest)=64), projects TEXT NOT NULL CHECK(json_valid(projects)), scopes TEXT NOT NULL CHECK(json_valid(scopes)), created_at TEXT NOT NULL, expires_at TEXT NOT NULL, revoked_at TEXT, last_used_at TEXT, version INTEGER NOT NULL CHECK(version>=1)
) STRICT`;
const binding=p=>JSON.stringify([p.id,p.identity?.provider??null,p.identity?.externalId??null,p.sourceUrl??null]);
async function fixture(t){
 const dir=await mkdtemp(path.join(os.tmpdir(),'wb-rest-cutover-')),db=new LocalDatabase(path.join(dir,'state.sqlite'));t.after(()=>db.close());const seed=demoState();db.seedLegacy(seed);await new SqlStore(db).migrate();db.sqlite.exec(legacyDDL);
 const p=seed.projects[0],b=seed.projects[1],issued=[];
 for(const [index,expiry,revoked] of [[1,future(),null],[2,past(),null],[3,future(),new Date().toISOString()]]){
  const id=String(index).padStart(32,'0'),token='wbk_'+id+'.'+'A'.repeat(43),digest=await tokenDigest(token),projects=JSON.stringify([{id:p.id,key:binding(p)}]),scopes=JSON.stringify(['projects:read']);
  db.sqlite.prepare('INSERT INTO workbench_rest_credentials VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,owner,'personal:'+id,'personal','Historic fixture key',digest,projects,scopes,past(),expiry,revoked,null,1);issued.push({id,token,expiry,revoked,projects,scopes,digest});
 }
 const worker=createWorker({verify:req=>req.headers.get('fixture-human')==='yes',reporter:async()=>null,decisionReader:async()=>null}),env={DB:db,REST_API_ENABLED:'1'};
 const request=(route,{method='GET',token,human=false,body,key,revision,disabled=false}={})=>worker.fetch(new Request(origin+route,{method,headers:{...(human?{'fixture-human':'yes'}:{}),...(token?{Authorization:'Bearer '+token}:{}),...(body!==undefined?{'Content-Type':'application/json'}:{}),...(human&&method!=='GET'?{Origin:origin}:{}),...(key?{'Idempotency-Key':key}:{}),...(revision!==undefined?{'If-Match':'"'+revision+'"'}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})}),disabled?{...env,REST_API_ENABLED:'0'}:env);
 const issue=body=>request('/api/v1/access/credentials',{method:'POST',human:true,body});return {db,p,b,issued,request,issue};
}
test('actual old SQLite schema cutover preserves exact historic grants, expiry, revoked and machine-disabled restore',async t=>{
 const f=await fixture(t),list=await f.request('/api/v1/access',{human:true});assert.equal(list.status,200);const rows=(await list.json()).credentials;assert.equal(rows.length,3);
 for(const old of f.issued){const now=f.db.sqlite.prepare('select projects,scopes,expires_at,digest,revoked_at,version from workbench_rest_credentials where id=?').get(old.id);assert.deepEqual({...now},{projects:old.projects,scopes:old.scopes,expires_at:old.expiry,digest:old.digest,revoked_at:old.revoked,version:1});}
 assert.equal((await f.request('/api/v1/projects/'+f.p.id,{token:f.issued[0].token})).status,200);
 assert.equal((await f.request('/api/v1/projects/'+f.b.id,{token:f.issued[0].token})).status,403);
 for(const old of f.issued.slice(1))assert.equal((await f.request('/api/v1/projects',{token:old.token})).status,401);
 assert.equal((await f.request('/api/v1/projects',{token:f.issued[0].token,disabled:true})).status,404);
});
test('new Read Only preset is instance-wide, mutually exclusive, no workspace writes, personal owner provenance',async t=>{
 const f=await fixture(t),r=await f.issue({kind:'personal',name:'Read fixture',preset:'read_only',expiresAt:future()});assert.equal(r.status,201);const key=await r.json();assert.equal(key.credential.preset,'read_only');assert.equal(key.credential.actorId,owner);assert.notEqual(key.credential.principalId,owner);
 const list=await f.request('/api/v1/projects',{token:key.token});assert.equal(list.status,200);const body=await list.json();assert.ok(body.items.some(x=>x.id===f.b.id));
 const before=(await new SqlStore(f.db).readWorkspace()).revision;
 assert.equal((await f.request('/api/v1/projects/'+f.b.id+'/notes',{method:'POST',token:key.token,body:{text:'No write',scope:noteScope},key:'deny-note',revision:before})).status,403);
 assert.equal((await new SqlStore(f.db).readWorkspace()).revision,before);
 const audit=f.db.sqlite.prepare("SELECT actor_id,credential_id FROM workbench_rest_audit WHERE action='projects.list' AND outcome='allowed'").get();assert.deepEqual({...audit},{actor_id:owner,credential_id:key.credential.id});
 const illegal=[{kind:'personal',name:'No expiry',preset:'read_only'},{kind:'personal',name:'No expiry',preset:'read_only',noExpiration:true},{kind:'service',name:'',preset:'full_agent',expiresAt:future()},{kind:'service',name:'No choice',preset:'full_agent'},{kind:'service',name:'Both',preset:'full_agent',noExpiration:true,expiresAt:future()},{kind:'service',name:'Mixed',preset:['read_only','full_agent'],expiresAt:future()},{kind:'service',name:'Custom',preset:'full_agent',projects:[f.p.id],scopes:['projects:read'],expiresAt:future()}];
 for(const spec of illegal)assert.equal((await f.issue(spec)).status,400);
 assert.equal((await f.issue({kind:'service',name:'Legacy mint',projects:[f.p.id],scopes:['projects:read'],expiresAt:future()})).status,400);
});
test('explicit named nonexpiring service account reads and writes, rotate preserves identity/expiry, revoke denies',async t=>{
 const f=await fixture(t),r=await f.issue({kind:'service',name:'Synthetic Build Agent',preset:'full_agent',noExpiration:true});assert.equal(r.status,201);const key=await r.json();assert.equal(key.credential.preset,'full_agent');assert.equal(key.credential.expiresAt,null);assert.equal(key.credential.noExpiration,true);assert.equal(key.credential.actorId,key.credential.principalId);
 await selectNoteWorker(new SqlStore(f.db),f.b.id,key.credential.principalId);
 let resp=await f.request('/api/v1/projects/'+f.b.id+'/notes'+noteQuery,{token:key.token});assert.equal(resp.status,200,await resp.clone().text());const rev=(await resp.json()).revision;
 resp=await f.request('/api/v1/projects/'+f.b.id+'/notes',{method:'POST',token:key.token,body:{text:'Synthetic machine note',scope:noteScope},key:'full-note',revision:rev});assert.equal(resp.status,201);assert.equal((await resp.json()).note.reporterLabel,'Synthetic Build Agent');
 const rotate='/api/v1/access/credentials/'+key.credential.id+'/rotate';resp=await f.request(rotate,{method:'POST',human:true,body:{version:key.credential.version}});assert.equal(resp.status,200);const next=await resp.json();assert.equal(next.credential.principalId,key.credential.principalId);assert.equal(next.credential.expiresAt,null);assert.equal((await f.request('/api/v1/projects',{token:key.token})).status,401);assert.equal((await f.request('/api/v1/projects',{token:next.token})).status,200);
 const revoke='/api/v1/access/credentials/'+key.credential.id+'/revoke';resp=await f.request(revoke,{method:'POST',human:true,body:{version:next.credential.version}});assert.equal(resp.status,200);assert.equal((await f.request('/api/v1/projects',{token:next.token})).status,401);
});
