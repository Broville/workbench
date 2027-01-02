import {ensureRestSchema} from '../../server/rest-identity.mjs';
// Only an explicitly configured disposable Site may seed/reset. Never infer from URL.
import {SqlStore,reportSelectors} from "../../server/store.mjs";
import {AttachmentStore} from "../../server/attachments.mjs";
import {sha256} from "../../core/attachment-validation.mjs";
import {defaultCIPolicy} from "../../core/ci-policy.mjs";
import {applyAction,APIError} from "../../core/state.mjs";
import {applyReport} from "../../core/report.mjs";
import {evidenceCandidate} from "../../core/pm-review.mjs";
const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
const fail=(m,s=409)=>{throw new APIError(m,s)};
const privateTables=["workbench_records","workbench_pipeline_records","workbench_attachment_records","workbench_structured_review_records","workbench_guide_records","workbench_workshop_records","workbench_upload_sets","workbench_upload_chunks","workbench_upload_verified","workbench_review_ids","workbench_meta","workbench_state"];
// Distinct authored small PNGs, verified by the same production upload processor.
const PNGS=["iVBORw0KGgoAAAANSUhEUgAAACAAAAAYCAIAAAAUMWhjAAAAJElEQVR4nGMwTZ9OU8QwasGoBaMWjFowasGoBaMWjFowNCwAAIRtmS6yh4zQAAAAAElFTkSuQmCC", "iVBORw0KGgoAAAANSUhEUgAAACAAAAAYCAIAAAAUMWhjAAAAJElEQVR4nGOIaEmlKWIYtWDUglELRi0YtWDUglELRi0YGhYAAIatwy4CmmgXAAAAAElFTkSuQmCC"];
async function fixture(db,sourceCommit){
 const store=new SqlStore(db),a=new AttachmentStore(db);let state=await store.readSnapshot(),counter=0,seedBatch=null;const uuid=()=>("canary-"+String(++counter).padStart(5,"0"));
 // A claimed disposable seed has a single writer. Reuse its complete verified
 // snapshot for deterministic reducer steps instead of rereading D1 for each action.
 // Each commit still uses the canonical revision guard; private uploads independently
 // seal their actual bytes, then refresh the snapshot before binding them.
 async function act(type,payload){const before=state,next=applyAction(before,{type,payload,revision:before.revision},{uuid});if(next!==before&&!seedBatch&&!await store.commit(before,next))fail("Synthetic fixture conflict");state=next;return state}
 // A deterministic seed is not interactive user state: commit a small group of
 // fully reduced synthetic records together while retaining every event, receipt,
 // and per-project queue/worker revision. This keeps D1 subrequests bounded.
 async function group(fn){if(seedBatch)fail("Nested synthetic seed batch");seedBatch=state;try{await fn();for(const n of state.captures??[])if((n.noteStatus??"active")==="active"&&!n.scope){n.noteStatus="archived";n.noteArchiveReason="legacy-unbound";n.noteArchivedAt=new Date().toISOString();n.noteRevision=(n.noteRevision??0)+1;}const before=seedBatch;state={...state,revision:before.revision+1};if(!await store.commit(before,state))fail("Synthetic grouped fixture conflict");}finally{seedBatch=null;}}
 const ids={};let root;
 await group(async()=>{
 for(const [name,status,provider] of [["Needs Review","active","local"],["Waiting","active","local"],["Working","active","local"],["On Hold","active","local"],["Verification Pending","active","local"],["Completed","active","local"],["PM Testing","active","local"],["Shelved","active","local"],["Provider Adoption","active","github"],["Related Batch","active","github"],["Evidence Only","active","github"],["Retirement","active","github"],["Release Provenance","active","github"],["Delivery Evidence","active","github"]]){
  const v=await act("project.create",{name:"Fictional "+name,description:"Synthetic disposable Canary data only",identity:{provider,externalId:provider==="github"?(name==="Related Batch"?"999999999999998":name==="Evidence Only"?"999999999999997":name==="Retirement"?"999999999999996":name==="Release Provenance"?"999999999999995":name==="Delivery Evidence"?"999999999999994":"999999999999999"):"canary-"+name.toLowerCase().replaceAll(" ","-")},sourceUrl:provider==="github"?"https://github.com/example/fictional-"+(name==="Related Batch"?"batch":name==="Evidence Only"?"evidence":name==="Retirement"?"retirement":name==="Release Provenance"?"release":name==="Delivery Evidence"?"delivery":"adoption"):""});ids[name]=v.projects.find(p=>p.name==="Fictional "+name).id;
  // Existing seeded historical delivery examples intentionally exercise the legacy contract. No real provider operations during disposable seeding.
  const example=v.projects.find(p=>p.id===ids[name]);if(provider==="github")example.workflowTeam={version:1,id:"team:"+example.id,legacyDemo:true};
 }
  await act("project.shelf",{id:ids.Shelved});
  const p=defaultCIPolicy();p.standardLinux.priority="local";p.compatibility.macos.required=true;p.compatibility.macos.local=false;p.compatibility.windows.required=true;p.compatibility.windows.github=false;p.compatibility.windows.local=false;
  await act("ci.configure",{projectId:ids["On Hold"],policyRevision:0,standardLinux:p.standardLinux,compatibility:p.compatibility});
 root=ids["Needs Review"];
 await act("intake.request",{projectId:root,channel:"workbench",sourceId:"fixture-rich",text:"# Review Fictional Layout\n\n## Summary\nReview the fictional layout.\n\n## What To Test\n- Confirm the spacing and buttons behave as described.\n\n## Technical Details\nA synthetic draft with full exact technical structure.\n\n## Acceptance Criteria\n- [ ] Confirm spacing.\n- [ ] Confirm buttons."});
  await act("capture.create",{sourceId:"fixture-note",projectId:null,text:"Fictional note for independent capture testing",channel:"workbench"});
  await act("capture.create",{sourceId:"fixture-archive-note",projectId:root,text:"Fictional archived note for restore testing",channel:"workbench"});
  await act("capture.archive",{id:"note:fixture-archive-note",noteRevision:0});
  await act("capture.create",{sourceId:"fixture-delete-note",projectId:null,text:"Fictional disposable note for delete confirmation",channel:"workbench"});
 });
 const now=new Date().toISOString(),grant={id:"fictional-canary",label:"Synthetic Canary Fixture",projects:Object.values(ids),types:["worker.lifecycle","question.request","pm.showcase","issue.adapter","issue.duplicate_check","issue.adopt","adapter.observe","guide.inventory","guide.link","workshop.claim","workshop.reply","workshop.generation_claim","workshop.generated","release.record","ci.observe"],workstreams:[]};
 async function report(payload,when=now,scopeGrant=grant){const p={observedAt:when,...payload},before=state,r=await applyReport(before,p,scopeGrant,{now:when,uuid,retainedHistoryFixture:true});if(r.state!==before&&!seedBatch&&!await store.commit(before,r.state))fail("Synthetic report conflict");state=r.state}
 for(const names of [["On Hold","Verification Pending"],["Working","Completed","PM Testing"]])await group(async()=>{for(const name of names){
  await act("intake.request",{projectId:ids[name],channel:"workbench",sourceId:"fixture-"+name.replaceAll(" ","-"),text:"Fictional exact candidate"});const i=state.issues.find(x=>x.projectId===ids[name]);
  state=await act("issue.approve",{projectId:ids[name],issueId:i.id,draftRevision:i.draftRevision,title:i.title,body:i.body});const p=state.projects.find(p=>p.id===ids[name]),w=state.workstreams.find(w=>w.id===p.queueControl.activeWorkstreamId);grant.workstreams.push(w.id);
  const observed=name==="Verification Pending"?new Date(Date.parse(now)-600000).toISOString():now,common={type:"worker.lifecycle",projectId:ids[name],workstreamId:w.id,taskId:i.id,runId:"canary-run-"+i.id,generation:1,summary:"Synthetic fixture only"};
  await report({...common,reportId:"seed-start-"+i.id,op:"start",seq:0},observed);
   if(name==="Working"){
   // Only a disposable historical fixture; the new owner action cannot create workstreams.
   const previous=structuredClone(state),orphan={id:"fictional-canary-orphan",projectId:p.id,title:"Fictional Manual Duplicate",status:"running",nextStep:"Old owner note",updatedAt:now,evidenceUrl:"",reportSource:"owner-report"};
   previous.workstreams.push(orphan);previous.events.push({id:uuid(),projectId:p.id,type:"workstream.create",entityId:orphan.id,title:orphan.title,status:"queued",summary:"Queued: "+orphan.title,createdAt:now,evidenceUrl:""});previous.revision++;state=previous;
  }
 if(name==="On Hold"){
   const question=(id,checkpoint,title)=>({type:"question.request",reportId:id,projectId:ids[name],id,title,prompt:"Fictional qualification fallback. No actual hardware or provider action.",responseType:"choice",options:[{id:"wait",label:"Wait For Hosted CI"},{id:"fallback",label:"Use Fictional Alternate"}],scope:{issueId:i.id,draftRevision:1,externalId:state.issues.find(x=>x.id===i.id).external.externalId,candidate:null,batchIssueIds:[i.id],runId:common.runId,generation:1,checkpointId:checkpoint,reason:"Synthetic native qualification choice"}});
   await report({...common,reportId:"seed-hold-"+i.id,op:"hold",seq:1,checkpointId:"canary-checkpoint",evidenceUrl:"https://example.test/fixture",holdReason:"Awaiting synthetic hosted CI",resumeCondition:"Synthetic CI success or explicit alternate",ownerInputRequired:true});
   await report(question("canary-obsolete-ci","canary-checkpoint","Fictional CI Choice — No Longer Required"));
   await report({...common,reportId:"seed-ci-ready",op:"hold_ready",seq:2,checkpointId:"canary-checkpoint",evidenceUrl:"https://example.test/fictional-ci-passed"});
   await report({...common,reportId:"seed-ci-resume",op:"hold_resume",seq:3,checkpointId:"canary-checkpoint",evidenceUrl:"https://example.test/fictional-ci-passed"});
   await report({...common,reportId:"seed-second-hold",op:"hold",seq:4,checkpointId:"canary-second-checkpoint",evidenceUrl:"https://example.test/fixture",holdReason:"Synthetic resource unavailable",resumeCondition:"Owner chooses fictional fallback",ownerInputRequired:true});
   await report(question("canary-current-decision","canary-second-checkpoint","Choose Fictional Qualification Fallback"));
  }
  if(["Completed","PM Testing"].includes(name)){
   await report({...common,reportId:"seed-done-"+i.id,op:"success",seq:1,evidenceUrl:"https://example.test/fixture"});
   await report({type:"pm.showcase",reportId:"seed-pm-"+i.id,projectId:ids[name],issueId:i.id,revision:1,candidate:"fixture-"+i.id,title:"Fictional PM Showcase",ownerSummary:{summary:"Review the updated fictional panel.",whatToTest:["Open the sample; the panel should appear.","Check the fictional content; no live workspace data should change."],limitations:["Synthetic data only."]},description:"Synthetic exact candidate technical source and test details; no real provider.",changes:["Synthetic UI change"],whatToTest:["Check fixture content"],checks:[{label:"Synthetic fixture",status:"passed",required:true,evidenceUrl:"https://example.test/fixture"}],limitations:[],appUrl:"https://example.test/fixture",guideUrl:"",evidenceUrl:"https://example.test/fixture",artifactIds:[],mergeAfterPM:false});
   if(name==="Completed"){const r=state.pmReviews.find(r=>r.issueId===i.id);state=await act("pm.decide",{projectId:ids[name],issueId:i.id,id:r.id,revision:1,candidate:r.candidate,outcome:"approved",grade:"",notes:"Fictional approval",artifactIds:[]});const q=state.projects.find(p=>p.id===ids[name]).queueControl;await act("issue.local_close",{projectId:ids[name],issueId:i.id,queueRevision:q.revision});}
  }
 }});
 // Fictional verified provider receipt shapes only: zero external calls or create permits.
 let providerNumber=100;
 async function existingScope(name,description,scopes){
  const pid=ids[name],number=++providerNumber,qualifyNew=number===101,legacyMarker="<!-- workbench-request:fixture-provider-"+number+" -->",s=await act("intake.request",{projectId:pid,channel:"workbench",sourceId:"fixture-provider-"+number,text:description,...scopes?{scopes}:{},...qualifyNew?{}:{legacyMarker}}),i=s.issues.find(x=>x.requestId==="workbench:fixture-provider-"+number);
  const project=s.projects.find(v=>v.id===pid);if(qualifyNew)await report({type:"issue.duplicate_check",reportId:"fixture-duplicate-check-"+providerNumber,projectId:pid,issueId:i.id,draftRevision:1,stage:"draft",record:{repositoryId:project.identity.externalId,sourceUrl:project.sourceUrl,title:i.title,body:i.body,outcome:"distinct",reason:"Synthetic fictional provider inventory, no external execution",coverage:{openIssuesComplete:true,relatedClosedExamined:true,openPRLinksChecked:true,workbenchQueueChecked:true,query:"Fictional fixture",issuesExamined:0},candidates:[],evidenceUrl:project.sourceUrl+"/issues"}});
  const approved=await act("issue.approve",{projectId:pid,issueId:i.id,draftRevision:1,title:i.title,body:i.body}),x=approved.issues.find(v=>v.id===i.id),p=approved.projects.find(v=>v.id===pid),marker=qualifyNew?"<!-- workbench-request:"+x.id+" -->":legacyMarker,url=p.sourceUrl+"/issues/"+number;
  await report({type:"issue.adapter",reportId:"fixture-provider-receipt-"+number,projectId:pid,issueId:x.id,op:"lookup",draftRevision:1,receipt:{provider:"github",repositoryId:p.identity.externalId,externalId:"999999999"+number,number,url,state:"open",title:x.approval.title,body:x.approval.body+"\n\n"+marker,marker,matches:1,observedAt:now,evidenceUrl:url}});
  return {pid,issueId:x.id};
 }
 await group(async()=>{
  const guideProject=state.projects.find(x=>x.id===ids["On Hold"]);await report({type:"guide.inventory",reportId:"seed-guide-"+guideProject.id,projectId:guideProject.id,expectedRevision:0,record:{key:"fictional-inventory-"+guideProject.id,identity:guideProject.identity,environments:[{name:"Production",status:"observed",buildId:"fictional-production-2",reason:"Synthetic current environment",evidenceUrl:"https://example.test/fictional-production"},{name:"Canary",status:"unavailable",reason:"Fictional Canary temporarily unavailable",evidenceUrl:"https://example.test/fictional-canary"}]}});
  const existing=state.projects.find(x=>x.id===ids["Waiting"]),absent=state.projects.find(x=>x.id===ids["Needs Review"]);
  await report({type:"guide.link",reportId:"fictional-existing-guide",projectId:existing.id,expectedRevision:0,record:{identity:existing.identity,sourceUrl:existing.sourceUrl,status:"exists",url:"https://example.test/fictional-guide",access:"owner_verified",reason:"Fictional existing canonical Guide; historical only",evidenceUrl:"https://example.test/fictional-guide-proof",coverage:[{environment:"Production",release:"0.1.0",source:"fictional-source",status:"historical",evidenceUrl:"https://example.test/fictional-guide-proof"}]}});
  const newGuide="https://fictional-public-guide.example.test/";
  await report({type:"guide.link",reportId:"seed-guide-move-proposal",projectId:existing.id,expectedRevision:1,migrationFrom:"https://example.test/fictional-guide",record:{identity:existing.identity,sourceUrl:existing.sourceUrl,status:"exists",url:newGuide,access:"public_verified",reason:"Fictional canonical move only; prior private archive remains unchanged",evidenceUrl:newGuide,coverage:[{environment:"Production",release:"Fictional 1.0",source:"a".repeat(40),tree:"b".repeat(40),status:"current",deploymentId:"fictional-guide-app-release",guideRevision:"1.0",guideDigest:"c".repeat(64),evidenceUrl:newGuide}]}});
  await report({type:"guide.link",reportId:"fictional-absent-guide",projectId:absent.id,expectedRevision:0,record:{identity:absent.identity,sourceUrl:absent.sourceUrl,status:"absent",reason:"Synthetic existing inventory independently confirmed absent",evidenceUrl:"https://example.test/fictional-absent-proof"}});
  await existingScope("Related Batch","Fictional batch root");await existingScope("Related Batch","Fictional compatible follow-up A");await existingScope("Related Batch","Fictional compatible follow-up B");});

 let audit,auditState,auditIssue,auditProject;const auditEvidence="https://example.test/fictional-audit";
 await group(async()=>{audit=await existingScope("Evidence Only","Fictional audit",[{title:"Audit Fictional Workspace",body:"Work Mode: Evidence Only (No Repository Changes)\n\n## Goal\nInspect the fictional workspace and review findings."}]);
 await existingScope("Evidence Only","Fictional follow-up");
 auditState=state;auditIssue=auditState.issues.find(i=>i.id===audit.issueId);auditProject=auditState.projects.find(p=>p.id===audit.pid);
 const auditWork={type:"worker.lifecycle",projectId:audit.pid,workstreamId:"issue:"+audit.issueId,taskId:audit.issueId,runId:"canary-audit-"+audit.issueId,generation:1,summary:"Synthetic no-code audit"};
 grant.workstreams.push(auditWork.workstreamId);
 await report({...auditWork,reportId:"seed-audit-start",op:"start",seq:0});
 await report({...auditWork,reportId:"seed-audit-success",op:"success",seq:1,evidenceUrl:auditEvidence});
 const source="a".repeat(40),marker=auditIssue.legacyMarker??"<!-- workbench-request:"+auditIssue.id+" -->";
 await report({type:"issue.adapter",reportId:"seed-audit-source",projectId:audit.pid,issueId:audit.issueId,op:"lookup",draftRevision:1,receipt:{provider:"github",repositoryId:auditProject.identity.externalId,externalId:auditIssue.external.externalId,number:auditIssue.external.number,url:auditIssue.external.url,state:"open",title:auditIssue.approval.title,body:auditIssue.approval.body+"\n\n"+marker,marker,matches:1,observedAt:now,evidenceUrl:auditIssue.external.url,noCode:{startRevision:source,sourceRevision:source,sourceUrl:auditProject.sourceUrl+"/commit/"+source,noSourceChanges:true}}});
 auditState=state;auditIssue=auditState.issues.find(i=>i.id===audit.issueId);auditProject=auditState.projects.find(p=>p.id===audit.pid);
 // Existing synthetic adapter configuration and observations are retained, but
 // there is no owner-facing editor for this legacy, optional reporting contract.
 await act("adapter.configure",{projectId:audit.pid,kinds:["issue","checks"],intervalMinutes:60,deploymentEnvironments:[]});
 await report({type:"adapter.observe",reportId:"canary-retained-issue-evidence",projectId:audit.pid,record:{kind:"issue",status:"verified",sourceRevision:auditIssue.external.externalId,evidenceUrl:auditIssue.external.url,reason:"Fictional existing verified issue receipt"}});});

 const auditBytes=new TextEncoder().encode("Fictional audit findings: existing queue remains intact. No repository changes. Sample only.");
 const auditSet=await a.prepare({key:"canary-audit-evidence",scope:{projectId:audit.pid,kind:"pm_showcase",sourceId:audit.issueId+":1"},files:[{name:"Fictional-Audit-Findings.txt",mime:"text/plain",size:auditBytes.length,sha256:await sha256(auditBytes)}]});
 await a.chunk({setId:auditSet.id,fileId:auditSet.files[0].id,index:0,base64:btoa(String.fromCharCode(...auditBytes))});await a.finish({setId:auditSet.id,fileId:auditSet.files[0].id});const auditSeal=await a.seal({setId:auditSet.id,digest:auditSet.digest});state=await store.readSnapshot();
 await group(async()=>{await report({type:"pm.showcase",reportId:"seed-audit-pm",projectId:audit.pid,issueId:audit.issueId,revision:1,candidate:evidenceCandidate(auditIssue.external,auditProject.worker,1),candidateType:"evidence_only",title:"Fictional Evidence-Only Audit",description:"Synthetic audit; no source changes, PR or deployment.",changes:["Recorded fictional findings."],whatToTest:["Open or download Fictional Audit Findings and compare the stated scope."],checks:[],limitations:[],appUrl:"",guideUrl:"",artifactIds:auditSeal.files.map(f=>f.id),mergeAfterPM:false,evidenceUrl:auditEvidence});
 await existingScope("Provider Adoption","Fictional untouched automatic root");
 const adoptionId=ids["Provider Adoption"],aState=await act("issue.adopt_request",{projectId:adoptionId,number:199,handoffUrl:"https://example.test/stopped-fictional-work",handoffNote:"Synthetic receipt-only handoff; no actual external task.",confirmStopped:true}),adopt=aState.issues.find(i=>i.projectId===adoptionId&&i.status==="adoption_pending"),ap=aState.projects.find(p=>p.id===adoptionId),u=ap.sourceUrl+"/issues/199";
 await report({type:"issue.adopt",projectId:adoptionId,issueId:adopt.id,reportId:"fixture-adoption-receipt",receipt:{provider:"github",repositoryId:ap.identity.externalId,externalId:"999999999199",number:199,url:u,state:"open",title:"Fictional Existing Adopted Issue",body:"Synthetic existing receipt only.",marker:null,matches:1,observedAt:now,evidenceUrl:u}});
 const prepared=state.issues.find(i=>i.id===adopt.id);await act("issue.approve",{projectId:adoptionId,issueId:prepared.id,draftRevision:prepared.draftRevision,title:prepared.title,body:prepared.body,confirmHandoff:true});});
 await group(async()=>{const obsolete=await existingScope("Retirement","Fictional obsolete Mac qualification");
 await existingScope("Retirement","Fictional web-first candidate");
 const retirementWork={type:"worker.lifecycle",projectId:obsolete.pid,workstreamId:"issue:"+obsolete.issueId,taskId:obsolete.issueId,runId:"canary-retirement-"+obsolete.issueId,generation:1,summary:"Synthetic held worker only"};
 grant.workstreams.push(retirementWork.workstreamId);
 await report({...retirementWork,reportId:"seed-retirement-start",op:"start",seq:0});
 await report({...retirementWork,reportId:"seed-retirement-hold",op:"hold",seq:1,checkpointId:"canary-retirement-checkpoint",evidenceUrl:"https://example.test/fictional-stopped-checkpoint",holdReason:"Fictional obsolete qualification",resumeCondition:"Owner chooses new direction"});});
 // Real reducers, entirely fictional identities. One reviewed plan and a
 // platform-contract blocker after a valid prepared stage; no real provider or deploy.
 await group(async()=>{
  const scope=await existingScope("Release Provenance","Fictional post-PM exact release"),pid=scope.pid,i=state.issues.find(v=>v.id===scope.issueId),p=state.projects.find(v=>v.id===pid),head="1".repeat(40),tree="2".repeat(40),merged="3".repeat(40),base="4".repeat(40),oldSite="5".repeat(40),oldCanonical="6".repeat(40),pr=p.sourceUrl+"/pull/55",marker=i.legacyMarker??"<!-- workbench-request:"+i.id+" -->",e="https://example.test/fictional-release";
  await report({type:"issue.adapter",reportId:"seed-release-source",projectId:pid,issueId:i.id,op:"lookup",draftRevision:1,receipt:{provider:"github",repositoryId:p.identity.externalId,externalId:i.external.externalId,number:i.external.number,url:i.external.url,state:"open",title:i.approval.title,body:i.approval.body+"\n\n"+marker,marker,matches:1,observedAt:now,evidenceUrl:i.external.url,prUrl:pr,prNumber:55,prHead:head,prIssueId:i.external.externalId,checksUrl:pr+"/checks",checksHead:head}});
  const w={type:"worker.lifecycle",projectId:pid,workstreamId:"issue:"+i.id,taskId:i.id,runId:"canary-release-"+i.id,generation:1,summary:"Synthetic release qualification only"};
  grant.workstreams.push(w.workstreamId);await report({...w,reportId:"seed-release-start",op:"start",seq:0});await report({...w,reportId:"seed-release-done",op:"success",seq:1,evidenceUrl:e});
  const site={projectId:"appgprj_fictional",origin:"https://example.test",priorSiteSourceSha:oldSite,priorCanonicalSha:oldCanonical,priorVersionId:"appgprj_fictional~version10",aclRevision:1};
  const plan={policy:"current-main-after-pm",policyEvidenceUrl:e,candidateTree:tree,candidateEvidenceUrl:e,site};
  await report({type:"pm.showcase",reportId:"seed-release-pm",projectId:pid,issueId:i.id,revision:1,candidate:head,title:"Fictional Exact Release",description:"Synthetic approval and source separation only; no actual release.",changes:["Typed provenance"],whatToTest:["Review the target and rollback; inspect blocked delivery status."],checks:[{label:"Fictional qualification",status:"passed",required:true,evidenceUrl:e}],appUrl:e,artifactIds:[],mergeAfterPM:true,evidenceUrl:e,releasePlan:plan});
  const rev=state.pmReviews.find(v=>v.issueId===i.id);await act("pm.decide",{projectId:pid,issueId:i.id,id:rev.id,revision:1,candidate:head,outcome:"approved",grade:"",notes:"Fictional PM approval"});
  const rr={type:"release.record",projectId:pid,issueId:i.id,id:rev.id,revision:1,candidate:head};
  const when=n=>new Date(Date.parse(now)+n).toISOString();
  await report({...rr,reportId:"seed-release-merge",phase:"merged",merge:{repositoryId:p.identity.externalId,prUrl:pr,candidate:head,candidateTree:tree,mergeSha:merged,mainSha:merged,mainTree:tree,parents:[base,head],evidenceUrl:e}},when(1));
  await report({...rr,reportId:"seed-release-checks",phase:"qualified",qualification:{mainSha:merged,mainTree:tree,status:"passed",evidenceUrl:e}},when(2));
  await report({...rr,reportId:"seed-release-prepared",phase:"prepared",preparation:{siteProjectId:site.projectId,siteOrigin:site.origin,priorSiteSourceSha:oldSite,priorCanonicalSha:oldCanonical,priorVersionId:site.priorVersionId,aclRevision:1,canonicalReleaseSha:merged,canonicalTree:tree,trackedBytesDigest:"7".repeat(64),privateOverlayPreserved:true,evidenceUrl:e}},when(3));
  await report({...rr,reportId:"seed-release-blocked",phase:"blocked",blocker:{kind:"platform_contract",reason:"Fictional platform could not distinguish prior private Site source from approved canonical release",evidenceUrl:e}},when(4));
  const ci=(over={})=>{const v={repositoryId:p.identity.externalId,ref:"refs/heads/main",head:merged,tree,currentHead:merged,currentTree:tree,workflowId:"verify",runId:"52660164865",runNumber:68,attempt:1,jobId:"162966439096",jobKey:"portable",runnerKind:"github",lane:"standardLinux",state:"completed",conclusion:"failure",executed:true,noRunnerConfirmed:false,providerRequired:true,providerCheckVerified:true,prUrl:null,summary:"Fictional portable assertion failure; no live GitHub action",...over};return {...v,sourceEvidenceUrl:p.sourceUrl+"/commit/"+v.currentHead,evidenceUrl:p.sourceUrl+"/actions/runs/"+v.runId+"/job/"+v.jobId}};
  await report({type:"ci.observe",projectId:pid,reportId:"seed-release-ci-failure",record:ci()},when(5));

 });
 // Dedicated synthetic typed delivery fixture; existing historical fixtures retain their original policy.
 await group(async()=>{
  const criterion="Display the exact fictional Guide and regression receipts in technical details.",scope=await existingScope("Delivery Evidence","Fictional typed delivery",[{title:"Fictional Delivery Evidence",body:"## Goal\nVerify the synthetic exact delivery record.\n\n## Acceptance Criteria\n- "+criterion}]),pid=scope.pid,i=state.issues.find(v=>v.id===scope.issueId),p=state.projects.find(v=>v.id===pid),head="a".repeat(40),tree="b".repeat(40),base="c".repeat(40),baseTree="d".repeat(40),digest="e".repeat(64),e="https://example.test/fictional-delivery-proof",guideUrl="https://fictional-delivery-guide.example.test",pr=p.sourceUrl+"/pull/56",marker=i.legacyMarker??"<!-- workbench-request:"+i.id+" -->";
  const when=n=>new Date(Date.parse(now)+n*1000).toISOString(),w={projectId:pid,workstreamId:"issue:"+i.id,taskId:i.id,runId:"canary-delivery-"+i.id,generation:1,summary:"Synthetic typed delivery evidence only; no provider execution"},typed={...grant,types:[...grant.types,"delivery.guide","delivery.practice"],workstreams:[...grant.workstreams,w.workstreamId]},rr=(payload,n)=>report(payload,when(n),typed);
  const gl=(rev,coverage)=>({type:"guide.link",reportId:"seed-typed-guide-"+rev,projectId:pid,expectedRevision:rev,record:{identity:p.identity,sourceUrl:p.sourceUrl,status:"exists",url:guideUrl,access:"owner_verified",reason:"Fictional exact Guide qualification only",evidenceUrl:e,coverage}});
  const prod={environment:"Production",release:"Fictional previous",source:base,tree:baseTree,status:"current",deploymentId:"fictional-live",guideRevision:"0.1",guideDigest:digest,evidenceUrl:e};
  const qa={environment:"Canary",release:"Fictional candidate",source:head,tree,status:"candidate",deploymentId:"fictional-canary-build",guideRevision:"0.2",guideDigest:digest,evidenceUrl:e};
  await rr(gl(0,[prod]),0);await rr({...w,type:"worker.lifecycle",reportId:"seed-typed-start",op:"start",seq:0},1);
  const common={type:"delivery.practice",projectId:pid,issueId:i.id,runId:w.runId,generation:1};
  await rr({...common,reportId:"seed-typed-plan",phase:"plan",baseline:{commit:base,tree:baseTree,evidenceUrl:e},members:[{issueId:i.id,draftRevision:1,externalId:i.external.externalId,scope:"Synthetic delivery fixture",assumptions:[],risks:["Synthetic data only"],dependencies:[],acceptance:[{id:"A",criterion}],tasks:[{id:"T",description:"Exercise exact synthetic fixture",acceptanceIds:["A"],dependsOn:[]}],tests:[{id:"test",command:"fictional-sample-test",level:"contract",mode:"regression",acceptanceIds:["A"]}]}],constitution:{mode:"existing",sourceUrl:p.sourceUrl,sourceCommit:base,sourceTree:baseTree,documents:[{path:"AGENTS.md",digest,evidenceUrl:e}],requirements:[{id:"C",documentPath:"AGENTS.md",rule:"Synthetic fixture only; no real authority or provider action."}],evidenceUrl:e},specification:{requirements:[{memberId:i.id,acceptanceId:"A",criterion}],constitutionIds:["C"]},waves:{tasks:[{id:"task-fixture",memberId:i.id,planTaskId:"T",owner:"fictional-worker",worktree:"fictional-worktree",branch:"fixture/typed-delivery",paths:["src/fictional.mjs"],modules:["fictional-module"],resources:[],uncertain:false,dependsOn:[],constitutionIds:["C"],testIds:["test"],expectedBehavior:criterion}],integrationOrder:["task-fixture"]}},2);
  const task={...common,phase:"task",taskId:"task-fixture",owner:"fictional-worker",worktree:"fictional-worktree",branch:"fixture/typed-delivery",evidenceUrl:e},subHead="7".repeat(40),subTree="8".repeat(40);
  await rr({...task,reportId:"seed-typed-claim",op:"claim",sourceCommit:base,sourceTree:baseTree},3);
  const test={...common,phase:"test",memberId:i.id,testId:"test",testDigest:digest,command:"fictional-sample-test",evidenceUrl:e,logDigest:digest};
  await rr({...test,reportId:"seed-typed-red",stage:"baseline",outcome:"failed",sourceCommit:base,sourceTree:baseTree,testedAt:when(4),exitCode:1,detail:"Fictitious baseline receipt: illustrative failure, not a real test run"},4);
  await rr({type:"issue.adapter",reportId:"seed-typed-source",projectId:pid,issueId:i.id,op:"lookup",draftRevision:1,receipt:{provider:"github",repositoryId:p.identity.externalId,externalId:i.external.externalId,number:i.external.number,url:i.external.url,state:"open",title:i.approval.title,body:i.approval.body+"\n\n"+marker,marker,matches:1,observedAt:when(5),evidenceUrl:i.external.url,prUrl:pr,prNumber:56,prHead:head,prIssueId:i.external.externalId,checksUrl:pr+"/checks",checksHead:head}},5);
  await rr({...test,reportId:"seed-typed-green",stage:"candidate",outcome:"passed",sourceCommit:subHead,sourceTree:subTree,testedAt:when(6),exitCode:0,detail:"Fictitious subgroup receipt: illustrative pass, not a real test run"},6);
  await rr({...task,reportId:"seed-typed-verified",op:"verified",sourceCommit:subHead,sourceTree:subTree,checkpointId:"fictional-task-proof",testIds:["test"]},7);
  await rr({...task,reportId:"seed-typed-integrate",op:"integrate",sourceCommit:subHead,sourceTree:subTree,beforeCommit:base,beforeTree:baseTree,integratedCommit:head,integratedTree:tree},8);
  await rr({...test,reportId:"seed-typed-combined-green",stage:"candidate",outcome:"passed",sourceCommit:head,sourceTree:tree,testedAt:when(9),exitCode:0,detail:"Fictitious candidate receipt: illustrative combined pass, not a real test run"},9);
  await rr(gl(1,[qa]),10);
  const {status,evidenceUrl,...coverage}=qa;
  await rr({type:"delivery.guide",reportId:"seed-typed-guide-proof",projectId:pid,issueId:i.id,phase:"candidate",status:"verified",runId:w.runId,generation:1,batchIssueIds:[i.id],candidate:head,prUrl:pr,candidateTree:tree,guideUrl,guideLinkRevision:2,evidenceUrl:e,coverage:{...coverage,mode:"complete"}},11);
  await rr({...w,type:"worker.lifecycle",reportId:"seed-typed-done",op:"success",seq:1,evidenceUrl:e},12);
  const plan={policy:"current-main-after-pm",policyEvidenceUrl:e,candidateTree:tree,candidateEvidenceUrl:e,site:{projectId:"appgprj_fictional_delivery",origin:"https://example.test",priorSiteSourceSha:"f".repeat(40),priorCanonicalSha:base,priorVersionId:"appgprj_fictional_delivery~version1",aclRevision:1}};
  await rr({type:"pm.showcase",reportId:"seed-typed-pm",projectId:pid,issueId:i.id,revision:1,candidate:head,title:"Fictional Delivery Evidence",ownerSummary:{summary:"Inspect the synthetic Guide and testing records.",whatToTest:["Open Technical Details and confirm that both records are available."]},description:"Illustrative synthetic receipts only; no real provider, test or deployment.",changes:["Exact Guide coverage and plan evidence"],whatToTest:["Inspect the technical record"],checks:[{label:"Fictional sample",status:"passed",required:true,evidenceUrl:e}],appUrl:e,guideUrl,artifactIds:[],mergeAfterPM:true,evidenceUrl:e,releasePlan:plan},13);
 });
 await report({type:"question.request",reportId:"canary-question",projectId:root,id:"canary-question",title:"Choose Fictional Workflow",prompt:"## What Is Being Asked?\nChoose a synthetic direction.",responseType:"choice",options:[{id:"a",label:"First Direction",description:"Fictional only"},{id:"b",label:"Second Direction",description:"Fictional only"}]});
 // The actual validated upload path is shared, with owner-only original bytes and exact receipt.
 const png=Uint8Array.from(atob(PNGS[0]),c=>c.charCodeAt(0)),scope={projectId:root,kind:"capture",sourceId:"fixture-photo"},files=[{name:"Fictional-Image.png",mime:"image/png",size:png.length,sha256:await sha256(png)}];
 const set=await a.prepare({key:"canary-photo",scope,files});await a.chunk({setId:set.id,fileId:set.files[0].id,index:0,base64:PNGS[0]});await a.finish({setId:set.id,fileId:set.files[0].id});const sealed=await a.seal({setId:set.id,digest:set.digest});state=await store.readSnapshot();

 const draftId="fixture-workshop",images=PNGS.map(b=>Uint8Array.from(atob(b),c=>c.charCodeAt(0))),manifest=await Promise.all(images.map(async (b,n)=>({name:"Fictional-Option-"+(n+1)+".png",mime:"image/png",size:b.length,sha256:await sha256(b)}))),ws=await a.prepare({key:"canary-workshop",scope:{projectId:root,kind:"review",sourceId:draftId},files:manifest});
 for(const [n,f] of ws.files.entries()){await a.chunk({setId:ws.id,fileId:f.id,index:0,base64:PNGS[n]});await a.finish({setId:ws.id,fileId:f.id})}
 const choices=await a.seal({setId:ws.id,digest:ws.digest});state=await store.readSnapshot();await group(async()=>{ await act("capture.create",{sourceId:"fixture-photo",projectId:root,text:"Fictional image note",artifactIds:sealed.files.map(f=>f.id),channel:"workbench"});
 await act("review.workshop_save",{projectId:root,draftId,draftRevision:0,title:"Fictional Visual Workshop",description:"Choose and grade independently.",options:choices.files.map((f,n)=>({artifactId:f.id,label:"Fictional Option "+(n+1),description:"Synthetic raster"})),artifactIds:[]});await act("review.workshop_publish",{id:"workshop:"+draftId,draftRevision:1});
 await act("review.create",{projectId:root,title:"Fictional Recorded Visual Preference",description:"Historical synthetic preference, preserved without action authority.",options:[{id:"a",label:"Fictional Option A",description:"Original choice",mediaUrl:""},{id:"b",label:"Fictional Option B",description:"Alternative",mediaUrl:""}]});
 const recordedVisual=state.reviews.find(r=>r.title==="Fictional Recorded Visual Preference");await act("review.decide",{id:recordedVisual.id,optionId:"a",grade:"A-",notes:"Fictional historical feedback"});
 const second=ids["Waiting"];
 for(const [projectId,sessionId,title] of [[root,"fictional-chat-one","Fictional Product Discussion"],[root,"fictional-chat-two","Fictional Independent Discussion"],[second,"fictional-chat-three","Fictional Other Project Discussion"]])await act("workshop.create",{projectId,sessionId,title});
 await act("workshop.message",{projectId:root,sessionId:"fictional-chat-one",expectedRevision:1,messageId:"owner-one",text:"Agreed: choose the fictional layout direction.",artifactIds:[],agreed:true});
 await report({type:"workshop.claim",projectId:root,sessionId:"fictional-chat-one",reportId:"seed-workshop-claim",expectedRevision:2,claimId:"fictional-reply-claim"});
 await report({type:"workshop.reply",projectId:root,sessionId:"fictional-chat-one",reportId:"seed-workshop-reply",expectedRevision:3,claimId:"fictional-reply-claim",messageId:"agent-one",text:"Synthetic fixture response: confirmed the fictional layout direction; compare these verified fictional visual choices.",artifactIds:[],reviewId:"workshop:"+draftId});
 await act("workshop.message",{projectId:root,sessionId:"fictional-chat-two",expectedRevision:1,messageId:"owner-two",text:"Fictional unrelated question; no agreed scope.",artifactIds:[],agreed:false});
 await act("workshop.message",{projectId:second,sessionId:"fictional-chat-three",expectedRevision:1,messageId:"owner-three",text:"Fictional independent other-project conversation.",artifactIds:[]});
 // Reuse the existing verified owner/agent conversation instead of adding a
 // second agent exchange merely to seed natural generation. Both existing
 // project scopes and linked visual history remain separately demonstrable.
 await act("workshop.generate",{projectId:root,sessionId:"fictional-chat-one",expectedRevision:4,generationId:"fixture-workshop-generation",scope:"conversation"});
 await report({type:"workshop.generation_claim",projectId:root,sessionId:"fictional-chat-one",reportId:"seed-workshop-gen-claim",expectedRevision:5,generationId:"fixture-workshop-generation",claimId:"fixture-generation-claim"});
 await report({type:"workshop.generated",projectId:root,sessionId:"fictional-chat-one",reportId:"seed-workshop-generated",expectedRevision:6,generationId:"fixture-workshop-generation",claimId:"fixture-generation-claim",snapshotSequence:2,proposals:[{title:"Fictional Generated Workshop Issue",ownerSummary:{summary:"Apply the agreed fictional choice.",whatToTest:["Check the fictional draft scope."],limitations:["Synthetic conversation only."]},body:"## Goal\nApply fictional choice only.\n\n## Acceptance Criteria\n- [ ] Verify the fictional draft scope.",decisionIds:["fictional-chat-one:owner-one"],sourceMessageIds:["fictional-chat-one:owner-one","fictional-chat-one:agent-one"],decisionEvidence:"Fictional owner selected the layout and the synthetic agent confirmed."}]});
 });
 return {projects:Object.keys(ids).length};
}
export async function ensureCanary(db,config,sourceCommit,{restPreview=false}={}){
 if(restPreview)await ensureRestSchema(db);
 if(!config||config.mode!=="disposable"||!Array.isArray(config.initialProjectIds))fail("Exact disposable Site configuration required",403);
 const store=new SqlStore(db),now=new Date().toISOString(),prior=await stmt(db,"SELECT * FROM workbench_canary_seed WHERE id=1").first();
 if(prior?.source_commit===sourceCommit&&prior.status==="ready"){
  const state=await store.readSnapshot(),p=state.projects.find(p=>p.name==="Fictional Working"),w=p?.worker;
  if(w?.phase==="running"&&w.reporterId==="fictional-canary"&&Date.parse(w.leaseExpiresAt)>Date.now()&&Date.now()-Date.parse(w.lastHeartbeatAt)>60000){
   const grant={id:"fictional-canary",label:"Synthetic Canary Fixture",projects:[p.id],types:["worker.lifecycle"],workstreams:[w.workstreamId]},report={type:"worker.lifecycle",projectId:p.id,workstreamId:w.workstreamId,taskId:w.taskId,runId:w.runId,generation:w.generation,seq:w.lastSeq+1,reportId:"synthetic-heartbeat-"+w.runId+"-"+(w.lastSeq+1),op:"heartbeat",observedAt:now,summary:"Synthetic fixture heartbeat only"},before=await store.readMutation(reportSelectors(report,grant));try{const result=await applyReport(before,report,grant);if(result.state!==before)await store.commit(before,result.state)}catch(e){if(!(e instanceof APIError&&e.status===409))throw e;}
  }
  return {sourceCommit,seedGeneration:prior.generation,status:"ready"};
 }
 if(prior?.status==="seeding"&&Date.now()-Date.parse(prior.started_at)<120000)fail("Canary fixture is preparing; retry shortly",503);
 const before=await store.readSnapshot(),grants=await stmt(db,"SELECT count(*) AS n FROM workbench_site_agent_grants WHERE enabled=1").first();if(grants.n)fail("Canary cannot seed a workspace with active agent grants",403);
 if(!prior&&(before.projects.some(p=>!p.name.startsWith("Fictional "))||JSON.stringify(before.projects.map(p=>p.id).sort())!==JSON.stringify([...config.initialProjectIds].sort())))fail("Canary initial exact synthetic registry does not match",403);
 const gen=sourceCommit.slice(0,12)+"-fixture-v1",guard="EXISTS(SELECT 1 FROM workbench_canary_seed WHERE id=1 AND generation=? AND status='seeding')";
 const claim=stmt(db,"INSERT INTO workbench_canary_seed(id,source_commit,generation,status,started_at) VALUES(1,?,?, 'seeding',?) ON CONFLICT(id) DO UPDATE SET source_commit=excluded.source_commit,generation=excluded.generation,status=excluded.status,started_at=excluded.started_at WHERE workbench_canary_seed.started_at=?",sourceCommit,gen,now,prior?.started_at??"");
 const plan=[claim,...[...privateTables,...restPreview?["workbench_rest_credentials","workbench_rest_audit","workbench_rest_rate"]:[]].map(t=>stmt(db,"DELETE FROM "+t+" WHERE "+guard+" AND EXISTS(SELECT 1 FROM workbench_canary_seed WHERE started_at=?)",gen,now))];const claimed=await db.batch(plan);if(claimed[0].meta.changes!==1)fail("Another Canary seed is preparing",503);
 await fixture(db,sourceCommit);
 const ready=await stmt(db,"UPDATE workbench_canary_seed SET status='ready' WHERE id=1 AND generation=? AND started_at=?",gen,now).run();if(ready.meta.changes!==1)fail("Canary seed generation changed",409);
 return {sourceCommit,seedGeneration:gen,status:"ready"};
}
