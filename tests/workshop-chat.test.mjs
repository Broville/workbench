import {duplicateFixtureReport} from './fixtures/duplicate-qualified.mjs';
import test from 'node:test';import assert from 'node:assert/strict';
import {emptyState,applyAction} from '../core/state.mjs';import {applyReport} from '../core/report.mjs';import {SqlStore,actionSelectors,reportSelectors} from '../server/store.mjs';import {LocalDatabase} from '../server/local-store.mjs';import {presentState} from '../core/status.mjs';import {actionGuards,guardedAction} from '../core/action-preconditions.mjs';
const now='2026-01-01T00:00:00.000Z';
const grant={id:'fixture-agent',label:'Fictional Agent',projects:['a'],workstreams:[],types:['workshop.observe','workshop.claim','workshop.reply','workshop.generation_claim','workshop.generated','issue.duplicate_check']};
const project=id=>({id,name:'Fictional '+id,identity:{provider:'github',externalId:id==='a'?'100':'200'},sourceUrl:'https://github.com/example/'+id,queueControl:{revision:0,autoImplementation:true,autoOrder:true,activeIssueId:null}});
function seed(){
 const a=project('a'),b=project('b'),s={...emptyState(),projects:[a,b]};
 s.workshopSessions=[a,b].map(p=>({id:'s-'+p.id,projectId:p.id,target:{identity:p.identity,sourceUrl:p.sourceUrl},title:'Retained '+p.id,mode:'inbox',revision:4,sequence:2,repliedThrough:1,createdAt:now,updatedAt:now,generated:[],generationHistory:[]}));
 s.workshopMessages=[a,b].flatMap(p=>[{id:'s-'+p.id+':owner',projectId:p.id,sessionId:'s-'+p.id,messageId:'owner',role:'owner',text:'Exact retained direction '+p.id,sequence:1,createdAt:now,artifactIds:[],agreed:true},{id:'s-'+p.id+':agent',projectId:p.id,sessionId:'s-'+p.id,messageId:'agent',role:'agent',text:'Exact prior reply '+p.id,sequence:2,createdAt:now,artifactIds:[],reporterId:'fixture-agent',reporterLabel:'Fictional Agent'}]);
 // Construct one actual retained pre-upgrade intake/draft and provenance,
 // without opening any currently retired conversation interface.
 const old=applyAction(s,{type:'intake.request',revision:s.revision,payload:{projectId:'a',channel:'workshop',sourceId:'s-a:owner',text:'Exact retained direction a'}},{now});
 const issue=old.issues[0];issue.workshop={sessionId:'s-a',decisionIds:['s-a:owner'],sourceMessageIds:['s-a:owner','s-a:agent'],decisionEvidence:'Retained historical source evidence'};
 old.workshopSessions[0].generated=[{issueId:issue.id,decisionIds:['s-a:owner']}];old.workshopSessions[0].generationHistory=[{id:'retained-generation',snapshotSequence:2,sourceMessageIds:['s-a:owner','s-a:agent'],status:'completed'}];
 return old;
}
test('SQLite upgrade retains exact project-scoped transcripts, generation provenance and ordinary issue draft approval; retired commands cannot change them',async()=>{
 const db=new LocalDatabase(':memory:'),store=new SqlStore(db);db.seedLegacy({...emptyState(),projects:[project('a'),project('b')]});await store.migrate();const baseline=await store.readSnapshot(),retainedSnapshot={...baseline,...seed(),revision:baseline.revision+1};assert.ok(await store.commit(baseline,retainedSnapshot));
 try{
 const previous=await store.readSnapshot(),issue=previous.issues[0],retained=structuredClone(previous.workshopSessions),messages=structuredClone(previous.workshopMessages);
 assert.equal(issue.status,'duplicate_pending');assert.equal(issue.external,undefined);assert.equal(issue.workshop.sessionId,'s-a');
 assert.deepEqual(presentState(previous,now).workshopSessions,[]);assert.deepEqual(presentState(previous,now).workshopMessages,[]);
 const hist=await store.readOwnerView('detail');assert.deepEqual(hist.state.workshopSessions,retained);assert.deepEqual(hist.state.workshopMessages,messages);
 const active=await store.readOwnerView('today');assert.deepEqual(active.state.workshopSessions??[],[]);assert.deepEqual(active.state.workshopMessages??[],[]);
 for(const [type,payload] of [['workshop.create',{projectId:'a',sessionId:'new',title:'New'}],['workshop.message',{projectId:'a',sessionId:'s-a',expectedRevision:4,messageId:'new',text:'Do not write'}],['workshop.generate',{projectId:'a',sessionId:'s-a',expectedRevision:4,generationId:'new',scope:'conversation'}],['workshop.message',{projectId:'b',sessionId:'s-a',expectedRevision:4,messageId:'new',text:'Cross project'}]]){
  await assert.rejects(guardedAction(previous,{type,payload,revision:previous.revision},{now}),/retired|disabled/i);
 }
 for(const [type,fields] of [['workshop.claim',{claimId:'claim'}],['workshop.reply',{claimId:'claim',messageId:'new',text:'Forbidden new reply'}],['workshop.generation_claim',{generationId:'legacy',claimId:'claim'}],['workshop.generated',{generationId:'legacy',claimId:'claim',snapshotSequence:2,proposals:[]}]]){
  await assert.rejects(applyReport(previous,{type,projectId:'a',sessionId:'s-a',expectedRevision:4,reportId:'deny-'+type,observedAt:now,...fields},grant,{now}),/retired|disabled|unsupported|outside scope/i);
 }
 await assert.rejects(applyReport(previous,{type:'workshop.observe',projectId:'b',sessionId:'s-b',reportId:'cross-project',observedAt:now},grant,{now}),/retired|disabled|outside scope/i);
 const proof=duplicateFixtureReport(issue,'draft',now,'retained-duplicate-proof'),before=await store.readMutation(reportSelectors(proof,grant)),checked=await applyReport(before,proof,grant,{now});assert.ok(await store.commit(before,checked.state));
 const action={type:'issue.approve',payload:{projectId:'a',issueId:issue.id,draftRevision:issue.draftRevision,title:issue.title,body:issue.body}},partial=await store.readMutation(actionSelectors(action));const next=await guardedAction(partial,{...action,revision:partial.revision},{now});assert.ok(await store.commit(partial,next));
 const current=await store.readSnapshot(),approved=current.issues.find(i=>i.id===issue.id);assert.equal(approved.status,'approved');assert.equal(approved.external,undefined);assert.deepEqual(approved.workshop,issue.workshop);assert.deepEqual(current.workshopSessions,retained);assert.deepEqual(current.workshopMessages,messages);assert.equal(current.projects[0].queueControl.activeIssueId,null);
 const tamper=structuredClone(current);tamper.workshopMessages[0].text='Changed retained transcript';tamper.revision++;await assert.rejects(store.commit(current,tamper));assert.deepEqual((await store.readSnapshot()).workshopMessages,messages);
 }finally{db.close()}
});
test('ordinary Request Issue retains scoped owner guard, exact replay, changed-source denial and no provider action',async()=>{
 const db=new LocalDatabase(':memory:'),store=new SqlStore(db);db.seedLegacy({...emptyState(),projects:[project('a'),project('b')]});await store.migrate();const baseline=await store.readSnapshot(),retainedSnapshot={...baseline,...seed(),revision:baseline.revision+1};assert.ok(await store.commit(baseline,retainedSnapshot));
 try{
 const current=await store.readSnapshot(),guards=await actionGuards(current),action={type:'intake.request',payload:{projectId:'a',channel:'workbench',sourceId:'new-request',text:'Exact new request'},revision:current.revision,guardToken:guards['project-source:a'],actionId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'};
 let partial=await store.readMutation(actionSelectors(action)),next=await guardedAction(partial,action,{now});assert.ok(await store.commit(partial,next));partial=await store.readMutation(actionSelectors(action));assert.equal(await guardedAction(partial,action,{now}),partial);
 await assert.rejects(guardedAction(partial,{...action,payload:{...action.payload,text:'tampered request'}},{now}),/identity reused|changed content/i);
 const after=await store.readSnapshot(),request=after.intakes.find(i=>i.source.sourceId==='new-request'),draft=after.issues.find(i=>i.requestId===request.id);assert.equal(draft.status,'duplicate_pending');assert.equal(draft.external,undefined);assert.equal(after.projects[0].queueControl.activeIssueId,null);
 const changed=structuredClone(after);changed.projects[0].sourceUrl='https://github.com/example/changed';
 await assert.rejects(guardedAction(changed,{...action,actionId:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',payload:{...action.payload,sourceId:'different-request'}},{now}),/Target changed/i);
 assert.deepEqual(after.workshopMessages,current.workshopMessages);
 }finally{db.close()}
});
