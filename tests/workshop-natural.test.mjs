import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
import {emptyState,applyAction} from '../core/state.mjs';import {SqlStore,actionSelectors} from '../server/store.mjs';import {LocalDatabase} from '../server/local-store.mjs';import {guardedAction} from '../core/action-preconditions.mjs';
const now='2026-01-01T00:00:00Z';
const project=id=>({id,name:'Fictional '+id,identity:{provider:'github',externalId:id==='a'?'100':'200'},sourceUrl:'https://github.com/example/'+id,queueControl:{revision:0,autoImplementation:true,autoOrder:true,activeIssueId:null}});
test('retained attributed owner agreement refines into one gated draft; exploratory alternative/agent message/foreign source cannot become new provider work',async()=>{
 let seed={...emptyState(),projects:[project('a'),project('b')]};
 seed.workshopMessages=[{id:'natural:explore',projectId:'a',sessionId:'natural',role:'owner',text:'Should we use blue or green?',sequence:1},{id:'natural:compare',projectId:'a',sessionId:'natural',role:'agent',text:'Blue is clearer; green remains exploratory.',sequence:2},{id:'natural:choose',projectId:'a',sessionId:'natural',role:'owner',text:'Use blue only. Reject green.',sequence:3},{id:'natural:confirm',projectId:'a',sessionId:'natural',role:'agent',text:'Agreed blue only.',sequence:4},{id:'other:owner',projectId:'b',sessionId:'other',role:'owner',text:'Unrelated separate project',sequence:1}];
 const scope={projectId:'a',channel:'workshop',sourceId:'natural:choose',text:'Use blue only. Reject green.'};
 // Produce the already retained pre-upgrade agreement, before current owner
 // action guards were installed. No current Workshop endpoint is invoked.
 seed=applyAction(seed,{type:'intake.agree',revision:seed.revision,payload:scope},{now});
 const db=new LocalDatabase(':memory:'),store=new SqlStore(db);db.seedLegacy({...emptyState(),projects:[project('a'),project('b')]});await store.migrate();const baseline=await store.readSnapshot();assert.ok(await store.commit(baseline,{...baseline,...seed,revision:baseline.revision+1}));
 try{
 const before=await store.readSnapshot();
 for(const candidate of [{...scope,sourceId:'natural:explore',text:'Should we use blue or green?'},{...scope,sourceId:'natural:confirm',text:'Agreed blue only.'},{...scope,projectId:'b'},{...scope,sourceId:'other:owner',text:'Unrelated separate project'},{...scope,text:'Changed scope'}]){
  await assert.rejects(guardedAction(before,{type:'intake.request',revision:before.revision,payload:candidate},{now}),/retired|exact retained|changed/i);
 }
 await assert.rejects(guardedAction(before,{type:'intake.agree',revision:before.revision,payload:scope},{now}),/retired/i);
 const action={type:'intake.request',payload:scope},partial=await store.readMutation(actionSelectors(action)),result=await guardedAction(partial,{...action,revision:partial.revision},{now});assert.ok(await store.commit(partial,result));
 const after=await store.readSnapshot();assert.equal(after.intakes.length,1);assert.equal(after.intakes[0].agreement.status,'refined');assert.equal(after.intakes[0].input.text,scope.text);
 assert.equal(after.issues.length,1);const issue=after.issues[0];assert.equal(issue.status,'duplicate_pending');assert.equal(issue.external,undefined);assert.equal(issue.approval,undefined);assert.equal(after.projects[0].queueControl.activeIssueId,null);assert.deepEqual(after.workshopMessages,before.workshopMessages);
 assert.ok(!issue.body.includes('Agreed blue only.'));assert.ok(!issue.body.includes('Unrelated separate project'));
 const replay=await store.readMutation(actionSelectors(action));await assert.rejects(guardedAction(replay,{...action,revision:replay.revision},{now}),/retired/i);
 assert.equal((await store.readSnapshot()).issues.length,1);
 }finally{db.close()}
});
test('web/native global issue request has no standalone conversation composer, still presents private intake and retained visual feedback',()=>{
 const web=readFileSync(new URL('../web/app.js',import.meta.url),'utf8'),native=readFileSync(new URL('../mac/Sources/Issues.swift',import.meta.url),'utf8'),visual=readFileSync(new URL('../mac/Sources/Workshop.swift',import.meta.url),'utf8');
 assert.doesNotMatch(web,/This Message Records An Agreed Decision|function workshopChat|workshop-composer|\/api\/workshop\/live/);
 assert.match(web,/function requestIssueDialog/);assert.match(web,/intake\.request/);assert.match(web,/Historical Workshop/);
 assert.match(native,/Request Issue/);assert.match(native,/intake\.request/);assert.match(native,/NativeAttachmentPicker/);
 assert.match(visual,/VisualPreferenceDetail/);assert.match(visual,/review\.workshop_decide/);
});
