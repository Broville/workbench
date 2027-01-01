import {duplicateFixtureReport} from './fixtures/duplicate-qualified.mjs';
import {applyReport} from '../core/report.mjs';
import {reportSelectors} from '../server/store.mjs';
import test from "node:test";
import assert from "node:assert/strict";
import {demoState} from "../core/state.mjs";
import {createWorker} from "../server/worker.mjs";
import {LocalDatabase} from "../server/local-store.mjs";
import {SqlStore} from "../server/store.mjs";
import {reviewIdentifiers,lookupReview} from "../server/review-ids.mjs";
const original="Original-Private-Target-7a302",revised="Changed-Private-Target-9c716",feedback="Private-Target-Feedback-b2a13",siblingText="Shared sibling remains-55c9",sourceId="fixture-multi-scope",attachmentId="fixture-shared-attachment";
const body=t=>"## Goal\n"+t+"\n\n## Acceptance Criteria\n- [ ] Verify scope.";
async function fixture(){
 const db=new LocalDatabase(":memory:");db.seedLegacy(demoState());const store=new SqlStore(db);await store.migrate();const old=await store.readSnapshot(),next=structuredClone(old);next.projects[0].identity={provider:"github",externalId:"12345"};next.projects[0].sourceUrl="https://github.com/example/atlas";next.artifacts=[{id:attachmentId,ownerNamespace:"instance-owner",mime:"text/plain",size:10,sha256:"a".repeat(64)}];next.revision++;await store.commit(old,next);
 let allowed=true;const worker=createWorker({verify:async()=>allowed});
 const post=async(type,payload,extra={})=>worker.fetch(new Request("https://fixture.test/api/v2/actions",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({revision:await store.currentRevision(),type,payload,...extra})}),{DB:db});
 const get=async(path="/api/state")=>worker.fetch(new Request("https://fixture.test"+path),{DB:db});
 const payload={projectId:"atlas",channel:"chat",sourceId,text:original+"\n"+siblingText,artifactIds:[attachmentId],scopes:[{title:original,body:body(original)},{title:siblingText,body:body(siblingText)}]};
 assert.equal((await post("intake.request",payload)).status,200);
 let s=await store.readSnapshot(),a=s.issues.find(i=>i.title===original),b=s.issues.find(i=>i.title===siblingText);
 assert.equal((await post("issue.feedback",{projectId:"atlas",issueId:a.id,draftRevision:1,feedback,artifactIds:[]})).status,200);
 assert.equal((await post("issue.revise",{projectId:"atlas",issueId:a.id,draftRevision:1,title:revised,body:body(revised),artifactIds:[]})).status,200);
 assert.equal((await post("issue.feedback",{projectId:"atlas",issueId:a.id,draftRevision:2,feedback,artifactIds:[]})).status,200);
 const view=await(await get()).json();const target=view.issues.find(i=>i.id===a.id),display=target.displayId;
 return {db,store,post,get,payload,target,display,sibling:b,setAllowed:v=>allowed=v};
}
const purge=(f,extra={})=>f.post("issue.delete_draft",{projectId:"atlas",issueId:f.target.id,draftRevision:f.target.draftRevision,confirmDelete:true,...extra});
test("actual v2 persisted changes-requested draft purge removes exact target from current/paginated/direct/history/Activity and keeps sibling shared source, replay fence and new requests",async()=>{
 const f=await fixture(),id=f.target.id;
 try{
  assert.ok((await purge(f,{confirmDelete:false})).status>=400);
  assert.ok((await purge(f,{draftRevision:1})).status>=400);
  f.setAllowed(false);assert.equal((await purge(f)).status,403);f.setAllowed(true);
  const r=await purge(f);assert.equal(r.status,200,await r.text());
  const fresh=createWorker({verify:async()=>true}),get=async(path)=>fresh.fetch(new Request("https://fixture.test"+path),{DB:f.db});
  const view=await(await get("/api/state")).json();assert.equal(view.issues.some(i=>i.id===id),false);assert.equal(view.issues.find(i=>i.id===f.sibling.id).title,siblingText);
  assert.ok(view.intakes.find(i=>i.id==="chat:"+sourceId).input.artifactIds.includes(attachmentId));assert.ok(view.artifacts.some(a=>a.id===attachmentId));
  const page=await(await get("/api/v2/records?kind=issues&limit=100")).json();assert.ok(!JSON.stringify(page).includes(id));
  const history=await get("/api/review-history/"+encodeURIComponent("history:issue_draft:"+id+":1"));assert.equal(history.status,404);
  await assert.rejects(lookupReview(f.db,await f.store.readSnapshot(),"atlas",f.display),/not found/i);
  const raw=JSON.stringify(await f.store.readSnapshot()),visible=JSON.stringify(view),events=JSON.stringify(await(await get("/api/v2/records?kind=events&limit=100")).json());
  for(const secret of [original,revised,feedback])for(const text of [raw,visible,events])assert.equal(text.includes(secret),false,secret+" leaked");
  // Replay exact original request cannot resurrect a draft and no duplicate
  // provider state is created; a genuinely new source can still request it.
  assert.equal((await f.post("intake.request",f.payload)).status,200);
  assert.equal((await f.post("intake.request",{...f.payload,sourceId:"new-owner-request"})).status,200);
  const end=await f.store.readSnapshot();assert.equal(end.issues.filter(i=>i.requestId==="chat:"+sourceId&&i.status!=="purged").length,1);
  assert.equal(end.issues.filter(i=>i.requestId==="chat:new-owner-request").length,2);
 }finally{f.db.close()}
});
test("approval race, wrong project and exact retry fail closed without deleting siblings",async()=>{
 const f=await fixture();try{
  const before=await f.store.readSnapshot();assert.notEqual((await purge(f,{projectId:"foreign-project"})).status,200);
  assert.equal((await f.post("issue.revise",{projectId:"atlas",issueId:f.target.id,draftRevision:2,title:"Approved scope",body:body("Approved scope"),artifactIds:[]})).status,200);
  const i=(await f.store.readSnapshot()).issues.find(x=>x.id===f.target.id),now=new Date().toISOString(),proof=duplicateFixtureReport(i,"draft",now,"purge-race-proof"),g={id:"synthetic",label:"Synthetic Agent",projects:["atlas"],types:["issue.duplicate_check"],workstreams:[]},beforeProof=await f.store.readMutation(reportSelectors(proof,g)),checked=await applyReport(beforeProof,proof,g,{now});assert.ok(await f.store.commit(beforeProof,checked.state));assert.equal((await f.post("issue.approve",{projectId:"atlas",issueId:i.id,draftRevision:i.draftRevision,title:i.title,body:i.body})).status,200);
  assert.equal((await purge(f,{draftRevision:i.draftRevision})).status,409);assert.ok((await f.store.readSnapshot()).issues.some(x=>x.id===f.sibling.id));assert.ok(before.issues.some(x=>x.id===i.id));
 }finally{f.db.close()}
});
