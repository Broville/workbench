import test from 'node:test';
import assert from 'node:assert/strict';
import {LocalDatabase} from '../server/local-store.mjs';
import {SqlStore} from '../server/store.mjs';
import {demoState} from '../core/state.mjs';
import {createWorker} from '../server/worker.mjs';
import {applyReport} from '../core/report.mjs';
const origin='https://workbench.fixture.test',provider='https://github.com/example/atlas';
const exactScope={kind:'issue',issueId:'fictional-issue',externalId:'1001'};
async function fixture(t){
 const db=new LocalDatabase(':memory:');t.after(()=>db.close());const seed=demoState();db.seedLegacy(seed);const store=new SqlStore(db);await store.migrate();
 const worker=createWorker({verify:async r=>r.headers.get('fixture-owner')==='1'}),env={DB:db,REST_API_ENABLED:'1'};
 const request=(route,{method='GET',token,owner=false,body,key,revision}={})=>worker.fetch(new Request(origin+route,{method,headers:{...(owner?{'fixture-owner':'1'}:{}),...(token?{Authorization:'Bearer '+token}:{}),...(owner&&method!=='GET'?{Origin:origin}:{}),...(key?{'Idempotency-Key':key}:{}),...(revision!==undefined?{'If-Match':'"'+revision+'"'}:{}),...(body!==undefined?{'Content-Type':'application/json'}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})}),env);
 const issued=await request('/api/v1/access/credentials',{method:'POST',owner:true,body:{kind:'service',name:'Fictional exact agent',preset:'full_agent',noExpiration:true}});assert.equal(issued.status,201);const auth=await issued.json();const before=await store.readSnapshot(),s=structuredClone(before),p=s.projects[0],now=new Date().toISOString();p.identity={provider:'github',externalId:'12345'};p.sourceUrl=provider;p.queueControl={revision:1,activeIssueId:'fictional-issue',activeWorkstreamId:'issue:fictional-issue',autoImplementation:false,autoOrder:false};p.worker={taskId:'fictional-issue',workstreamId:'issue:fictional-issue',runId:'fictional-run',generation:1,phase:'running',reporterId:auth.credential.principalId,lastHeartbeatAt:now,leaseExpiresAt:new Date(Date.now()+120000).toISOString()};
 const target={identity:p.identity,sourceUrl:provider};s.issues=[{id:'fictional-issue',projectId:p.id,title:'Fixture scope',body:'Fixture approved scope',status:'open',draftRevision:1,approval:{draftRevision:1,title:'Fixture scope',body:'Fixture approved scope',target},target,external:{provider:'github',repositoryId:'12345',externalId:'1001',number:1,url:provider+'/issues/1',state:'open',receipt:{observedAt:now}},queued:false}];s.captures.push({id:'legacy-note',projectId:p.id,text:'Retained legacy note text',createdAt:now,noteStatus:'active',noteRevision:0});s.revision++;await store.commit(before,s);return {db,store,request,auth,p,now};
}
test('GH123 hides legacy notes and standalone workshop from ordinary views and rejects prior owner note/workshop mutators; old source bytes remain',async t=>{
 const f=await fixture(t),r=await f.request('/api/v3/workspace?view=today',{owner:true});assert.equal(r.status,200);const d=await r.json();assert.deepEqual(d.captures,[]);assert.deepEqual(d.workshopSessions??[],[]);const raw=await f.store.readSnapshot();assert.equal(raw.captures.find(x=>x.id==='legacy-note').text,'Retained legacy note text');
 const a=await f.request('/api/v2/actions',{method:'POST',owner:true,body:{revision:await f.store.currentRevision(),type:'capture.create',payload:{projectId:'atlas',text:'New owner note',sourceId:'new-owner-note'}}});assert.equal(a.status,409);
 const w=await f.request('/api/workshop/provider',{owner:true});assert.equal(w.status,410);
});
test('GH123 agent note requires exact authorized active GitHub issue, rejects missing or wrong scope and preserves idempotent exact note',async t=>{
 const f=await fixture(t),route='/api/v1/projects/atlas/notes',opts={method:'POST',token:f.auth.token,revision:await f.store.currentRevision(),key:'fixture-unbound',body:{text:'No general-purpose notes'}};
 assert.equal((await f.request(route,opts)).status,400);assert.equal((await f.request(route,{...opts,key:'fixture-wrong',body:{text:'Wrong binding',scope:{...exactScope,externalId:'1002'}}})).status,409);
 const valid={...opts,key:'fixture-scoped',body:{text:'Exact delivery note',scope:exactScope}};let r=await f.request(route,valid);assert.equal(r.status,201,await r.clone().text());const first=await r.json();assert.deepEqual(first.note.scope,exactScope);assert.equal(first.note.reporterId,f.auth.credential.principalId);
 r=await f.request(route,valid);assert.equal(r.status,200);assert.equal((await r.json()).note.id,first.note.id);
 assert.equal((await f.request(route,{token:f.auth.token})).status,400);r=await f.request(route+'?issueId=fictional-issue&externalId=1001',{token:f.auth.token});assert.equal(r.status,200);assert.deepEqual((await r.json()).items.map(x=>x.text),['Exact delivery note']);
 const raw=await f.store.readSnapshot();assert.equal(raw.captures.find(x=>x.id==='legacy-note').text,'Retained legacy note text');
});
test('GH123 exact verified provider closure archives only matching note; partial batch remains active and retries do not rewrite',async t=>{
 const f=await fixture(t),before=await f.store.readSnapshot(),s=structuredClone(before),p=s.projects[0],now=new Date().toISOString();p.queueControl.activeIssueId=null;p.queueControl.activeWorkstreamId=null;delete p.worker;
 const second={...structuredClone(s.issues[0]),id:'fictional-second',title:'Second',body:'Second',approval:{...s.issues[0].approval,title:'Second',body:'Second'},external:{...s.issues[0].external,externalId:'1002',number:2,url:provider+'/issues/2'}};s.issues.push(second);s.captures.push({id:'scoped-note',projectId:'atlas',text:'Retained exact note',scope:exactScope,noteStatus:'active',noteRevision:0,reporterId:f.auth.credential.principalId},{id:'batch-note',projectId:'atlas',text:'Retained batch note',scope:{kind:'batch',batchId:'fictional-batch',members:[{issueId:'fictional-issue',externalId:'1001'},{issueId:'fictional-second',externalId:'1002'}]},noteStatus:'active',noteRevision:0,reporterId:f.auth.credential.principalId});
 const receipt=(i)=>({provider:'github',repositoryId:'12345',externalId:i.external.externalId,number:i.external.number,url:i.external.url,state:'closed',stateReason:'completed',title:i.title,body:i.body+'\n\n<!-- workbench-request:'+i.id+' -->',marker:'<!-- workbench-request:'+i.id+' -->',matches:1,observedAt:now,evidenceUrl:i.external.url});const grant={id:f.auth.credential.principalId,label:'Fictional agent',projects:['atlas'],types:['issue.adapter'],workstreams:[]};
 const report=i=>({type:'issue.adapter',projectId:'atlas',issueId:i.id,reportId:'closed-'+i.id,observedAt:now,op:'lookup',draftRevision:1,receipt:receipt(i)});
 const r=await applyReport(s,report(s.issues[0]),grant),first=r.state.captures.find(x=>x.id==='scoped-note');assert.equal(first.noteStatus,'archived');assert.equal(first.text,'Retained exact note');assert.equal(r.state.captures.find(x=>x.id==='batch-note').noteStatus,'active');
 const replay=await applyReport(r.state,report(s.issues[0]),grant);assert.equal(replay.state.captures.find(x=>x.id==='scoped-note').noteRevision,first.noteRevision);const final=await applyReport(r.state,report(second),grant);assert.equal(final.state.captures.find(x=>x.id==='batch-note').noteStatus,'archived');
});
