import {fixtureAction} from './fixtures/duplicate-qualified.mjs';
import test from "node:test";import assert from "node:assert/strict";
import {applyAction,demoState} from "../core/state.mjs";import {applyReport} from "../core/report.mjs";import {presentState} from "../core/status.mjs";
import {prepareRelease} from "../scripts/release-preflight.mjs";
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,copyFileSync} from "node:fs";import {execFileSync} from "node:child_process";import os from "node:os";import path from "node:path";
const repo="https://github.com/example/atlas",pid="atlas",head="1".repeat(40),tree="2".repeat(40),main="3".repeat(40),base="4".repeat(40),oldSite="5".repeat(40),oldCanonical="6".repeat(40),newSite="7".repeat(40),e="https://example.test/evidence",pr=repo+"/pull/4",t=Date.parse("2026-12-30T00:00:00Z"),at=n=>new Date(t+n).toISOString(),site={projectId:"appgprj_fictional",origin:"https://example.test",priorSiteSourceSha:oldSite,priorCanonicalSha:oldCanonical,priorVersionId:"appgprj_fictional~v10",aclRevision:1};
const plan={policy:"current-main-after-pm",policyEvidenceUrl:e,candidateTree:tree,candidateEvidenceUrl:e,site};
const merge={repositoryId:"101",prUrl:pr,candidate:head,candidateTree:tree,mergeSha:main,mainSha:main,mainTree:tree,parents:[base,head],evidenceUrl:e};
const qualification={mainSha:main,mainTree:tree,status:"passed",evidenceUrl:e};
const preparation={siteProjectId:site.projectId,siteOrigin:site.origin,priorSiteSourceSha:oldSite,priorCanonicalSha:oldCanonical,priorVersionId:site.priorVersionId,aclRevision:site.aclRevision,canonicalReleaseSha:main,canonicalTree:tree,trackedBytesDigest:"a".repeat(64),privateOverlayPreserved:true,evidenceUrl:e};
const publication={siteProjectId:site.projectId,canonicalReleaseSha:main,canonicalTree:tree,priorSiteSourceSha:oldSite,newSiteSourceSha:newSite,archiveDigest:"b".repeat(64),versionId:"appgprj_fictional~v11",deploymentId:"appgdep_fictional",evidenceUrl:e};
const verification={siteProjectId:site.projectId,siteOrigin:site.origin,versionId:publication.versionId,deploymentId:publication.deploymentId,siteSourceSha:newSite,canonicalReleaseSha:main,canonicalTree:tree,healthy:true,ownerOnly:true,aclRevision:1,dataPreserved:true,rollbackVersionId:site.priorVersionId,evidenceUrl:e};
function fixture(){
 let s=demoState(),seq=0;s.reviews=[];s.projects[0].identity={provider:"github",externalId:"101"};s.projects[0].sourceUrl=repo;
 const act=(type,payload)=>{s=fixtureAction(s,{revision:s.revision,type,payload},{now:at(++seq)});return s};
 act("intake.request",{projectId:pid,channel:"chat",sourceId:"release-fixture",text:"Synthetic exact release"});let i=s.issues[0];
 act("issue.approve",{projectId:pid,issueId:i.id,draftRevision:1,title:i.title,body:i.body});i=s.issues[0];
 const marker="<!-- workbench-request:"+i.id+" -->",receipt={provider:"github",repositoryId:"101",externalId:"999",number:1,url:repo+"/issues/1",state:"open",title:i.approval.title,body:i.approval.body+"\n\n"+marker,marker,matches:1,evidenceUrl:e,prUrl:pr,prNumber:4,prHead:head,prIssueId:"999",checksUrl:pr+"/checks",checksHead:head};
 const g={id:"fixture-agent",label:"Fictional",projects:[pid],workstreams:["issue:"+i.id],types:["issue.adapter","worker.lifecycle","pm.showcase","pm.merge_scope","release.record"]};
 const report=async(input,grant=g)=>{const now=at(++seq),r=await applyReport(s,JSON.parse(JSON.stringify({projectId:pid,issueId:i.id,observedAt:now,reportId:"r"+seq,...input,...input.receipt?{receipt:{...input.receipt,observedAt:now}}:{}})),grant,{now});s=r.state;return r.receipt};
 const worker=async(op,seq)=>report({type:"worker.lifecycle",op,seq,workstreamId:"issue:"+i.id,taskId:i.id,runId:"fixture-run",generation:1,summary:"Fictional",evidenceUrl:e,issueId:undefined});
 const publish=async(releasePlan=plan)=>report({type:"pm.showcase",revision:1,candidate:head,title:"Fictional release",description:"Synthetic",changes:["One change"],whatToTest:["Review"],checks:[{label:"Exact test",status:"passed",required:true,evidenceUrl:e}],appUrl:e,evidenceUrl:e,artifactIds:[],mergeAfterPM:true,releasePlan});
 const decision=(extra={})=>act("pm.decide",{projectId:pid,issueId:i.id,id:s.pmReviews[0].id,revision:1,candidate:head,outcome:"approved",grade:"",notes:"",...extra});
 const observe=(phase,key,value,extra={},grant=g)=>report({type:"release.record",id:s.pmReviews[0].id,revision:1,candidate:head,phase,[key]:value,...extra},grant);
 const start=async()=>{await report({type:"issue.adapter",op:"lookup",draftRevision:1,receipt});const p=s.projects[0];if(!p.queueControl.activeIssueId)act("queue.start",{projectId:pid,issueId:i.id,queueRevision:p.queueControl.revision});await worker("start",0);await worker("success",1);};
 const close=()=>report({type:"issue.adapter",op:"lookup",draftRevision:1,receipt:{...receipt,state:"closed",stateReason:"completed"}});
 return {start,publish,decision,observe,close,report,g,state:()=>s};
}
test("exact PM plan captures intent only; all observed stages and verified delivery precede true closure",async()=>{
 const f=fixture();await f.start();await f.publish();await assert.rejects(f.observe("merged","merge",merge),/approval|approved/);f.decision();
 const m=f.state().pmReviews[0];assert.deepEqual(m.decision.releasePlan,plan);assert.equal(m.decision.productionAuthorized,true);assert.equal(m.decision.normalDeliveryAuthorized,true);
 const scope=await f.report({type:"pm.merge_scope",id:m.id,revision:1,candidate:head,prUrl:pr});assert.equal(scope.executionPermit,false);assert.equal(scope.mergeScope.releaseIntentOnly,true);assert.equal(scope.mergeScope.productionAuthorized,true);
 await assert.rejects(f.close(),/verified live delivery/);
 await assert.rejects(f.observe("merged","merge",{...merge,mainSha:oldSite}),/Merged source/);
 await assert.rejects(f.observe("merged","merge",merge,{candidate:base}),/scope|review|candidate/);
 await assert.rejects(f.observe("merged","merge",merge,{}, {...f.g,types:f.g.types.filter(x=>x!=="release.record")}),/outside scope/);
 assert.equal((await f.observe("merged","merge",merge)).executionPermit,false);
 assert.equal(presentState(f.state()).commandDeck.progress[0].releaseLabel,"Post-Merge Checks");
 await assert.rejects(f.observe("qualified","qualification",{...qualification,status:"pending"}),/qualification required/);
 await f.observe("qualified","qualification",qualification);
 await assert.rejects(f.observe("prepared","preparation",{...preparation,canonicalReleaseSha:oldSite}),/Publication prep/);
 await assert.rejects(f.observe("prepared","preparation",{...preparation,siteProjectId:"appgprj_other"}),/Publication prep/);
 await f.observe("prepared","preparation",preparation);
 await f.observe("blocked","blocker",{kind:"platform_contract",reason:"old Site SHA confused with actual main",evidenceUrl:e});
 const blocked=presentState(f.state());assert.equal(blocked.commandDeck.progress[0].releaseLabel,"Release Blocked");assert.equal(blocked.commandDeck.progress[0].reviewId,null);assert.equal(blocked.projects[0].lifecycle.needsOwner,false);
 await assert.rejects(f.observe("blocked","blocker",{kind:"platform_contract",reason:"Repeat question",evidenceUrl:e}),/retained/);
 await assert.rejects(f.observe("publishing","publication",{...publication,newSiteSourceSha:oldSite}),/new private Site source/);
 await assert.rejects(f.observe("publishing","publication",{...publication,newSiteSourceSha:main}),/new private Site source/);
 await f.observe("publishing","publication",publication);assert.equal(presentState(f.state()).commandDeck.progress[0].releaseLabel,"Deploying");assert.equal(presentState(f.state()).projects[0].lifecycle.lane,"releasing");assert.equal(presentState(f.state()).projects[0].lifecycle.releaseLabel,"Deploying");
 for(const change of [{dataPreserved:false},{ownerOnly:false},{aclRevision:2},{siteSourceSha:oldSite},{canonicalReleaseSha:oldCanonical},{rollbackVersionId:publication.versionId},{healthy:false}])await assert.rejects(f.observe("verified","verification",{...verification,...change}),/Live exact source/);
 await f.observe("verified","verification",verification);assert.equal(presentState(f.state()).commandDeck.progress[0].releaseLabel,"Delivery Verified");
 await assert.rejects(f.observe("verified","verification",verification),/immutable/);await f.close();assert.equal(f.state().issues[0].status,"closed");assert.equal(f.state().issues[0].release.verification.dataPreserved,true);
});
test("normal deployable PM includes exact non-main Production target; source-only library never invents deployment",async()=>{
 const target={id:"fictional-gitops-production",origin:"https://example.test",priorRevision:"known-good",priorReleaseId:"release-v1",policyEvidenceUrl:e},external={policy:"existing-production-after-pm",branch:"alpha/pristine",policyEvidenceUrl:e,candidateTree:tree,candidateEvidenceUrl:e,target};
 const a=fixture();await a.start();await a.publish(external);a.decision();assert.equal(a.state().pmReviews[0].decision.productionAuthorized,true);
 await assert.rejects(a.close(),/verified live delivery/);await assert.rejects(a.observe("merged","merge",{...merge,branch:"main"}),/Merged source/);
 await a.observe("merged","merge",{...merge,branch:external.branch});await a.observe("qualified","qualification",qualification);
 const prep={targetId:target.id,targetOrigin:target.origin,priorRevision:target.priorRevision,priorReleaseId:target.priorReleaseId,releaseSha:main,releaseTree:tree,artifactDigest:"f".repeat(64),evidenceUrl:e};
 await a.observe("prepared","preparation",prep);const pub={targetId:target.id,releaseSha:main,releaseTree:tree,artifactDigest:prep.artifactDigest,releaseId:"release-v2",deploymentId:"fictional-rollout",evidenceUrl:e};
 await a.observe("publishing","publication",pub);
 const v={...pub,targetOrigin:target.origin,healthy:true,dataPreserved:true,accessPreserved:true,rollbackReleaseId:target.priorReleaseId};
 await assert.rejects(a.observe("verified","verification",{...v,healthy:false}),/Exact live external delivery/);
 await a.observe("blocked","blocker",{kind:"provider",reason:"Fictional rollout failed",evidenceUrl:e});await assert.rejects(a.close(),/verified live delivery/);
 // Same exact publication receipt can be observed healthy after actual recovery; no second owner gate.
 await a.observe("verified","verification",v);await a.close();assert.equal(a.state().issues[0].status,"closed");
 const b=fixture();await b.start();const lib={policy:"source-only-after-pm",branch:"main",policyEvidenceUrl:e,candidateTree:tree,candidateEvidenceUrl:e};await b.publish(lib);b.decision();
 assert.equal(b.state().pmReviews[0].decision.normalDeliveryAuthorized,true);assert.equal(b.state().pmReviews[0].decision.productionAuthorized,false);
 await b.observe("merged","merge",{...merge,branch:"main"});await b.observe("qualified","qualification",qualification);
 await assert.rejects(b.observe("publishing","publication",pub),/phases/);
 await b.observe("verified","verification",{releaseSha:main,releaseTree:tree,releaseBranch:"main",distributionVerified:true,evidenceUrl:e});await b.close();assert.equal(b.state().issues[0].status,"closed");
});
test("explicit exception holds Production without pretending completion, and historical decisions remain immutable",async()=>{
 const a=fixture();await a.start();await a.publish();assert.throws(()=>a.decision({promotionRestricted:true}),/restriction/);a.decision({promotionRestricted:true,notes:"Owner explicitly requested exceptional hold"});
 assert.equal(a.state().pmReviews[0].decision.productionAuthorized,false);assert.equal(a.state().pmReviews[0].decision.promotionRestricted,true);assert.equal(presentState(a.state()).commandDeck.progress[0].releaseLabel,"Promotion Restricted");
 await a.observe("merged","merge",merge);await a.observe("qualified","qualification",qualification);await a.observe("prepared","preparation",preparation);
 await assert.rejects(a.observe("publishing","publication",publication),/explicitly restricted/);await assert.rejects(a.close(),/verified live delivery/);
});
test("actual postmerge selected CI failure prevents required qualification and closure until exact corrected check receipt",async()=>{
 const f=fixture();await f.start();await f.publish();f.decision();await f.observe("merged","merge",merge);
 const obs=(over={})=>{const x={repositoryId:"101",ref:"refs/heads/main",head:main,tree,currentHead:main,currentTree:tree,workflowId:"verify",runId:"52660164865",runNumber:68,attempt:1,jobId:"162966439096",jobKey:"portable",runnerKind:"github",lane:"standardLinux",state:"completed",conclusion:"failure",executed:true,noRunnerConfirmed:false,providerRequired:true,providerCheckVerified:true,sourceEvidenceUrl:repo+"/commit/"+main,prUrl:null,summary:"Fictional postmerge required check failed",...over};return {...x,evidenceUrl:repo+"/actions/runs/"+x.runId+"/job/"+x.jobId}};
 const g={...f.g,types:[...f.g.types,"ci.observe"]};
 await f.report({type:"ci.observe",issueId:undefined,record:obs()},g);assert.equal(presentState(f.state()).commandDeck.progress[0].ciLabel,"CI Remediation Pending");
 await assert.rejects(f.observe("qualified","qualification",qualification),/CI remediation/);await assert.rejects(f.close(),/CI remediation/);
 await f.report({type:"ci.observe",issueId:undefined,record:obs({attempt:2,jobId:"162966439097",conclusion:"success"})},g);
 await f.observe("qualified","qualification",qualification);assert.equal(presentState(f.state()).commandDeck.progress[0].releaseLabel,"Release Preparation");
});
test("typed source preflight verifies actual Git tree bytes and prior Site checkout without credentials or publication",()=>{
 const tmp=mkdtempSync(path.join(os.tmpdir(),"release-fixture-"));try{
 const src=path.join(tmp,"canonical"),dst=path.join(tmp,"site");mkdirSync(src);mkdirSync(dst);
 const git=(d,...a)=>execFileSync("git",["-C",d,...a],{encoding:"utf8",stdio:["ignore","pipe","ignore"]}).trim();
 for(const d of [src,dst]){git(d,"init","-b","main");git(d,"config","user.email","fixture@example.test");git(d,"config","user.name","Fixture");}
 writeFileSync(path.join(src,"app.js"),"old runtime");git(src,"add",".");git(src,"commit","-m","old");const old=git(src,"rev-parse","HEAD");git(src,"switch","-c","feature");writeFileSync(path.join(src,"app.js"),"new runtime");git(src,"add",".");git(src,"commit","-m","candidate");const candidate=git(src,"rev-parse","HEAD"),tree=git(src,"rev-parse","HEAD^{tree}");git(src,"switch","main");git(src,"merge","--no-ff","feature","-m","merge");const main=git(src,"rev-parse","HEAD");
 mkdirSync(path.join(dst,".openai"));writeFileSync(path.join(dst,"app.js"),"old runtime");writeFileSync(path.join(dst,".openai","hosting.json"),JSON.stringify({project_id:site.projectId}));writeFileSync(path.join(dst,".openai","workbench-site.json"),JSON.stringify({sourceCommit:old,ownerEmail:"fixture@example.test"}));git(dst,"add",".");git(dst,"commit","-m","old private source");const oldSite=git(dst,"rev-parse","HEAD");
 copyFileSync(path.join(src,"app.js"),path.join(dst,"app.js"));writeFileSync(path.join(dst,".openai","workbench-site.json"),JSON.stringify({sourceCommit:main,ownerEmail:"fixture@example.test"}));
 const p={...plan,candidateTree:tree,site:{...site,priorSiteSourceSha:oldSite,priorCanonicalSha:old}};
 const input={canonicalCheckout:src,siteCheckout:dst,review:{id:"pm:fixture:1",revision:1,candidate,status:"approved",checks:[{status:"passed",required:true}],source:{repositoryId:"101",prUrl:pr},releasePlan:p,decision:{authority:"authenticated-instance-owner",outcome:"approved",mergeAuthorized:true,releasePlan:p,revision:1,candidate,createdAt:at(1)}},canonical:{repositoryId:"101",prUrl:pr,candidate,mainSha:main,mergeSha:main,tree},siteOpening:{project_id:site.projectId,checkout_path:dst,commit_sha:oldSite}};
 const v=prepareRelease(input);assert.equal(v.executionPermit,false);assert.equal(v.canonical.mainSha,main);assert.equal(v.siteOpening.commit_sha,oldSite);assert.equal(v.newSiteSourceSha,null);assert.match(v.canonical.trackedBytesDigest,/^[a-f0-9]{64}$/);
 assert.throws(()=>prepareRelease({...input,siteOpening:{...input.siteOpening,commit_sha:main}}),/prerequisite/);
 writeFileSync(path.join(dst,"app.js"),"unexpected");assert.throws(()=>prepareRelease(input),/bytes/);copyFileSync(path.join(src,"app.js"),path.join(dst,"app.js"));
 writeFileSync(path.join(dst,".openai","workbench-site.json"),JSON.stringify({sourceCommit:main,ownerEmail:"other@example.test"}));assert.throws(()=>prepareRelease(input),/configuration/);
 }finally{rmSync(tmp,{recursive:true,force:true})}
});

test("pre-merge platform handoff denial retains exact owner PM and one blocker, then resumes only from observed stage evidence",async()=>{
 const f=fixture();await f.start();await f.publish();f.decision();
 const review=structuredClone(f.state().pmReviews[0]);
 const read=await f.report({type:"pm.merge_scope",id:review.id,revision:1,candidate:head,prUrl:pr});
 assert.equal(read.mergeScope.productionAuthorized,true);assert.equal(read.mergeScope.releaseIntentOnly,true);assert.equal(read.executionPermit,false);
 // Fictional actual action denial observation only; the fixture never executes GitHub or a release.
 const denial={kind:"platform_confirmation",reason:"Independent reviewer rejected the initial exact action; no external mutation",evidenceUrl:e};
 await f.observe("blocked","blocker",denial);
 const blocked=presentState(f.state());assert.equal(blocked.commandDeck.progress[0].releaseLabel,"Release Blocked");assert.equal(blocked.commandDeck.progress[0].reviewId,null);assert.equal(blocked.projects[0].lifecycle.needsOwner,false);
 assert.deepEqual(f.state().pmReviews[0],review);assert.equal(f.state().issues[0].release.merge,undefined);
 await assert.rejects(f.observe("blocked","blocker",{...denial,reason:"Repeated generic approval request"}),/retained/);
 await assert.rejects(f.observe("qualified","qualification",qualification),/phases/);
 await assert.rejects(f.close(),/verified live delivery/);
 // Actual next-stage evidence (fictional in this reducer fixture) preserves the
 // original immutable owner approval; it never claims the blocker granted a write.
 await f.observe("merged","merge",merge);assert.deepEqual(f.state().issues[0].release.priorBlocker,denial);assert.deepEqual(f.state().pmReviews[0],review);
 assert.equal(presentState(f.state()).commandDeck.progress[0].releaseLabel,"Post-Merge Checks");
 await assert.rejects(f.close(),/verified live delivery/);
});

test("verified release progression emits one actionable alert per structured blocker category",async()=>{
 const f=fixture();await f.start();await f.publish();f.decision();
 const a={kind:"platform_contract",reason:"Fictional contract mismatch",evidenceUrl:e};
 await f.observe("blocked","blocker",a);
 const first=presentState(f.state()).commandDeck.deliveryAlerts.find(x=>x.kind==="release_blocked");
 assert.equal(first.category,a.kind);assert.equal(f.state().events.filter(x=>x.deliveryAlertKey===first.key).length,1);
 await assert.rejects(f.observe("blocked","blocker",{...a,reason:"Different wording only"}),/retained/);
 assert.equal(f.state().events.filter(x=>x.deliveryAlertKey===first.key).length,1);
 await f.observe("merged","merge",merge);
 const b={kind:"verification",reason:"Fictional qualification blocker",evidenceUrl:repo+"/pull/4/checks"};
 await f.observe("blocked","blocker",b);
 const second=presentState(f.state()).commandDeck.deliveryAlerts.find(x=>x.kind==="release_blocked");
 assert.equal(second.category,b.kind);assert.notEqual(second.key,first.key);assert.equal(second.evidenceUrl,b.evidenceUrl);
 assert.equal(f.state().events.filter(x=>x.deliveryAlertKey===first.key).length,1);assert.equal(f.state().events.filter(x=>x.deliveryAlertKey===second.key).length,1);
 await assert.rejects(f.observe("blocked","blocker",{...b,reason:"Repeated observation"}),/retained/);
 assert.equal(f.state().events.filter(x=>x.deliveryAlertKey===second.key).length,1);
});
