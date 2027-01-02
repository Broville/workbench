import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,rm,readFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import {backup} from "node:sqlite";
import {demoState,applyAction} from "../core/state.mjs";
import {applyReport} from "../core/report.mjs";
import {artifactMetadata,PrivateArtifactStore,verifyArtifactBytes} from "../core/artifacts.mjs";
import {observation} from "../core/status.mjs";
import {LocalDatabase} from "../server/local-store.mjs";
import {SqlStore,actionSelectors,reportSelectors} from "../server/store.mjs";
import {createWorker} from "../server/worker.mjs";

const now="2026-12-28T17:00:00.000Z";
const grant={id:"fictional",label:"Fictional Reporter",projects:["atlas"],types:["progress"],workstreams:[]};
const report={type:"progress",reportId:"report-1",projectId:"atlas",observedAt:now,workstreamKey:"map",title:"Fixture Map",status:"running",summary:"Fixture report",nextStep:"Check fixture"};
function act(s,type,payload){return applyAction(s,{revision:s.revision,type,payload},{now});}
async function fixture(){
 let s=demoState();s=act(s,"review.decide",{id:"style",optionId:"b",grade:"A++",notes:"Fictional preference"});s=(await applyReport(s,report,grant,{now})).state;return s;
}
test("transactional v1 migration is additive, preserves every field, interrupted batch rolls back and exact retry is safe",async()=>{
 const legacy=await fixture(),db=new LocalDatabase(":memory:"),store=new SqlStore(db);db.seedLegacy(legacy);
 const original=db.sqlite.prepare("SELECT state FROM workbench_state").get().state;
 const batch=db.batch.bind(db);let interrupted=false;
 db.batch=async statements=>{
   if(!interrupted&&statements.length===7){interrupted=true;const bad={execute(){throw Error("Synthetic interruption");}};return batch([...statements.slice(0,3),bad,...statements.slice(3)]);}
   return batch(statements);
 };
 await assert.rejects(store.migrate(),/interruption/);
 assert.equal(db.sqlite.prepare("SELECT count(*) n FROM workbench_records").get().n,0);
 assert.equal(db.sqlite.prepare("SELECT count(*) n FROM workbench_meta").get().n,0);
 await Promise.all([store.migrate(),store.migrate()]);
 const migrated=await store.readSnapshot();assert.equal(migrated.revision,legacy.revision+1);assert.deepEqual(migrated.captures.map(({noteStatus,noteArchiveReason,noteArchivedAt,noteRevision,...r})=>r),legacy.captures);assert(migrated.captures.every(n=>n.noteStatus==="archived"&&n.noteArchiveReason==="legacy-unbound"));assert.deepEqual({...migrated,captures:legacy.captures,revision:legacy.revision},legacy);
 assert.equal(db.sqlite.prepare("SELECT state FROM workbench_state").get().state,original);
 const old=await store.readMutation(reportSelectors(report,grant));
 const replay=await applyReport(old,report,grant,{now});assert.equal(replay.receipt.duplicate,true);assert.equal((await store.readSnapshot()).revision,migrated.revision);
 // Trimmed IDs must still find the same durable dedup key.
 const whitespace={...report,reportId:" report-1 ",projectId:" atlas "};
 const same=await applyReport(await store.readMutation(reportSelectors(whitespace,grant)),whitespace,grant,{now});
 assert.equal(same.receipt.duplicate,true);
 // An old writer changes the frozen row; we refuse further reads or mutations.
 db.sqlite.prepare("UPDATE workbench_state SET revision=revision+1").run();
 await assert.rejects(store.migrate(),/legacy writer/);
 db.close();
});
test("structured CAS, revision-locked paging, and exact legacy backup restore",async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),"fictional-wb-foundation-"));
 try{
  const source=path.join(dir,"fixture.sqlite"),restored=path.join(dir,"restore.sqlite");
  const db=new LocalDatabase(source),legacy=await fixture();db.seedLegacy(legacy);const store=new SqlStore(db);await store.migrate();
  const input={type:"event.record",payload:{type:"fixture",summary:"Fictional idea",projectId:"atlas"},revision:await store.currentRevision()};
  const before=await store.readMutation(actionSelectors(input)),a=applyAction(before,input,{now}),b=applyAction(before,input,{now});
  assert.equal(await store.commit(before,a),true);assert.equal(await store.commit(before,b),false);
  const current=await store.readSnapshot();assert.equal(current.events.at(-1).summary,"Fictional idea");
  const rollback=await store.rollbackSnapshot(),newDB=new LocalDatabase(":memory:");newDB.seedLegacy(rollback);
  assert.deepEqual(await new SqlStore(newDB).readSnapshot(),current);newDB.close();
  const first=await store.page(new URL("https://example.com/?kind=events&limit=1"));assert.equal(first.records.length,1);assert.ok(first.nextCursor);
  const second=await store.page(new URL("https://example.com/?kind=events&limit=1&after="+first.nextCursor.after+"&revision="+first.revision));assert.notEqual(first.records[0].id,second.records[0].id);
  await assert.rejects(store.page(new URL("https://example.com/?kind=events&after=0")),/cursor/);
  await assert.rejects(store.page(new URL("https://example.com/?kind=events&limit=101")),/cursor/);
  await assert.rejects(store.page(new URL("https://example.com/?kind=reportReceipts")),/cursor/);
  const m={id:"asset-1",ownerNamespace:"instance-owner",mime:"image/png",size:10,sha256:"0".repeat(64)};
  assert.equal(await store.recordArtifact(m,current.revision),current.revision+1);
  await assert.rejects(store.rollbackSnapshot(),/Cannot downgrade/);
  await assert.rejects(store.recordArtifact({...m,size:11},current.revision+1),/immutable/);
  await assert.rejects(store.page(new URL("https://example.com/?kind=events&after="+first.nextCursor.after+"&revision="+first.revision)),e=>e.status===409);
  const latest=await store.readSnapshot(),retained=await store.readLegacy();
  // Real SQLite online backup, restores original v1 plus all current v2 data.
  await backup(db.sqlite,restored);
  const copyDB=new LocalDatabase(restored),copy=new SqlStore(copyDB);
  assert.deepEqual(await copy.readSnapshot(),latest);assert.deepEqual(await copy.readLegacy(),retained);
  assert.equal((await copy.page(new URL("https://example.com/?kind=artifacts"))).records[0].sha256,m.sha256);
  copyDB.close();db.close();
 }finally{await rm(dir,{recursive:true,force:true});}
});
test("structured paging and narrow mutations continue beyond former single-record ceiling",async()=>{
 const db=new LocalDatabase(":memory:"),legacy=demoState();db.seedLegacy(legacy);const store=new SqlStore(db);await store.migrate();
 // Intentionally expand synthetic history past the old 900k limit without a monolithic rewrite.
 for(let i=0;i<240;i++){
  const input={type:"capture.create",payload:{text:"x".repeat(4000),projectId:"atlas"},revision:await store.currentRevision()};
  const before=await store.readMutation(actionSelectors(input));
  assert.equal(await store.commit(before,applyAction(before,input,{now})),true);
 }
 const snapshot=await store.readSnapshot();assert.ok(JSON.stringify(snapshot).length>900000);
 assert.equal(snapshot.captures.length,241);
 let cursor="",seen=new Set();
 for(let i=0;i<10;i++){const page=await store.page(new URL("https://example.com/?kind=captures&limit=100"+cursor));for(const row of page.records){assert.ok(!seen.has(row.id));seen.add(row.id);}if(!page.nextCursor)break;cursor="&after="+page.nextCursor.after+"&revision="+page.revision;}
 assert.equal(seen.size,241);
 db.close();
});
test("hosted v2 owner pages/mutations and existing reporter/decision routes have scoped parity",async()=>{
 const d=new LocalDatabase(":memory:"),old=await fixture();d.seedLegacy(old);
 const w=createWorker({verify:async req=>req.headers.get("x-fixture-role")==="owner",reporter:async req=>req.headers.get("x-fixture-role")==="reporter"?grant:null,decisionReader:async req=>req.headers.get("x-fixture-role")==="reader"?{projects:["atlas"]}:null});
 const req=(p,role,body)=>new Request("https://example.com"+p,{method:body?"POST":"GET",headers:{"x-fixture-role":role,...body?{"content-type":"application/json"}:{}},body:body?JSON.stringify(body):undefined});
 for(const role of ["reader","reporter","anonymous"])assert.equal((await w.fetch(req("/api/v2/records?kind=projects",role),{DB:d})).status,403);
 const original=await (await w.fetch(req("/api/state","owner"),{DB:d})).json();
 assert.equal(original.revision,old.revision+1);assert.deepEqual(original.captures,[]);assert.equal(original.workstreams.at(-1).observation.source,"agent-report");
 const created=await w.fetch(req("/api/v2/actions","owner",{revision:original.revision,type:"event.record",payload:{type:"fixture",summary:"Fictional event"}}),{DB:d});assert.equal(created.status,200);
 assert.equal((await created.json()).revision,original.revision+1);
 const page=await (await w.fetch(req("/api/v2/records?kind=captures","owner"),{DB:d})).json();assert.equal(page.records.at(-1).text,old.captures[0].text);assert.equal(page.records.at(-1).noteStatus,"archived");
 const feed=await w.fetch(req("/api/decisions","reader"),{DB:d});assert.equal(feed.status,200);assert.equal((await feed.json()).decisions[0].grade,"A++");
 assert.equal((await w.fetch(req("/api/report","reporter",{...report,observedAt:new Date().toISOString()}),{DB:d})).status,409); // Different payload on retained receipt.
 d.close();
});
test("one canonical server expiry; owner cannot overwrite agent-owned stream provenance",async()=>{
 const s=await fixture(),w=s.workstreams.at(-1),o=observation(w,now);
 assert.equal(o.effectiveStatus,"running");assert.equal(o.source,"agent-report");assert.equal(o.independentVerification,false);
 assert.equal(observation(w,"2026-12-29T16:59:59.999Z").effectiveStatus,"running");
 assert.equal(observation(w,"2026-12-29T17:00:00.000Z").effectiveStatus,"stale");
 assert.equal(observation({...w,updatedAt:"malformed"},now).effectiveStatus,"stale");
 assert.throws(()=>act(s,"workstream.update",{id:w.id,status:"waiting",nextStep:"Owner waiting"}),/pipeline-managed/);
 const resumed=await applyReport(s,{...report,reportId:"report-2",observedAt:"2026-12-28T17:00:00.001Z"},grant,{now});
 assert.equal(resumed.state.workstreams.at(-1).status,"running");
});
test("private artifact metadata is immutable and verified bytes cannot expose public URLs",async()=>{
 const data=new Uint8Array([1,2,3]),sha=Buffer.from(await crypto.subtle.digest("SHA-256",data)).toString("hex");
 const m={id:"fixture",ownerNamespace:"instance-owner",mime:"application/octet-stream",size:3,sha256:sha};
 assert.deepEqual(await verifyArtifactBytes(m,data),m);
 for(const bad of [{...m,ownerNamespace:"other"},{...m,id:"../escape"},{...m,mime:"text/html"},{...m,size:999999999},{...m,sha256:"invalid"},{...m,url:"https://example.com/public"}])assert.throws(()=>artifactMetadata(bad));
 await assert.rejects(verifyArtifactBytes(m,new Uint8Array([3,2,1])),/hash/);
 await assert.rejects(new PrivateArtifactStore().get(m),e=>e.status===501);
});
