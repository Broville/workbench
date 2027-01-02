import test from 'node:test';
import assert from 'node:assert/strict';
import {demoState} from '../core/state.mjs';
import {applyReport} from '../core/report.mjs';
import {fixtureAction} from './fixtures/duplicate-qualified.mjs';
import {createWorker} from '../server/worker.mjs';
import {LocalDatabase} from '../server/local-store.mjs';
import {SqlStore} from '../server/store.mjs';
import {actionGuards} from '../core/action-preconditions.mjs';
const stable=x=>Array.isArray(x)?x.map(stable):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,stable(x[k])])):x;
const digest=async a=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(stable({type:a.type,payload:a.payload,guardToken:a.guardToken}))))),b=>b.toString(16).padStart(2,'0')).join('');
const act=(s,type,payload)=>fixtureAction(s,{revision:s.revision,type,payload});
async function fixture(t,kind){
 let s=demoState();s.projects[0].identity={provider:'site',externalId:'fictional-site'};s.projects[0].sourceUrl='https://example.test/site';
 s=act(s,'intake.request',{projectId:'atlas',channel:'chat',sourceId:'fixture-'+kind,text:'Fictional approval scope'});const i=s.issues[0];
 if(kind==='pm'){
  s=act(s,'issue.approve',{projectId:'atlas',issueId:i.id,draftRevision:i.draftRevision,title:i.title,body:i.body});
  const p=s.projects[0];if(p.queueControl.activeIssueId!==i.id)s=act(s,'queue.start',{projectId:'atlas',queueRevision:p.queueControl.revision,issueId:i.id});
  const grant={id:'fixture',label:'Fixture',projects:['atlas'],types:['worker.lifecycle'],workstreams:['issue:'+i.id]},now=new Date().toISOString();
  for(const [op,seq] of [['start',0],['success',1]])s=(await applyReport(s,{type:'worker.lifecycle',projectId:'atlas',workstreamId:'issue:'+i.id,reportId:'fixture-'+op,observedAt:now,summary:'Synthetic',op,seq,generation:1,taskId:i.id,runId:'fixture-run',evidenceUrl:'https://example.test/proof'},grant,{now})).state;
  s=act(s,'pm.publish',{projectId:'atlas',issueId:i.id,revision:1,candidate:'site-version-1',title:'Fictional PM',changes:['Change'],whatToTest:['Test'],checks:[{label:'Check',status:'passed',required:true,evidenceUrl:'https://example.test/check'}],limitations:[],appUrl:'https://example.test/preview',artifactIds:[],mergeAfterPM:false,evidenceUrl:'https://example.test/proof'});
 }
 const db=new LocalDatabase(':memory:');t.after(()=>db.close());db.seedLegacy(demoState());const store=new SqlStore(db);await store.migrate();const before=await store.readWorkspace();s.revision=before.revision+1;assert.ok(await store.commit(before,s));const guards=await actionGuards(s),r=s.pmReviews?.[0],type=kind==='pm'?'pm.decide':'issue.approve',payload=kind==='pm'?{projectId:'atlas',issueId:i.id,id:r.id,revision:1,candidate:r.candidate,outcome:'approved'}:{projectId:'atlas',issueId:i.id,draftRevision:i.draftRevision,title:i.title,body:i.body};
 const a={type,payload,revision:s.revision,guardToken:guards[kind==='pm'?'pm:'+r.id:'issue:'+i.id],actionId:crypto.randomUUID()};assert.ok(a.guardToken);
 const w=createWorker({verify:async req=>req.headers.get('x-role')==='owner'}),call=(route,body,role='owner')=>w.fetch(new Request('https://fixture.test'+route,{method:body?'POST':'GET',headers:{'x-role':role,...body?{'content-type':'application/json'}:{}},body:body?JSON.stringify(body):undefined}),{DB:db});
 const d=await digest(a),lookup='/api/v3/action-receipts/'+a.actionId+'?digest='+d;return {a,d,lookup,call,store};
}
for(const kind of ['draft','pm'])test(`${kind} approval: compact durable receipt persists after lost response, new revision and exact retry protection`,async t=>{
 const {a,d,lookup,call,store}=await fixture(t,kind);
 const prior=await call(lookup);assert.equal(prior.status,200);assert.equal((await prior.json()).outcome,'unknown');
 // Drop the response after real commit; the next client has only action ID/digest.
 const first=await call('/api/v3/actions',a);assert.equal(first.status,200);const ack=await first.json();assert.equal(ack.outcome,'committed');assert.equal(ack.actionId,a.actionId);assert.equal(ack.digest,d);assert.ok(JSON.stringify(ack).length<512);assert.equal(ack.projects,undefined);
 const next=await store.readWorkspace();const unrelated={type:'project.update',revision:next.revision,payload:{id:'forge',name:'Later unrelated',description:'',objective:'',sourceUrl:''}};assert.equal((await call('/api/actions',unrelated)).status,200);
 const after=await call(lookup);assert.equal(after.status,200);const read=await after.json();assert.equal(read.outcome,'committed');assert.equal(read.actionId,a.actionId);assert.equal(read.digest,d);assert.equal(read.committedRevision,ack.committedRevision);assert.ok(read.revision>ack.revision);assert.equal(read.payload,undefined);assert.equal(read.event,undefined);
 assert.equal((await call('/api/v3/action-receipts/'+a.actionId+'?digest='+'0'.repeat(64))).status,409);assert.equal((await call(lookup,undefined,'agent')).status,403);assert.equal((await call('/api/v3/actions',{...a,payload:{...a.payload,outcome:'changed'}})).status,409);
 const restored=await store.readWorkspace();assert.equal(restored.events.filter(e=>e.id==='client:'+a.actionId).length,1);
});
test('legacy v2 revision receipt cannot be mistaken for confirmed approval',async t=>{const {a,call,lookup}=await fixture(t,'draft');const r=await call('/api/v2/actions',a);assert.equal(r.status,200);const body=await r.json();assert.equal(body.schemaVersion,2);assert.equal(body.outcome,undefined);const proof=await call(lookup);assert.equal(proof.status,200);assert.equal((await proof.json()).outcome,'committed')});
