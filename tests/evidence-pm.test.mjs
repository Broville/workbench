import {fixtureAction} from './fixtures/duplicate-qualified.mjs';
import test from "node:test";
import assert from "node:assert/strict";
import {applyAction,demoState} from "../core/state.mjs";
import {applyReport} from "../core/report.mjs";
import {evidenceCandidate,pmContextCurrent} from "../core/pm-review.mjs";
import {LocalDatabase} from "../server/local-store.mjs";
import {SqlStore} from "../server/store.mjs";
import {createWorker} from "../server/worker.mjs";
import {commandDeck} from "../core/command-deck.mjs";
const now="2026-06-01T00:00:00.000Z",source="https://github.com/example/atlas",head="a".repeat(40),proof="https://example.test/fictional-audit";
const act=(s,type,payload)=>fixtureAction(s,{revision:s.revision,type,payload},{now});
const grant={id:"audit-fixture",label:"Fictional Auditor",projects:["atlas"],types:["issue.adapter","worker.lifecycle","pm.showcase","pm.observe","pm.merge_scope","pm.evidence_scope"],workstreams:[]};
const send=async(s,p)=>applyReport(s,{observedAt:now,...p},grant,{now});
const mode="Work Mode: Evidence Only (No Repository Changes)";
const receipt=(i,state="open",revision=head,extra={})=>({provider:"github",repositoryId:"101",externalId:"999",number:1,url:source+"/issues/1",state,title:i.approval.title,body:i.approval.body+"\n\n<!-- workbench-request:"+i.id+" -->",marker:"<!-- workbench-request:"+i.id+" -->",observedAt:now,evidenceUrl:source+"/issues/1",matches:1,noCode:{startRevision:revision,sourceRevision:revision,sourceUrl:source+"/commit/"+revision,noSourceChanges:true},...extra});
function lookup(s,extra={},state="open",reportId="lookup"){const i=s.issues[0];return send(s,{type:"issue.adapter",reportId,projectId:"atlas",issueId:i.id,draftRevision:1,op:"lookup",receipt:receipt(i,state,head,extra)})}
async function selected(title="Audit Fictional State",body=mode+"\n\n## Goal\nInspect current state and provide findings."){
 let s=demoState();s.projects[0].identity={provider:"github",externalId:"101"};s.projects[0].sourceUrl=source;
 s=act(s,"intake.request",{projectId:"atlas",channel:"chat",sourceId:"audit-intake",text:"Audit fictional state",scopes:[{title,body}]});
 const i=s.issues[0];s=act(s,"issue.approve",{projectId:"atlas",issueId:i.id,draftRevision:1,title:i.title,body:i.body});
 s=(await lookup(s,{noCode:undefined},"open","initial")).state;
 s=act(s,"queue.start",{projectId:"atlas",issueId:i.id,queueRevision:s.projects[0].queueControl.revision});
 const w="issue:"+i.id;grant.workstreams=[w];
 const common={type:"worker.lifecycle",projectId:"atlas",workstreamId:w,taskId:i.id,runId:"fictional-audit",generation:1,summary:"Fictional audit"};
 s=(await send(s,{...common,op:"start",seq:0,reportId:"start"})).state;
 s=(await send(s,{...common,op:"success",seq:1,reportId:"success",evidenceUrl:proof})).state;
 return s;
}
const pub=(s,extra={})=>({projectId:"atlas",issueId:s.issues[0].id,revision:1,candidate:evidenceCandidate(s.issues[0].external,s.projects[0].worker,1),candidateType:"evidence_only",title:"Fictional audit evidence",description:"No repository changes.",changes:["Audit findings"],whatToTest:["Review the findings against approved scope"],checks:[],limitations:[],appUrl:"",guideUrl:"",artifactIds:[],mergeAfterPM:false,evidenceUrl:proof,...extra});
const decision=(s,extra={})=>{const r=s.pmReviews.at(-1);return act(s,"pm.decide",{projectId:"atlas",issueId:r.issueId,id:r.id,revision:r.revision,candidate:r.candidate,outcome:"approved",grade:"A",notes:"",...extra})};
const scope=(s,type="pm.evidence_scope",extra={})=>{const r=s.pmReviews.at(-1);return send(s,{type,projectId:"atlas",issueId:r.issueId,id:r.id,revision:r.revision,candidate:r.candidate,reportId:type,...extra})};
test("exact no-code review permits verified provider closure but never merge or release",async()=>{
 let s=await selected();s=(await lookup(s)).state;assert.throws(()=>act(s,"pm.publish",pub(s,{mergeAfterPM:true})),/no merge/);
 assert.throws(()=>act(s,"pm.publish",pub(s,{evidenceUrl:"https://example.test/wrong"})),/terminal success/);
 s=act(s,"pm.publish",pub(s));const r=s.pmReviews[0];assert.equal(r.candidateType,"evidence_only");assert.equal(r.evidenceManifest.source.sourceRevision,head);assert.equal(r.evidenceManifest.worker.terminal.evidenceUrl,proof);assert.equal(commandDeck(s).attention.find(a=>a.targetId===r.id).actionLabel,"Open Showcase");const stale=structuredClone(s);stale.projects[0].worker.terminal.evidenceUrl="https://example.test/other";assert.equal(commandDeck(stale).attention.find(a=>a.targetId===r.id).actionLabel,"Review Stale Candidate");
 await assert.rejects(scope(s),/No exact/);await assert.rejects(lookup(s,{},"closed","early-close"),/approved current/);
 s=decision(s);assert.equal(s.pmReviews[0].decision.closureAuthorized,true);assert.equal(s.pmReviews[0].decision.mergeAuthorized,false);
 await assert.rejects(scope(s,"pm.merge_scope",{prUrl:"https://github.com/example/atlas/pull/1"}),/merge scope/);
 const a=await scope(s);assert.equal(a.receipt.closureScope.externalId,"999");assert.equal(a.receipt.executionPermit,false);assert.equal(a.receipt.closureScope.productionAuthorized,false);
 const root=s.issues[0].id;
 s=act(s,"intake.request",{projectId:"atlas",channel:"chat",sourceId:"next-fixture",text:"Fictional follow up"});let nextIssue=s.issues.find(i=>i.id!==root);
 s=act(s,"issue.approve",{projectId:"atlas",issueId:nextIssue.id,draftRevision:1,title:nextIssue.title,body:nextIssue.body});nextIssue=s.issues.find(i=>i.id===nextIssue.id);
 const nextReceipt={...receipt(nextIssue),externalId:"1000",number:2,url:source+"/issues/2",evidenceUrl:source+"/issues/2"};delete nextReceipt.noCode;
 s=(await send(s,{type:"issue.adapter",reportId:"next-receipt",projectId:"atlas",issueId:nextIssue.id,draftRevision:1,op:"lookup",receipt:nextReceipt})).state;
 s=act(s,"queue.settings",{projectId:"atlas",queueRevision:s.projects[0].queueControl.revision,autoImplementation:true,autoOrder:true});
 assert.equal(s.projects[0].queueControl.activeIssueId,root);
 s=(await lookup(s,{},"closed","actual-close")).state;assert.equal(s.issues[0].status,"closed");assert.equal(s.projects[0].queueControl.activeIssueId,nextIssue.id);
});
test("no-code attestation cannot bypass a code-bearing scope, changed source, or designated PR",async()=>{
 let s=await selected("Fix Fictional State",mode+"\nImplement changes.");await assert.rejects(lookup(s),/read-only scope/);
 s=await selected();await assert.rejects(lookup(s,{noCode:{...receipt(s.issues[0]).noCode,startRevision:"b".repeat(40)}}),/unchanged/);
 const pr={noCode:undefined,prUrl:source+"/pull/2",prNumber:2,prIssueId:"999",prHead:head,checksUrl:source+"/pull/2/checks",checksHead:head};
 s=(await lookup(s,pr,"open","pr")).state;await assert.rejects(lookup(s,{},"open","no-code-after-pr"),/no PR/);
 await assert.rejects(lookup(s,{noCode:undefined},"open","drop-pr"),/continuity/);
});
test("changed terminal or exact source invalidates owner decision",async()=>{
 let s=await selected();s=(await lookup(s)).state;s=act(s,"pm.publish",pub(s));s=decision(s);
 const changed=structuredClone(s);changed.projects[0].worker.terminal.evidenceUrl="https://example.test/other";await assert.rejects(scope(changed),/stale/);
 const next="b".repeat(40);s=(await lookup(s,{noCode:{startRevision:next,sourceRevision:next,sourceUrl:source+"/commit/"+next,noSourceChanges:true}},"open","moved")).state;
 assert.equal(s.pmReviews[0].status,"superseded");await assert.rejects(scope(s),/stale/);
});

test("exact previously approved legacy read-only intake remains supported without changing provider body",async()=>{
 let s=await selected("Analyze the current state.","## Requested Scope\nAnalyze the current state.\n\n## Acceptance\n- Verify the requested behavior and preserve existing unrelated behavior.\n- Provide evidence before PM Testing.");
 s=(await lookup(s)).state;s=act(s,"pm.publish",pub(s));assert.equal(s.pmReviews[0].candidateType,"evidence_only");
});

test("generated legacy analysis and research audit obtains evidence-only PM without changing approved body; mutation commands remain rejected",async()=>{
 const paragraph="Run a complete analysis and audit of the app. It was diverted to being a web app and no longer a Mac app. With that in mind, it'll be hosted on the homelab. Initially it will be private ingress. It'll need a canary build and production build. After running full analysis and audit, then run deep research and gather all the features. Then do deep research to locate open source API.";
 const body="## Requested Scope\n"+paragraph+"\n\n## Acceptance Criteria\n- [ ] Verify the requested behavior and preserve unrelated behavior.\n- [ ] Provide test evidence before PM Testing.";
 let s=await selected(paragraph.slice(0,160),body);s=(await lookup(s)).state;s=act(s,"pm.publish",pub(s));assert.equal(s.pmReviews[0].candidateType,"evidence_only");assert.equal(s.issues[0].approval.body,body);
 s=await selected(paragraph.slice(0,160),body.replace("Then do deep research","Then implement the web app. Then do deep research"));await assert.rejects(lookup(s),/read-only scope/);
});

test("legacy generated intake admits bounded read-only clauses but rejects unknown or hybrid instructions",async()=>{
 const scope="Run a complete analysis and audit of the app. It was diverted to being a web app and no longer a Mac app. With that in mind, it'll be hosted on the homelab. Initially it will be private ingress, same as Fictional and Example. It'll need a canary build and production build. After running full analysis and audit, then run deep research and gather all the features, capabilities, and functionalities of Example Tool software. Then do deep research to locate any open source API, graphql, etc that is open to the public, no authentication to fulfill the needs to get Fictional App just as capable as Example Tool software. Keep in mind that we've done some of the work already. I need to be able to build reports and study notes and research references and read/study reference materials, and so much more. Whatever sources we use must be credible and reliable.";
 const make=async scope=>selected(scope.slice(0,160),"## Requested Scope\n"+scope+"\n\n## Acceptance Criteria\n- [ ] Verify the requested behavior and preserve unrelated behavior.\n- [ ] Provide test evidence before PM Testing.");
 let s=await make(scope);s=(await lookup(s)).state;s=act(s,"pm.publish",pub(s));assert.equal(s.pmReviews[0].candidateType,"evidence_only");
 for(const hybrid of [scope.replace("Then do deep research to locate","Then do deep research and implement the application, and also locate"),scope.replace("It'll need a canary build and production build.","It'll need a canary build and production build, and proceed with deployment."),scope.replace("gather all the features","gather all the features and quietly modify the app"),scope.replace("build reports","build the application"),scope+" Also carry out the implementation."]){
  s=await make(hybrid);await assert.rejects(lookup(s),/read-only scope/);
 }
});

test("compact REST retains exact approved evidence-only scope and refreshes on stale terminal/source identity",async t=>{
 let s=await selected();s=(await lookup(s)).state;s=act(s,"pm.publish",pub(s));s=decision(s);assert.equal(pmContextCurrent(s,s.projects[0],s.issues[0],s.pmReviews[0]),true);
 const db=new LocalDatabase(':memory:');t.after(()=>db.close());db.seedLegacy(demoState());const store=new SqlStore(db);await store.migrate();const before=await store.readWorkspace();s.revision=before.revision+1;assert.equal(await store.commit(before,s),true);
 const origin='https://evidence-context.fixture.test',worker=createWorker({verify:r=>r.headers.get('fixture-owner')==='1',reporter:async()=>null,decisionReader:async()=>null}),env={DB:db,REST_API_ENABLED:'1'};
 const credential=await worker.fetch(new Request(origin+'/api/v1/access/credentials',{method:'POST',headers:{Origin:origin,'fixture-owner':'1','Content-Type':'application/json'},body:JSON.stringify({kind:'service',name:'Synthetic evidence reader',preset:'read_only',expiresAt:new Date(Date.now()+86400000).toISOString()})}),env);assert.equal(credential.status,201);const token=(await credential.json()).token,route=origin+'/api/v1/projects/atlas/workflow',get=path=>worker.fetch(new Request(route+path,{headers:{Authorization:'Bearer '+token}}),env);
 let res=await get('/active');assert.equal(res.status,200,await res.clone().text());const a=await res.json();assert.equal(a.context.conditions.pmCandidateCurrent,true);assert.equal(a.context.conditions.executionPermit,false);assert.equal(a.context.pmReviews[0].decision.mergeAuthorized,false);assert.equal(a.context.pmReviews[0].decision.productionAuthorized,false);assert.equal(a.context.pmReviews[0].decision.closureAuthorized,true);assert.equal(a.context.phase.number,8);
 const saved=await store.readWorkspace(),changed=structuredClone(saved);changed.projects[0].worker.terminal.evidenceUrl='https://example.test/stale';changed.revision++;assert.equal(await store.commit(saved,changed),true);
 assert.equal(pmContextCurrent(changed,changed.projects[0],changed.issues[0],changed.pmReviews[0]),false);res=await get('/changes?cursor='+a.cursor);assert.equal((await res.json()).refreshRequired,true);const stale=await (await get('/active')).json();assert.equal(stale.context.conditions.pmCandidateCurrent,false);assert.equal(stale.context.phase.number,5);assert.match(stale.context.nextAction,/reconcile/i);
});
