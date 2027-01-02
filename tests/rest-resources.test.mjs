import test from 'node:test';
import assert from 'node:assert/strict';
import {LocalDatabase} from '../server/local-store.mjs';
import {SqlStore} from '../server/store.mjs';
import {demoState} from '../core/state.mjs';
import {createWorker} from '../server/worker.mjs';
import {ensureRestSchema,tokenDigest,projectBinding} from '../server/rest-identity.mjs';
import {mkdtemp} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
const origin='https://workbench.fixture.test',future=()=>new Date(Date.now()+86400000).toISOString();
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

async function fixture(t){
 const dir=await mkdtemp(path.join(os.tmpdir(),'wb-rest-resources-')),db=new LocalDatabase(path.join(dir,'state.sqlite'));t.after(()=>db.close());
 const seed=demoState();db.seedLegacy(seed);await new SqlStore(db).migrate();const a=seed.projects[0].id,b=seed.projects[1].id;
 const worker=createWorker({verify:req=>req.headers.get('fixture-owner')==='1',reporter:async()=>null,decisionReader:async()=>null});
 const env={DB:db,REST_API_ENABLED:'1'};
 const request=(route,{method='GET',token,owner=false,body,key,revision,originHeader}={})=>worker.fetch(new Request(origin+route,{method,headers:{...(owner?{'fixture-owner':'1'}:{}),...(token?{Authorization:'Bearer '+token}:{}),...(owner&&method!=='GET'?{Origin:origin}:{}),...(originHeader?{Origin:originHeader}:{}),...(key?{'Idempotency-Key':key}:{}),...(revision!==undefined?{'If-Match':'"'+revision+'"'}:{}),...(body!==undefined?{'Content-Type':'application/json'}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})}),env);
 const issue=async(scopes,projects=[a])=>{await ensureRestSchema(db);const id=crypto.randomUUID().replaceAll('-',''),token='wbk_'+id+'.'+'A'.repeat(43),principalId='service:'+id;await db.prepare('INSERT INTO workbench_rest_credentials(id,owner_id,principal_id,kind,name,digest,projects,scopes,created_at,expires_at,version) VALUES(?,?,?,?,?,?,?,?,?,?,1)').bind(id,'owner:cloudflare',principalId,'service','Synthetic legacy REST account',await tokenDigest(token),JSON.stringify(projects.map(id=>({id,key:projectBinding(seed.projects.find(p=>p.id===id))}))),JSON.stringify(scopes),new Date().toISOString(),future()).run();return {token,credential:{id,principalId,version:1}}};
 return {db,a,b,seed,request,issue};
}
test('independent bearer project/resource access, pagination and unauthorized owner routes',async t=>{
 const f=await fixture(t);let r=await f.request('/api/v1/projects');assert.equal(r.status,401);
 const g=await f.issue(['projects:read','issues:read'],[f.a,f.b]);r=await f.request('/api/v1/projects?limit=1',{token:g.token});assert.equal(r.status,200);const page=await r.json();assert.equal(page.items.length,1);assert.ok(page.nextCursor);r=await f.request('/api/v1/projects?limit=1&cursor='+encodeURIComponent(page.nextCursor),{token:g.token});assert.equal(r.status,200);assert.notEqual((await r.json()).items[0].id,page.items[0].id);
 const scoped=await f.issue(['projects:read','issues:read']);r=await f.request('/api/v1/projects/'+f.b,{token:scoped.token});assert.equal(r.status,403);
 r=await f.request('/api/v1/projects/'+f.a+'/reviews',{token:scoped.token});assert.equal(r.status,403);
 r=await f.request('/api/v1/projects/'+f.a+'/issues',{token:scoped.token});assert.equal(r.status,200);
 r=await f.request('/api/actions',{method:'POST',token:scoped.token,body:{type:'pm.decide'}});assert.equal(r.status,403);
 r=await f.request('/api/v1/projects/'+f.a+'/pm/approve',{method:'POST',token:scoped.token,body:{}});assert.equal(r.status,404);
 r=await f.request('/api/v1/projects',{token:scoped.token,originHeader:'https://external.test'});assert.equal(r.status,403);
});
test('machine note creation is attributed, idempotent and conflict bounded; revocation ends bearer authority',async t=>{
 const f=await fixture(t),route='/api/v1/projects/'+f.a+'/notes',legacy=await f.issue(['notes:read','notes:write','activity:read']);
 const before=await new SqlStore(f.db).currentRevision();
 assert.equal((await f.request(route,{method:'POST',token:legacy.token,key:'legacy-note-denied',revision:before,body:{text:'Legacy grant cannot write active notes',scope:noteScope}})).status,403);
 assert.equal(await new SqlStore(f.db).currentRevision(),before);
 const issued=await f.request('/api/v1/access/credentials',{method:'POST',owner:true,body:{kind:'service',name:'Fictional exact note worker',preset:'full_agent',expiresAt:future()}});assert.equal(issued.status,201);const g=await issued.json();
 await selectNoteWorker(new SqlStore(f.db),f.a,g.credential.principalId);
 let r=await f.request(route+noteQuery,{token:g.token});assert.equal(r.status,200,await r.clone().text());const rev=(await r.json()).revision;
 const opts={method:'POST',token:g.token,key:'fixture-note-once',revision:rev,body:{text:'Fictional note',scope:noteScope}};
 r=await f.request(route,opts);assert.equal(r.status,201);const first=await r.json();assert.equal(first.note.text,'Fictional note');assert.equal(first.note.reporterId,g.credential.principalId);
 r=await f.request(route,opts);assert.equal(r.status,200);assert.equal((await r.json()).note.id,first.note.id);
 r=await f.request(route,{...opts,body:{text:'Changed note',scope:noteScope}});assert.equal(r.status,409);
 r=await f.request(route,{...opts,key:'new-key',body:{text:'Stale revision',scope:noteScope}});assert.equal(r.status,409);
 r=await f.request('/api/v1/access/credentials/'+g.credential.id+'/revoke',{method:'POST',owner:true,body:{version:g.credential.version}});assert.equal(r.status,200);
 r=await f.request(route+noteQuery,{token:g.token});assert.equal(r.status,401);
 const audit=(await f.db.prepare('SELECT action,outcome FROM workbench_rest_audit').bind().all()).results;assert.ok(audit.some(x=>x.outcome==='denied'));assert.ok(audit.some(x=>x.action==='notes.create'&&x.outcome==='allowed'));
});
test('scoped evidence read and safe machine report allowlist; durable rate limit',async t=>{
 const f=await fixture(t);const g=await f.issue(['attachments:read','reports:write','projects:read']);
 let r=await f.request('/api/v1/projects/'+f.a+'/attachments',{token:g.token});assert.equal(r.status,200);assert.ok(Array.isArray((await r.json()).items));
 r=await f.request('/api/v1/projects/'+f.b+'/attachments',{token:g.token});assert.equal(r.status,403);
 r=await f.request('/api/v1/projects/'+f.a+'/reports',{method:'POST',token:g.token,body:{type:'pm.decide'},key:'forbidden-owner'});assert.equal(r.status,403);
 const route='/api/v1/projects/'+f.a+'/reports',opts={method:'POST',token:g.token,key:'event-one',body:{type:'event',summary:'Fictional machine event'}};
 r=await f.request(route,opts);assert.equal(r.status,201);r=await f.request(route,opts);assert.equal(r.status,200);
 await f.db.prepare('UPDATE workbench_rest_rate SET count=120 WHERE credential_id=?').bind(g.credential.id).run();r=await f.request('/api/v1/projects',{token:g.token});assert.equal(r.status,429);assert.ok(r.headers.get('retry-after'));
});
test('full preset can acknowledge exact owner shelf request, not start or mutate shelved work',async t=>{
 const f=await fixture(t),owner=await f.request('/api/v1/access/credentials',{method:'POST',owner:true,body:{kind:'service',name:'Synthetic stop agent',preset:'full_agent',expiresAt:future()}});assert.equal(owner.status,201);const key=(await owner.json()).token,store=new SqlStore(f.db),act=async(type,payload)=>{const r=await f.request('/api/v2/actions',{method:'POST',owner:true,body:{type,payload,revision:await store.currentRevision()}});assert.equal(r.status,200,await r.clone().text())};
 const state=await store.readWorkspace(),p=state.projects.find(x=>x.id===f.a);await act('project.update',{id:p.id,name:p.name,description:p.description,objective:p.objective,sourceUrl:'',identity:{provider:'local',externalId:'fixture-stop-local'}});
 await act('queue.settings',{projectId:f.a,queueRevision:0,autoImplementation:true,autoOrder:false,autoBatch:true});
 const route='/api/v1/projects/'+f.a+'/workflow',intake=await f.request(route+'/intakes',{method:'POST',token:key,key:'stop-fixture',revision:await store.currentRevision(),body:{text:'Fictional scoped stop'}});assert.equal(intake.status,201);const issue=(await intake.json()).issues[0];await act('issue.approve',{projectId:f.a,issueId:issue.id,draftRevision:issue.draftRevision,title:issue.title,body:issue.body});
 const life=(op,seq,extra={})=>({type:'worker.lifecycle',projectId:f.a,workstreamId:'issue:'+issue.id,taskId:issue.id,runId:'stop-run',generation:1,op,seq,reportId:'stop-'+op+seq,summary:'Fictional stop proof',observedAt:new Date().toISOString(),evidenceUrl:'https://example.test/stop',...extra});
 const report=async(body,status)=>{const r=await f.request(route+'/reports',{method:'POST',token:key,body});assert.equal(r.status,status,await r.clone().text());return r.json()};
 await report(life('start',0),201);await act('project.shelf',{id:f.a});const pending=(await store.readWorkspace()).projects.find(x=>x.id===f.a);assert.equal(pending.shelfRequested,true);
 await report({type:'event',projectId:f.a,reportId:'not-stop',observedAt:new Date().toISOString(),summary:'Not a stopping acknowledgement'},403);
 await report(life('pause_ack',1,{controlId:pending.worker.control.id,checkpointId:'fixture-cp'}),201);const stopped=(await store.readWorkspace()).projects.find(x=>x.id===f.a);assert.equal(stopped.status,'shelved');assert.equal(stopped.worker.phase,'paused');
 await report(life('start',0),403);
});

test('skill version startup report uses full agent scope without owner or queue mutation',async t=>{const f=await fixture(t),make=async preset=>{const r=await f.request('/api/v1/access/credentials',{method:'POST',owner:true,body:{kind:'service',name:'Synthetic '+preset,preset,expiresAt:future()}});assert.equal(r.status,201);return (await r.json()).token},full=await make('full_agent'),read=await make('read_only'),route='/api/v1/projects/'+f.a+'/workflow/reports',r={type:'skill.version',projectId:f.a,reportId:'skill-startup:rest-fixture',startupId:'rest-fixture',observedAt:new Date().toISOString(),installedVersion:'1.27.0',candidateVersion:'1.27.1',result:'check_failed',failureCategory:'source-unavailable'};const before=await new SqlStore(f.db).readWorkspace();assert.equal((await f.request('/api/v1/skill-version',{token:read})).status,200);assert.equal((await f.request(route,{method:'POST',token:read,body:r})).status,403);const first=await f.request(route,{method:'POST',token:full,body:r});assert.equal(first.status,201,await first.clone().text());assert.equal((await first.json()).diagnosis,'requested');const second=await f.request(route,{method:'POST',token:full,body:r});assert.equal(second.status,200);assert.equal((await second.json()).duplicate,true);const after=await new SqlStore(f.db).readWorkspace();assert.deepEqual(after.projects,before.projects);assert.deepEqual(after.issues,before.issues);assert.equal(after.events.filter(e=>e.type==='agent.skill.version').length,1)});
