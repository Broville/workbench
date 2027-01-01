import {fixtureAction} from './fixtures/duplicate-qualified.mjs';
import {fixtureSourcePlan,qualifySource} from "./fixtures/source-delivery.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {applyAction,demoState} from "../core/state.mjs";
import {applyReport} from "../core/report.mjs";
import {presentState} from "../core/status.mjs";
import {decisionInbox} from "../core/decisions.mjs";
import {LocalDatabase} from "../server/local-store.mjs";
import {SqlStore,actionSelectors,reportSelectors} from "../server/store.mjs";
import {createWorker} from "../server/worker.mjs";
import {AttachmentStore} from "../server/attachments.mjs";
import {sha256} from "../core/attachment-validation.mjs";
const now="2026-06-01T00:00:00.000Z",head="1".repeat(40),head2="2".repeat(40),head3="3".repeat(40);
const grant={id:"fixture-agent",label:"Fictional Agent",projects:["atlas"],types:["pm.showcase","question.request","pm.merge_scope","pm.observe","question.observe","issue.adapter"],workstreams:[]};
const act=(s,type,payload)=>fixtureAction(s,{revision:s.revision,type,payload},{now});
const base=()=>{const s=demoState();s.projects[0].identity={provider:"github",externalId:"101"};s.projects[0].sourceUrl="https://github.com/example/atlas";return s};
function root(){let s=base();s=act(s,"intake.request",{projectId:"atlas",channel:"chat",sourceId:"fixture-intake",text:"Synthetic task"});const i=s.issues[0];s=act(s,"issue.approve",{projectId:"atlas",issueId:i.id,draftRevision:1,title:i.title,body:i.body});return s}
const receipt=(i,h=head,pr=4,at=now)=>({provider:"github",repositoryId:"101",externalId:"999",number:1,url:"https://github.com/example/atlas/issues/1",state:"open",title:i.approval.title,body:i.approval.body+"\n\n<!-- workbench-request:"+i.id+" -->",marker:"<!-- workbench-request:"+i.id+" -->",observedAt:at,evidenceUrl:"https://github.com/example/atlas/issues/1",prUrl:"https://github.com/example/atlas/pull/"+pr,prNumber:pr,prHead:h,prIssueId:"999",checksUrl:"https://github.com/example/atlas/pull/"+pr+"/checks",checksHead:h,matches:1});
const lookup=(s,h=head,pr=4,reportId="lookup",at=now)=>({type:"issue.adapter",projectId:"atlas",issueId:s.issues[0].id,reportId,observedAt:at,draftRevision:1,op:"lookup",receipt:receipt(s.issues[0],h,pr,at)});
async function selected(){let s=root();s=(await applyReport(s,lookup(s),grant,{now})).state;s=act(s,"queue.start",{projectId:"atlas",issueId:s.issues[0].id,queueRevision:s.projects[0].queueControl.revision});return s}
const payload=(s,revision=1,candidate=head,extra={})=>({projectId:"atlas",issueId:s.issues[0].id,revision,candidate,title:"Fictional PM Testing",description:"## Goal\n**Review** the controlled fixture",changes:["New feature"],whatToTest:["Verify before approving"],checks:[{label:"Fictional tests",status:"passed",required:true,evidenceUrl:"https://github.com/example/atlas/pull/4/checks"}],limitations:[],appUrl:"https://example.com/fictional-canary",guideUrl:"https://example.com/fictional-guide",artifactIds:[],mergeAfterPM:true,releasePlan:fixtureSourcePlan,evidenceUrl:"https://example.com/fictional-build",...extra});
const decide=(s,outcome="approved",grade="",notes="",extra={})=>{const r=s.pmReviews.at(-1);return act(s,"pm.decide",{projectId:r.projectId,issueId:r.issueId,id:r.id,revision:r.revision,candidate:r.candidate,outcome,grade,notes,...extra})};
const permit=(s,h=head,rev=1)=>({type:"pm.merge_scope",projectId:"atlas",issueId:s.issues[0].id,reportId:"permit-"+rev,observedAt:now,id:s.pmReviews.at(-1).id,revision:rev,candidate:h,prUrl:"https://github.com/example/atlas/pull/4"});
test("PM approval explicit, F/A++ independent, feedback exact same PR/revision, stale head and optional blank",async()=>{
 let s=await selected(),p=payload(s);s=act(s,"pm.publish",p);assert.equal(presentState(s,now).projects[0].lifecycle.lane,"needs_me");
 assert.throws(()=>decide(s,"changes_requested","A++"),/actionable/);assert.throws(()=>decide(s,"approved","Z"),/grade/);assert.throws(()=>decide(s,"approved","B+","",{candidate:head2}),/exact/i);
 await assert.rejects(applyReport(s,permit(s),grant,{now}),/No exact/);s=decide(s,"changes_requested","A++","Fix fixture");assert.equal(s.pmReviews[0].decision.mergeAuthorized,false);assert.equal(s.issues[0].pm.latestGrade,"A++");
 assert.throws(()=>act(s,"pm.publish",p),/revision/);await assert.rejects(applyReport(s,lookup(s,head2,8,"switch"),grant,{now}),/continuity/);
 s=(await applyReport(s,lookup(s,head2,4,"new-head"),grant,{now})).state;assert.equal(s.pmReviews[0].status,"superseded");assert.equal(s.pmReviews[0].decision.grade,"A++");
 s=act(s,"pm.publish",payload(s,2,head2));assert.equal(s.pmReviews[1].previousId,s.pmReviews[0].id);assert.equal(s.pmReviews[1].source.prUrl,s.pmReviews[0].source.prUrl);
 s=decide(s,"approved","B+","Ready");let r=await applyReport(s,permit(s,head2,2),grant,{now});assert.equal(r.readOnly,true);assert.equal(r.receipt.mergeScope.expectedHead,head2);assert.equal(r.receipt.mergeScope.productionAuthorized,false);assert.equal(r.receipt.executionPermit,false);
 assert.throws(()=>decide(s,"approved","A++"),/pending/);s=(await applyReport(s,lookup(s,head3,4,"moved-again"),grant,{now})).state;await assert.rejects(applyReport(s,permit(s,head2,2),grant,{now}),/stale/);
 s=act(s,"pm.publish",payload(s,3,head3));s=decide(s,"approved");assert.equal(s.pmReviews[2].decision.grade,"");assert.equal(s.pmReviews[0].decision.outcome,"changes_requested");assert.equal(s.pmReviews[1].decision.outcome,"approved");
 assert.equal(decisionInbox(s,{projects:"all"},new URL("https://example.com/api/decisions")).decisions.length,0);
});
test("usable Showcase requires selected source, exact current head, verified evidence and faithful limitations",async()=>{
 let s=await selected();for(const bad of [{candidate:head2},{appUrl:"javascript:alert(1)"},{appUrl:"",artifactIds:[]},{whatToTest:[]},{artifactIds:["unverified"]},{checks:[{label:"Missing",status:"pending",required:true,evidenceUrl:""}]}])assert.throws(()=>act(s,"pm.publish",payload(s,1,head,bad)));
 const p=payload(s,1,head,{checks:[{label:"Required fixture",status:"skipped",required:true,evidenceUrl:""}],limitations:["Native deferred"]});s=act(s,"pm.publish",p);s=decide(s,"approved","A++");await assert.rejects(applyReport(s,permit(s),grant,{now}),/Required check/);
});
test("scoped reporter publishes question and PM, never owner decision or reader leakage; duplicate report id and source attachment checks",async()=>{
 let s=await selected();const db=new LocalDatabase(":memory:");db.seedLegacy(base());const store=new SqlStore(db);await store.migrate();
 // Exercise actual structured storage and authenticated routes with initial project/source records.
 let legacy=await store.readSnapshot();const mutate=async(type,payload)=>{const a={type,payload},before=await store.readMutation(actionSelectors(a)),next=fixtureAction(before,{...a,revision:before.revision},{now});assert.ok(await store.commit(before,next));return store.readSnapshot()};
 legacy=await mutate("intake.request",{projectId:"atlas",channel:"chat",sourceId:"store-root",text:"Fixture"});let i=legacy.issues[0];legacy=await mutate("issue.approve",{projectId:"atlas",issueId:i.id,draftRevision:1,title:i.title,body:i.body});
 const reportAction=async(input)=>{const before=await store.readMutation(reportSelectors(input,grant)),a=await applyReport(before,input,grant,{now});if(a.state!==before)assert.ok(await store.commit(before,a.state));return a};
 await reportAction(lookup(legacy));legacy=await store.readSnapshot();legacy=await mutate("queue.start",{projectId:"atlas",issueId:i.id,queueRevision:legacy.projects[0].queueControl.revision});
 const bytes=new TextEncoder().encode("Fictional evidence"),a=new AttachmentStore(db),set=await a.prepare({key:"pm-proof",scope:{projectId:"atlas",kind:"pm_showcase",sourceId:i.id+":1"},files:[{name:"proof.txt",mime:"text/plain",size:bytes.length,sha256:await sha256(bytes)}]});await a.chunk({setId:set.id,fileId:set.files[0].id,index:0,base64:Buffer.from(bytes).toString("base64")});await a.finish({setId:set.id,fileId:set.files[0].id});await a.seal({setId:set.id,digest:set.digest});
 const pub={type:"pm.showcase",reportId:"showcase",observedAt:now,...payload(legacy,1,head,{artifactIds:[set.files[0].id]})};const one=await reportAction(pub);assert.equal(one.receipt.approval,false);assert.equal((await reportAction(pub)).receipt.duplicate,true);await assert.rejects(reportAction({...pub,title:"Spoof"}),/reused/);
 const q={type:"question.request",reportId:"question",observedAt:now,projectId:"atlas",id:"fixture-q",title:"Choose Scope",prompt:"## What is needed?\nChoose one option.",responseType:"choice",options:[{id:"a",label:"Safe change"},{id:"b",label:"Keep current"}]};
 await reportAction(q);let snapshot=await store.readSnapshot();assert.equal(snapshot.questions[0].status,"pending");assert.equal(snapshot.pmReviews[0].artifactIds[0],set.files[0].id);
 const w=createWorker({verify:async r=>r.headers.get("x-role")==="owner",reporter:async r=>r.headers.get("x-role")==="agent"?grant:null,decisionReader:async r=>r.headers.get("x-role")==="reader"?{projects:["atlas"]}:null});
 const call=(path,role,body)=>w.fetch(new Request("https://example.com"+path,{method:body?"POST":"GET",headers:{"x-role":role,...body?{"content-type":"application/json"}:{}},body:body?JSON.stringify(body):undefined}),{DB:db});
 const denied={revision:snapshot.revision,type:"pm.decide",payload:{projectId:"atlas",issueId:i.id,id:snapshot.pmReviews[0].id,revision:1,candidate:head,outcome:"approved"}};
 assert.equal((await call("/api/actions","agent",denied)).status,403);assert.equal((await call("/api/report","agent",{...pub,type:"pm.decide",reportId:"spoof"})).status,400);
 assert.equal((await call("/api/attachments/files/"+set.files[0].id,"reader")).status,403);assert.equal((await(await call("/api/decisions","reader")).json()).decisions.length,0);
 snapshot=await mutate("question.respond",{projectId:"atlas",id:"question:fixture-q",optionId:"a",response:"Fictional answer"});assert.equal(snapshot.questions[0].status,"answered");assert.equal(snapshot.pmReviews[0].status,"pending");const qRead=await reportAction({type:"question.observe",projectId:"atlas",id:"question:fixture-q",reportId:"read-q",observedAt:now});assert.equal(qRead.receipt.response.optionId,"a");assert.equal(qRead.receipt.approval,false);await assert.rejects(applyReport(snapshot,{type:"question.observe",projectId:"atlas",id:"question:fixture-q",reportId:"other-q",observedAt:now},{...grant,id:"other-agent"},{now}),/reporter scope/);
 const exact={projectId:"atlas",issueId:i.id,id:snapshot.pmReviews[0].id,revision:1,candidate:head,outcome:"approved",grade:"",notes:""},revision=snapshot.revision;
 const races=await Promise.all([call("/api/v2/actions","owner",{revision,type:"pm.decide",payload:exact}),call("/api/v2/actions","owner",{revision,type:"pm.decide",payload:{...exact,grade:"B+"}})]);assert.deepEqual(races.map(x=>x.status).sort(),[200,409]);snapshot=await store.readSnapshot();assert.ok(["","B+"].includes(snapshot.pmReviews[0].decision.grade));assert.equal(snapshot.pmReviews[0].decision.outcome,"approved");const pmRead=await reportAction({type:"pm.observe",projectId:"atlas",issueId:i.id,id:snapshot.pmReviews[0].id,revision:1,candidate:head,reportId:"read-pm",observedAt:now});assert.equal(pmRead.receipt.feedback.grade,snapshot.pmReviews[0].decision.grade);assert.equal(pmRead.receipt.executionPermit,false);assert.equal(pmRead.receipt.productionAuthorized,false);
 await assert.rejects(store.rollbackSnapshot(),/Cannot downgrade/);db.close();
});

test("exact owner decision binds current selected checkpoint, expires on satisfied CI without fake answer, other questions survive",async()=>{
 let s=await selected();const i=s.issues[0],pid="atlas",wkey="issue:"+i.id,g={...grant,types:[...grant.types,"worker.lifecycle"],workstreams:[wkey],projects:["atlas","forge"]};
 const report=async x=>{const r=await applyReport(s,{observedAt:now,...x},g,{now});s=r.state;return r.receipt;};
 const w={type:"worker.lifecycle",projectId:pid,workstreamId:wkey,taskId:i.id,runId:"run-exact",generation:1,summary:"Fictional CI qualification"};
 await report({...w,op:"start",seq:0,reportId:"start-exact"});
 await report({...w,op:"hold",seq:1,reportId:"hold-exact",checkpointId:"cp",evidenceUrl:"https://example.com/queued",holdReason:"Native CI unavailable",resumeCondition:"Native CI or owner fallback",ownerInputRequired:true});
 assert.equal(presentState(s,now).commandDeck.projectActions[0].ownerDecisionMissing,true);
 const scope={issueId:i.id,draftRevision:1,externalId:"999",candidate:head,batchIssueIds:[i.id],runId:"run-exact",generation:1,checkpointId:"cp",reason:"Choose hardware if CI unavailable"};
 const q={type:"question.request",projectId:pid,id:"ci-hardware",reportId:"q-exact",title:"Fictional fallback",prompt:"Choose a fallback",responseType:"choice",options:[{id:"wait",label:"Wait"},{id:"local",label:"Local"}],scope};
 await assert.rejects(report({...q,scope:{...scope,candidate:head2}}),/exact current/);
 await report(q);assert.equal(presentState(s,now).commandDeck.projectActions[0].ownerDecisionMissing,false);
 await report({...q,projectId:"forge",id:"unrelated",reportId:"unrelated",scope:undefined});
 assert.equal(presentState(s,now).commandDeck.attention.filter(x=>x.kind==="question").length,2);
 const local=act(s,"question.respond",{projectId:pid,id:"question:ci-hardware",optionId:"wait",channel:"voice",sourceId:"synthetic-owner-confirmation"});assert.equal(local.questions.find(x=>x.id==="question:ci-hardware").response.authority,"authenticated-instance-owner");
 assert.throws(()=>act(local,"question.respond",{projectId:pid,id:"question:ci-hardware",optionId:"local"}),/already answered/);
 // Independently observed provider CI succeeded; actual hold-ready report clears
 // only the exact pending question, never records an owner response or lease.
 await report({...w,op:"hold_ready",seq:2,reportId:"ci-ready",checkpointId:"cp",evidenceUrl:"https://example.com/actual-ci-passed"});
 const obsolete=s.questions.find(x=>x.id==="question:ci-hardware");assert.equal(obsolete.status,"obsolete");assert.equal(obsolete.response,undefined);assert.equal(obsolete.resolution.evidenceUrl,"https://example.com/actual-ci-passed");
 assert.equal(s.projects[0].worker.phase,"hold_ready");assert.equal(s.projects[0].worker.leaseExpiresAt,null);assert.equal(presentState(s,now).commandDeck.attention.filter(x=>x.kind==="question").length,1);
 assert.throws(()=>act(s,"question.respond",{projectId:pid,id:obsolete.id,optionId:"local"}),/unavailable/);
 assert.equal((await report({type:"question.observe",projectId:pid,id:obsolete.id,reportId:"inspect-obsolete"})).executionPermit,false);
});

test("PM plain owner view is independently bound without reducing full checks, scope, limitations or old review",async()=>{
 const summary={summary:"See the updated controls.",whatToTest:["Open Canary; expected changed panel."],limitations:["Synthetic data only."]};
 let s=await selected(), original=payload(s,1,head,{ownerSummary:summary});
 s=act(s,"pm.publish",original);let r=s.pmReviews[0];assert.deepEqual(r.ownerSummary,{revision:1,candidate:head,...summary});assert.equal(r.description,original.description);assert.deepEqual(r.changes,original.changes);assert.deepEqual(r.checks,original.checks);assert.deepEqual(r.whatToTest,original.whatToTest);
 s=decide(s,"changes_requested","B","Review further");assert.deepEqual(s.pmReviews[0].decision.ownerSummary,r.ownerSummary);
 s=(await applyReport(s,lookup(s,head2,4,"owner-summary-candidate2"),grant,{now})).state;
 s=act(s,"pm.publish",payload(s,2,head2));assert.equal(s.pmReviews[1].ownerSummary,undefined);assert.deepEqual(s.pmReviews[0].ownerSummary,r.ownerSummary);
 assert.throws(()=>decide(s,"approved","","",{candidate:head}),/exact/i);
});

test("new code-bearing worker cannot publish an owner PM card without its exact agent-owned plan",async()=>{
 let s=await selected(),i=s.issues[0],p=s.projects[0];
 p.worker={taskId:i.id,workstreamId:"issue:"+i.id,runId:"fictional-plan-required",generation:1,reporterId:grant.id,phase:"succeeded",startedAt:now,deliveryPolicyVersion:1,terminal:{outcome:"succeeded",recordedAt:now,observedAt:now,evidenceUrl:"https://example.com/proof",seq:1}};
 assert.throws(()=>act(s,"pm.publish",payload(s)),/plan/i);
});

test("5 MiB PM evidence aggregate counts actual sealed text and raster bytes across sets, survives SQLite and refuses extra feedback",async()=>{
 const limit=5*1024*1024,db=new LocalDatabase(":memory:");db.seedLegacy(base());const store=new SqlStore(db),attachments=new AttachmentStore(db);await store.migrate();
 const mutate=async(type,payload)=>{const a={type,payload},before=await store.readMutation(actionSelectors(a)),next=fixtureAction(before,{...a,revision:before.revision},{now});assert.ok(await store.commit(before,next));return store.readSnapshot()};
 let s=await mutate("intake.request",{projectId:"atlas",channel:"chat",sourceId:"capacity-root",text:"Fixture"});const issue=s.issues[0];s=await mutate("issue.approve",{projectId:"atlas",issueId:issue.id,draftRevision:1,title:issue.title,body:issue.body});
 const input=lookup(s),state=await store.readMutation(reportSelectors(input,grant)),result=await applyReport(state,input,grant,{now});assert.ok(await store.commit(state,result.state));s=await store.readSnapshot();s=await mutate("queue.start",{projectId:"atlas",issueId:issue.id,queueRevision:s.projects[0].queueControl.revision});
 // Use a real known-good repository fixture JPEG instead of an invented manifest.
 const {readFile}=await import("node:fs/promises"),image=await readFile(new URL("./fixtures/fictional-progressive.jpg",import.meta.url));
 const {CHUNK_BYTES}=await import("../core/attachment-validation.mjs");
 async function seal(key,kind,bytes,mime,name){const set=await attachments.prepare({key,scope:{projectId:"atlas",kind,sourceId:issue.id+":1"},files:[{name,mime,size:bytes.length,sha256:await sha256(bytes)}]});const f=set.files[0];for(let n=0;n<f.chunks;n++)await attachments.chunk({setId:set.id,fileId:f.id,index:n,base64:Buffer.from(bytes.subarray(n*CHUNK_BYTES,(n+1)*CHUNK_BYTES)).toString("base64")});await attachments.finish({setId:set.id,fileId:f.id});await attachments.seal({setId:set.id,digest:set.digest});return f.id;}
 const img=await seal("pm-big-image","pm_showcase",image,"image/jpeg","actual.jpg"),raw=Buffer.alloc(limit-image.length,97),txt=await seal("pm-big-text","pm_showcase",raw,"text/plain","exact.txt"),extra=await seal("pm-extra","pm_showcase",Buffer.from("b"),"text/plain","extra.txt");
 const feedback=await seal("pm-extra-feedback","pm_feedback",Buffer.from("x"),"text/plain","feedback.txt");
 let full=await store.readSnapshot();assert.throws(()=>act(full,"pm.publish",payload(full,1,head,{artifactIds:[img,txt,extra]})),/5 MiB/);
 const action={type:"pm.publish",payload:payload(full,1,head,{artifactIds:[img,txt]})},before=await store.readMutation(actionSelectors(action)),after=fixtureAction(before,{...action,revision:before.revision},{now});assert.ok(await store.commit(before,after));
 full=await store.readSnapshot();const pm=full.pmReviews[0];assert.equal(pm.evidenceBudget.totalBytes,limit);assert.ok(Buffer.byteLength(JSON.stringify(pm))<65536);assert.deepEqual(Buffer.from((await attachments.readArtifact(txt)).bytes),raw);assert.deepEqual(Buffer.from((await attachments.readArtifact(img)).bytes),image);
 assert.throws(()=>decide(full,"changes_requested","","",{artifactIds:[feedback]}),/5 MiB/);assert.equal((await store.readSnapshot()).pmReviews[0].status,"pending");const approved=await mutate("pm.decide",{projectId:"atlas",issueId:issue.id,id:pm.id,revision:1,candidate:head,outcome:"approved",grade:"",notes:"",artifactIds:[]});assert.equal(approved.pmReviews[0].status,"approved");assert.equal(approved.pmReviews[0].evidenceBudget.totalBytes,limit);db.close();
});
