import test from 'node:test';import assert from 'node:assert/strict';
import {applyAction,demoState} from '../core/state.mjs';
import {LocalDatabase} from '../server/local-store.mjs';
import {SqlStore,actionSelectors} from '../server/store.mjs';
test('owner agreement persists separately from draft, note source and exact refinement CAS across independent scoped reads',async()=>{
 const db=new LocalDatabase(':memory:'),store=new SqlStore(db),now='2027-01-01T00:00:00.000Z';
 const seed=demoState();seed.projects[0].identity={provider:'github',externalId:'1234'};seed.projects[0].sourceUrl='https://github.com/example/project';db.seedLegacy(seed);await store.migrate();
 try{
  const payload={projectId:'atlas',channel:'capture',sourceId:'idea',text:'Try a shorter onboarding flow'};
  const reduce=async(type)=>{const action={type,payload};const before=await store.readMutation(actionSelectors(action));const next=applyAction(before,{...action,revision:before.revision},{now});return {before,next}};
  const agreement=await reduce('intake.agree');assert(await store.commit(agreement.before,agreement.next));let live=await store.readWorkspace();assert.equal(live.intakes[0].agreement.status,'agreed');assert.equal((live.issues||[]).length,0);
  const a=await reduce('intake.request'),b=await reduce('intake.request');assert(await store.commit(a.before,a.next));assert.equal(await store.commit(b.before,b.next),false);
  live=await store.readWorkspace();assert.equal(live.intakes[0].agreement.status,'refined');assert.equal(live.issues.length,1);assert.equal(live.issues[0].status,'duplicate_pending');
  const duplicate=await reduce('intake.request');assert.equal(duplicate.next,duplicate.before);
 }finally{db.close()}
});
