import {APIError} from "./state.mjs";
const fail=(m,s=409)=>{throw new APIError(m,s)};
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const sha=x=>typeof x==="string"&&/^[0-9a-f]{40}$/.test(x);
const digest=x=>typeof x==="string"&&/^[0-9a-f]{64}$/.test(x);
const obj=(x,fields)=>{if(!x||typeof x!=="object"||Array.isArray(x)||Object.keys(x).some(k=>!fields.includes(k)))fail("Unsupported release field",400);return x};
const token=(x,n)=>{if(typeof x!=="string"||!/^[a-zA-Z0-9][a-zA-Z0-9._:~-]{0,199}$/.test(x))fail("Invalid "+n,400);return x};
const link=(x,n)=>{let u;try{u=new URL(x)}catch{fail("Invalid "+n,400)}if(u.protocol!=="https:"||u.username||u.password||u.hash)fail("HTTPS required for "+n,400);return u.href};
const origin=x=>{const u=new URL(link(x,"Site origin"));if(u.pathname!=="/"||u.search)fail("Exact Site origin required",400);return u.origin};
const fresh=(x,now)=>{if(typeof x!=="string"||!x.endsWith("Z")||!Number.isFinite(Date.parse(x))||Math.abs(Date.parse(x)-Date.parse(now))>60000)fail("Fresh release observation required")};
const text=(x,n)=>{if(typeof x!=="string"||!x.trim()||x.length>600)fail("Invalid "+n,400);return x.trim()};
const stages=["merged","qualified","prepared","publishing","verified"];
// A release plan is review content, not a platform execution entitlement.
// Site identity and rollback are typed separately from the canonical repository.
export function releasePlan(raw,p,i,candidate){
 const r=obj(raw,["policy","policyEvidenceUrl","candidateTree","candidateEvidenceUrl","site","branch","target"]);
 if(p.identity?.provider!=="github"||!sha(candidate)||!sha(r.candidateTree))fail("Exact GitHub release plan required");
 if(["source-only-after-pm","existing-production-after-pm"].includes(r.policy)){
   if(r.site!==undefined||typeof r.branch!=="string"||!/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,149}$/.test(r.branch)||r.branch.includes("..")||r.branch.endsWith("/")||r.branch.includes("//"))fail("Exact established release branch required");
   const base={policy:r.policy,policyEvidenceUrl:link(r.policyEvidenceUrl,"project release policy evidence"),candidateTree:r.candidateTree,candidateEvidenceUrl:link(r.candidateEvidenceUrl,"candidate tree evidence"),branch:r.branch};
   if(r.policy==="source-only-after-pm"){if(r.target!==undefined)fail("Source-only delivery has no Production destination");return base;}
   const t=obj(r.target,["id","origin","priorRevision","priorReleaseId","policyEvidenceUrl"]);
   return {...base,target:{id:token(t.id,"existing release target ID"),origin:origin(t.origin),priorRevision:token(t.priorRevision,"prior release revision"),priorReleaseId:token(t.priorReleaseId,"rollback release ID"),policyEvidenceUrl:link(t.policyEvidenceUrl,"existing target evidence")}};
 }
 if(r.policy!=="current-main-after-pm"||r.branch!==undefined||r.target!==undefined)fail("Unsupported release policy");
 const s=obj(r.site,["projectId","origin","priorSiteSourceSha","priorCanonicalSha","priorVersionId","aclRevision"]);
 const projectId=token(s.projectId,"Site project ID"),priorVersionId=token(s.priorVersionId,"rollback version");
 if(!projectId.startsWith("appgprj_")||!priorVersionId.startsWith(projectId+"~")||!sha(s.priorSiteSourceSha)||!sha(s.priorCanonicalSha)||s.priorSiteSourceSha===s.priorCanonicalSha||!Number.isSafeInteger(s.aclRevision)||s.aclRevision<1)fail("Exact distinct private Site checkout and canonical rollback required");
 return {policy:r.policy,policyEvidenceUrl:link(r.policyEvidenceUrl,"project release policy evidence"),candidateTree:r.candidateTree,candidateEvidenceUrl:link(r.candidateEvidenceUrl,"candidate tree evidence"),site:{projectId,origin:origin(s.origin),priorSiteSourceSha:s.priorSiteSourceSha,priorCanonicalSha:s.priorCanonicalSha,priorVersionId,aclRevision:s.aclRevision}};
}
function mergeProof(x,r,i){
 const m=obj(x,["repositoryId","prUrl","candidate","candidateTree","mergeSha","mainSha","mainTree","parents","evidenceUrl","branch"]);
 if(m.repositoryId!==i.target.identity.externalId||m.prUrl!==r.source.prUrl||m.candidate!==r.candidate||m.candidateTree!==r.releasePlan.candidateTree||!sha(m.mergeSha)||m.mainSha!==m.mergeSha||m.mainTree!==m.candidateTree||!Array.isArray(m.parents)||m.parents.length!==2||!sha(m.parents[0])||m.parents[1]!==m.candidate||m.mergeSha===m.candidate||m.mergeSha===r.releasePlan.site?.priorSiteSourceSha||(r.releasePlan.branch&&m.branch!==r.releasePlan.branch)||(!r.releasePlan.branch&&m.branch!==undefined&&m.branch!=="main"))fail("Merged source differs from exact approved tree or designated candidate");
 return {...m,evidenceUrl:link(m.evidenceUrl,"merge evidence")};
}
function qualified(x,m){
 const q=obj(x,["mainSha","mainTree","status","evidenceUrl"]);
 if(q.mainSha!==m.mainSha||q.mainTree!==m.mainTree||q.status!=="passed")fail("Actual current-main qualification required");
 return {...q,evidenceUrl:link(q.evidenceUrl,"current-main qualification")};
}
function externalPrepared(x,r,m){
 const t=r.releasePlan.target,b=obj(x,["targetId","targetOrigin","priorRevision","priorReleaseId","releaseSha","releaseTree","artifactDigest","evidenceUrl"]);
 if(b.targetId!==t.id||origin(b.targetOrigin)!==t.origin||b.priorRevision!==t.priorRevision||b.priorReleaseId!==t.priorReleaseId||b.releaseSha!==m.mainSha||b.releaseTree!==m.mainTree||!digest(b.artifactDigest))fail("Exact existing Production target, source tree, artifact and rollback required");
 return {...b,evidenceUrl:link(b.evidenceUrl,"prepared external release evidence")};
}
function externalPublication(x,r,m,b){
 const t=r.releasePlan.target,v=obj(x,["targetId","releaseSha","releaseTree","artifactDigest","releaseId","deploymentId","evidenceUrl"]);
 if(v.targetId!==t.id||v.releaseSha!==m.mainSha||v.releaseTree!==m.mainTree||v.artifactDigest!==b.artifactDigest||token(v.releaseId,"new release ID")===t.priorReleaseId||!token(v.deploymentId,"deployment ID"))fail("Exact actual external publication required");
 return {...v,evidenceUrl:link(v.evidenceUrl,"publication evidence")};
}
function externalVerified(x,r,m,v){
 const t=r.releasePlan.target,k=obj(x,["targetId","targetOrigin","releaseId","deploymentId","releaseSha","releaseTree","artifactDigest","healthy","dataPreserved","accessPreserved","rollbackReleaseId","evidenceUrl"]);
 if(k.targetId!==t.id||origin(k.targetOrigin)!==t.origin||k.releaseId!==v.releaseId||k.deploymentId!==v.deploymentId||k.releaseSha!==m.mainSha||k.releaseTree!==m.mainTree||k.artifactDigest!==v.artifactDigest||k.healthy!==true||k.dataPreserved!==true||k.accessPreserved!==true||k.rollbackReleaseId!==t.priorReleaseId)fail("Exact live external delivery and protection evidence required");
 return {...k,evidenceUrl:link(k.evidenceUrl,"verified external delivery")};
}
function sourceVerified(x,r,m){
 const k=obj(x,["releaseSha","releaseTree","releaseBranch","distributionVerified","evidenceUrl"]);
 if(k.releaseSha!==m.mainSha||k.releaseTree!==m.mainTree||k.releaseBranch!==r.releasePlan.branch||k.distributionVerified!==true)fail("Exact source or distribution qualification required; no fictitious live Production");
 return {...k,evidenceUrl:link(k.evidenceUrl,"source-only delivery evidence")};
}
function prepared(x,r,m){
 const b=obj(x,["siteProjectId","siteOrigin","priorSiteSourceSha","priorCanonicalSha","priorVersionId","aclRevision","canonicalReleaseSha","canonicalTree","trackedBytesDigest","privateOverlayPreserved","evidenceUrl"]),s=r.releasePlan.site;
 if(b.siteProjectId!==s.projectId||origin(b.siteOrigin)!==s.origin||b.priorSiteSourceSha!==s.priorSiteSourceSha||b.priorCanonicalSha!==s.priorCanonicalSha||b.priorVersionId!==s.priorVersionId||b.aclRevision!==s.aclRevision||b.canonicalReleaseSha!==m.mainSha||b.canonicalTree!==m.mainTree||!digest(b.trackedBytesDigest)||b.privateOverlayPreserved!==true)fail("Publication prep must bind exact private prerequisite, canonical release and rollback");
 return {...b,siteOrigin:s.origin,evidenceUrl:link(b.evidenceUrl,"prepared source evidence")};
}
function publication(x,r,m,b){
 const v=obj(x,["siteProjectId","canonicalReleaseSha","canonicalTree","priorSiteSourceSha","newSiteSourceSha","archiveDigest","versionId","deploymentId","evidenceUrl"]),s=r.releasePlan.site;
 if(v.siteProjectId!==s.projectId||v.canonicalReleaseSha!==m.mainSha||v.canonicalTree!==m.mainTree||v.priorSiteSourceSha!==b.priorSiteSourceSha||!sha(v.newSiteSourceSha)||[v.priorSiteSourceSha,v.canonicalReleaseSha].includes(v.newSiteSourceSha)||!digest(v.archiveDigest)||!token(v.versionId,"saved version").startsWith(s.projectId+"~")||v.versionId===s.priorVersionId||!token(v.deploymentId,"deployment").startsWith("appgdep_"))fail("Actual new private Site source, archive and deployment identity required");
 return {...v,evidenceUrl:link(v.evidenceUrl,"publication receipt")};
}
function verified(x,r,m,v){
 const k=obj(x,["siteProjectId","siteOrigin","versionId","deploymentId","siteSourceSha","canonicalReleaseSha","canonicalTree","healthy","ownerOnly","aclRevision","dataPreserved","rollbackVersionId","evidenceUrl"]),s=r.releasePlan.site;
 if(k.siteProjectId!==s.projectId||origin(k.siteOrigin)!==s.origin||k.versionId!==v.versionId||k.deploymentId!==v.deploymentId||k.siteSourceSha!==v.newSiteSourceSha||k.canonicalReleaseSha!==m.mainSha||k.canonicalTree!==m.mainTree||k.healthy!==true||k.ownerOnly!==true||k.aclRevision!==s.aclRevision||k.dataPreserved!==true||k.rollbackVersionId!==s.priorVersionId)fail("Live exact source, rollback, data, health and ACL verification required");
 return {...k,siteOrigin:s.origin,evidenceUrl:link(k.evidenceUrl,"live verification")};
}
// Archive only a proved-not-merged premerge interruption. This is an
// observation, not an owner decision, merge authorization or target change.
export function applyPremergeDeferral(s,p,i,r,input,now,{premergeArchive,coordination,reporterId}={}){
 const x=obj(input,['projectId','issueId','id','revision','candidate','phase','observedAt','priorReleaseDigest','reconciliation']);fresh(x.observedAt,now);
 const old=i.release,proof=coordination?.premerge,w=p.worker;
 if(!old||old.phase!=='blocked'||!Number.isFinite(Date.parse(old.observedAt))||Date.parse(x.observedAt)<=Date.parse(old.observedAt)||Object.keys(old).some(k=>!['reviewId','revision','candidate','plan','blocker','phase','observedAt','recordedAt'].includes(k))||!['platform_contract','platform_confirmation','provider'].includes(old.blocker?.kind)||old.reviewId!==r.id||old.revision!==r.revision||old.candidate!==r.candidate||!eq(old.plan,r.releasePlan)||r.status!=='approved'||r.decision?.authority!=='authenticated-instance-owner'||r.decision.outcome!=='approved'||r.decision.mergeAuthorized!==true||r.decision.normalDeliveryAuthorized!==true||r.decision.promotionRestricted===true||!eq(r.decision.releasePlan,r.releasePlan)||!w||w.taskId!==i.id||w.reporterId!==reporterId||w.phase!=='succeeded'||w.terminal?.outcome!=='succeeded'||w.terminal.seq!==w.lastSeq)fail('Only exact approved blocked-before-merge terminal scope may be archived');
 if(!i.workflow?.coordinationRequired||!proof||coordination.release!==null||proof.prUrl!==r.source.prUrl||proof.candidate!==r.candidate||proof.tree!==r.releasePlan.candidateTree||proof.main!==coordination.main||proof.status!=='diverged'||!premergeArchive||!digest(x.priorReleaseDigest)||premergeArchive.identity.digest!==x.priorReleaseDigest||premergeArchive.identity.reporterId!==reporterId||!eq(premergeArchive.record,old))fail('Fresh independent exact premerge proof and old release digest required');
 const o=obj(x.reconciliation,['outcome','currentMain','evidenceUrl','target','distribution']);
 if(o.outcome!=='not_merged_not_published'||o.currentMain!==proof.main||!sha(o.currentMain))fail('Known actual premerge outcome and current main required');
 const reconciliation={outcome:o.outcome,currentMain:o.currentMain,evidenceUrl:link(o.evidenceUrl,'premerge reconciliation evidence')};
 if(r.releasePlan.policy==='source-only-after-pm'){
  const d=obj(o.distribution,['branch','sourceSha','evidenceUrl']);
  if(o.target!==undefined||d.branch!=='main'||d.branch!==r.releasePlan.branch||d.sourceSha!==proof.main)fail('Exact source-only current distribution required; no live target invented');
  reconciliation.distribution={...d,evidenceUrl:link(d.evidenceUrl,'current source distribution')};
 }else{
  const planTarget=r.releasePlan.target??r.releasePlan.site,t=obj(o.target,['targetId','targetOrigin','releaseRevision','releaseId','sourceSha','healthy','dataPreserved','accessPreserved','rollbackReleaseId','evidenceUrl']);
  if(r.decision.productionAuthorized!==true||o.distribution!==undefined||!planTarget||t.targetId!==(planTarget.id??planTarget.projectId)||origin(t.targetOrigin)!==planTarget.origin||t.sourceSha!==proof.main||t.sourceSha===r.candidate||t.healthy!==true||t.dataPreserved!==true||t.accessPreserved!==true||token(t.releaseId,'observed live release ID')===token(t.rollbackReleaseId,'observed rollback release ID'))fail('Exact current live target, noncandidate source, health, data, access and rollback required');
  token(t.releaseRevision,'observed live target revision');reconciliation.target={...t,targetOrigin:origin(t.targetOrigin),evidenceUrl:link(t.evidenceUrl,'actual target evidence')};
 }
 const archives=i.premergeReleaseArchives??[];
 if(!Array.isArray(archives)||archives.length>=16||archives.some(a=>a.reviewId===r.id||a.eventId===premergeArchive.identity.eventId))fail('Exact release archive already retained or bounded reconciliation required');
 i.premergeReleaseArchives=[...archives,structuredClone(premergeArchive.identity)];delete i.release;
 if(i.workflowCoordination)i.workflowCoordination.release=null;
 i.updatedAt=now;
 const archive={version:1,identity:structuredClone(premergeArchive.identity),record:structuredClone(old),reconciliation,providerProof:structuredClone(coordination),priorCoordinationRelease:premergeArchive.priorCoordinationRelease??null};
 return {event:{summary:'Exact premerge interruption archived; changed candidate requires normal requalification',context:{entityId:i.id,title:i.title,status:'recorded',evidenceUrl:reconciliation.evidenceUrl,premergeReleaseArchive:archive}},receipt:{issueId:i.id,phase:'defer_premerge',archive:archive.identity,executionPermit:false,approval:false}};
}
// Evidence-only, source-scoped reporter. An observation cannot grant external
// execution, assert platform authorization, mutate a project policy or create an owner decision.
export function applyReleaseObservation(s,p,i,r,input,now){
 const x=obj(input,["projectId","issueId","id","revision","candidate","phase","merge","qualification","preparation","publication","verification","blocker","observedAt"]);
 fresh(x.observedAt,now);
 const terminal=p.worker?.taskId===i.id&&p.worker?.phase==="succeeded",adopted=i.adoption?.ownerConfirmedStopped===true&&i.adoption.priorWork?.status==="completed"&&i.adoption.priorWork.candidate===r.candidate&&i.adoption.external?.prHead===r.candidate&&(!p.worker||p.worker.taskId!==i.id&&["succeeded","failed","cancelled"].includes(p.worker.phase));
 if(!r.releasePlan||r.decision?.authority!=="authenticated-instance-owner"||r.decision?.outcome!=="approved"||r.decision.mergeAuthorized!==true||!eq(r.decision.releasePlan,r.releasePlan)||r.checks.some(c=>c.required&&c.status!=="passed")||!terminal&&!adopted)fail("Exact approved release plan and terminal worker required");
 const prev=i.release;
 if(prev&&(prev.reviewId!==r.id||prev.revision!==r.revision||prev.candidate!==r.candidate||!eq(prev.plan,r.releasePlan)))fail("Release plan changed; do not overwrite retained evidence");
 if(prev&&Date.parse(x.observedAt)<=Date.parse(prev.observedAt))fail("Stale release observation");
 const phase=x.phase,path=r.releasePlan.policy==="source-only-after-pm"?["merged","qualified","verified"]:stages,step=path.indexOf(phase),last=path.indexOf(prev?.lastStage);
 if(prev?.phase==="verified")fail("Verified release evidence is immutable");
 if(phase!=="blocked"&&(step<0||step!==last+1))fail("Release phases must progress from actual evidence in order");
 if(phase==="blocked"&&prev?.phase==="blocked")fail("Existing blocker retained; do not repeatedly request approval");
 const next=prev?structuredClone(prev):{reviewId:r.id,revision:r.revision,candidate:r.candidate,plan:structuredClone(r.releasePlan)};
 const field={merged:"merge",qualified:"qualification",prepared:"preparation",publishing:"publication",verified:"verification",blocked:"blocker"}[phase];
 if(!field||!x[field]||["merge","qualification","preparation","publication","verification","blocker"].some(k=>k!==field&&x[k]!==undefined))fail("Exactly one typed release observation required");
 if(phase==="merged")next.merge=mergeProof(x.merge,r,i);
 if(phase==="qualified")next.qualification=qualified(x.qualification,next.merge);
 if(phase==="prepared")next.preparation=r.releasePlan.target?externalPrepared(x.preparation,r,next.merge):prepared(x.preparation,r,next.merge);
 if(phase==="publishing"){if(r.decision.promotionRestricted)fail("Owner explicitly restricted promotion; no normal Production publication");next.publication=r.releasePlan.target?externalPublication(x.publication,r,next.merge,next.preparation):publication(x.publication,r,next.merge,next.preparation);}
 if(phase==="verified")next.verification=r.releasePlan.policy==="source-only-after-pm"?sourceVerified(x.verification,r,next.merge):r.releasePlan.target?externalVerified(x.verification,r,next.merge,next.publication):verified(x.verification,r,next.merge,next.publication);
 if(phase==="blocked"){
   const b=obj(x.blocker,["kind","reason","evidenceUrl"]);
   if(!["platform_confirmation","platform_contract","provider","verification"].includes(b.kind))fail("Unknown release blocker");
   next.blocker={kind:b.kind,reason:text(b.reason,"blocker reason"),evidenceUrl:link(b.evidenceUrl,"blocker evidence")};
 } else {next.lastStage=phase;if(next.blocker){next.priorBlocker=next.blocker;delete next.blocker;}}
 next.phase=phase;next.observedAt=x.observedAt;next.recordedAt=now;i.release=next;i.updatedAt=now;
 p.queueControl.selectedRelease={issueId:i.id,phase,reviewId:r.id,reason:next.blocker?.reason??null,evidenceUrl:next[field].evidenceUrl};
 return {event:{summary:"Attributed exact release observation: "+phase,context:{entityId:i.id,status:phase,evidenceUrl:next[field].evidenceUrl}},receipt:{issueId:i.id,phase,releaseEvidence:next,executionPermit:false,productionAuthorized:r.decision.productionAuthorized===true}};
}
export function releaseProgress(p){
 const v=p.queueControl?.selectedRelease;if(!v||v.issueId!==p.queueControl?.activeIssueId)return null;
 const labels={awaiting_merge:"Awaiting Verified Merge",merged:"Post-Merge Checks",qualified:"Release Preparation",prepared:"Ready To Publish",publishing:"Deploying",verified:"Delivery Verified",blocked:"Release Blocked",restricted:"Promotion Restricted",target_unverified:"Release Target Verification"};
 return {label:labels[v.phase]||"Release Pending",reason:["blocked","restricted","target_unverified"].includes(v.phase)?v.reason||labels[v.phase]:v.phase==="verified"?"Live delivery verified; awaiting exact provider closure":labels[v.phase]||"Release pending",phase:v.phase,evidenceUrl:v.evidenceUrl??null};
}
