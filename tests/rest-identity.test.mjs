import test from 'node:test';
import assert from 'node:assert/strict';
import {LocalDatabase} from '../server/local-store.mjs';
import {SqlStore} from '../server/store.mjs';
import {demoState} from '../core/state.mjs';
import {createWorker} from '../server/worker.mjs';
import {mkdtemp,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import {spawn} from 'node:child_process';
const origin='https://workbench.fixture.test';
const now=()=>new Date(Date.now()+86400000).toISOString();
async function fixture(t){
 const dir=await mkdtemp(path.join(os.tmpdir(),'wb-rest-identity-'));const db=new LocalDatabase(path.join(dir,'state.sqlite'));t.after(()=>db.close());const seed=demoState();db.seedLegacy(seed);await new SqlStore(db).migrate();
 const projectId=seed.projects[0].id,other=seed.projects[1]?.id??'not-a-project';
 const worker=createWorker({verify:async req=>req.headers.get('fixture-human')==='verified',reporter:async()=>null,decisionReader:async()=>null});
 const env={DB:db,REST_API_ENABLED:'1'};
 const req=(pathname,{method='GET',human=true,body,token,originHeader=origin}={})=>worker.fetch(new Request(origin+pathname,{method,headers:{...(human?{'fixture-human':'verified'}:{}),...(token?{Authorization:'Bearer '+token}:{}),...(method!=='GET'?{'content-type':'application/json',Origin:originHeader}: {})},...(body===undefined?{}:{body:JSON.stringify(body)})}),env);
 const issue=(body)=>req('/api/v1/access/credentials',{method:'POST',body});
 return {db,seed,projectId,other,req,issue,env,worker};
}
test('host opt-in and authenticated management, one-time digest-only personal credential, list and rotate',async t=>{
 const f=await fixture(t);let r=await f.req('/api/v1/access',{human:false});assert.equal(r.status,403);
 r=await f.req('/api/v1/access');assert.equal(r.status,200);assert.equal((await r.json()).provider,'cloudflare');
 const spec={kind:'personal',name:'Fixture Key',projects:[f.projectId],scopes:['projects:read'],expiresAt:now()};
 r=await f.issue(spec);assert.equal(r.status,201);const issued=await r.json();assert.match(issued.token,/^wbk_[0-9a-f]{32}\.[A-Za-z0-9_-]{43}$/);assert.ok(issued.credential.id);assert.equal(issued.credential.kind,'personal');
 const record=await f.db.prepare('SELECT digest FROM workbench_rest_credentials WHERE id=?').bind(issued.credential.id).first();assert.match(record.digest,/^[a-f0-9]{64}$/);assert.notEqual(record.digest,issued.token);
 r=await f.req('/api/v1/access');const listed=await r.json();assert.equal(r.status,200);assert.equal(listed.credentials.length,1);assert.ok(!JSON.stringify(listed).includes(issued.token));assert.ok(!JSON.stringify(listed).includes(record.digest));assert.ok(!JSON.stringify(await new SqlStore(f.db).readWorkspace()).includes(issued.token));
 r=await f.req('/api/v1/access/credentials/'+issued.credential.id+'/rotate',{method:'POST',body:{version:issued.credential.version}});assert.equal(r.status,200);const rotated=await r.json();assert.notEqual(rotated.token,issued.token);assert.equal(rotated.credential.id,issued.credential.id);assert.equal(rotated.credential.principalId,issued.credential.principalId);assert.equal(rotated.credential.version,2);
});
test('service identities independent; unsupported scope, forged human identity, cross origin and stale rotation fail closed',async t=>{
 const f=await fixture(t);const spec={kind:'service',name:'Fixture machine',projects:[f.projectId],scopes:['projects:read'],expiresAt:now()};
 let r=await f.issue({...spec,projects:['not-a-project']});assert.equal(r.status,400);
 r=await f.issue({...spec,scopes:['owner:approve']});assert.equal(r.status,400);
 r=await f.issue({...spec,principalId:'owner'});assert.equal(r.status,400);
 r=await f.req('/api/v1/access/credentials',{method:'POST',human:false,body:spec});assert.equal(r.status,403);
 r=await f.req('/api/v1/access/credentials',{method:'POST',originHeader:'https://foreign.fixture.test',body:spec});assert.equal(r.status,403);
 const a=await (await f.issue(spec)).json(),b=await (await f.issue({...spec,name:'Other machine'})).json();assert.notEqual(a.credential.principalId,b.credential.principalId);
 r=await f.req('/api/v1/access/credentials/'+a.credential.id+'/revoke',{method:'POST',body:{version:0}});assert.equal(r.status,409);
 r=await f.req('/api/v1/access/credentials/'+a.credential.id+'/revoke',{method:'POST',body:{version:1}});assert.equal(r.status,200);assert.ok((await r.json()).credential.revokedAt);
 r=await f.req('/api/v1/access',{human:false,token:b.token});assert.equal(r.status,403);
});
test('local loopback opt-in human authentication refuses anonymous state and supports exact local sign-in without changing default',async t=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'wb-rest-local-auth-')),secret='fixture-owner-password-only-123456789';const file=path.join(dir,'secret');await writeFile(file,secret,{mode:0o600});
 const s=net.createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const port=s.address().port;await new Promise(r=>s.close(r));
 const proc=spawn(process.execPath,['server/local.mjs','--demo','--port',String(port),'--data',path.join(dir,'state.json')],{env:{...process.env,WORKBENCH_LOCAL_AUTH:'1',WORKBENCH_LOCAL_OWNER_SECRET_FILE:file,REST_API_ENABLED:'1'},stdio:['ignore','pipe','pipe']});t.after(()=>proc.kill('SIGTERM'));
 await new Promise((resolve,reject)=>{proc.stdout.once('data',resolve);proc.once('exit',c=>reject(Error('fixture exit '+c)));setTimeout(()=>reject(Error('fixture timeout')),8000).unref()});
 const base='http://127.0.0.1:'+port;let r=await fetch(base+'/api/state',{redirect:'manual'});assert.equal(r.status,401);
 r=await fetch(base+'/login');assert.equal(r.status,200);assert.match(await r.text(),/Sign In/);
 r=await fetch(base+'/login',{method:'POST',redirect:'manual',headers:{Origin:base,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({username:'owner',password:secret})});assert.equal(r.status,303);const cookie=r.headers.get('set-cookie');assert.match(cookie,/HttpOnly/);assert.match(cookie,/SameSite=Lax/);assert.ok(!cookie.includes(secret));
 r=await fetch(base+'/api/state',{headers:{cookie:cookie.split(';')[0]}});assert.equal(r.status,200);assert.ok(Array.isArray((await r.json()).projects));
 r=await fetch(base+'/api/v1/access',{headers:{cookie:cookie.split(';')[0]}});assert.equal(r.status,200);assert.equal((await r.json()).provider,'local');
});
