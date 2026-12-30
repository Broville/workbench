// Attributed exact Guide evidence; never creates a review, deployment, or external authority.
import {APIError} from './state.mjs';
import {coverageEvidenceFresh,sameCanonicalGuideUrl} from './guide-link.mjs';
const fail=(m,status=409)=>{throw new APIError(m,status)};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const sha=v=>typeof v==='string'&&/^[a-f0-9]{40}$/.test(v);
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const text=(v,max=500)=>typeof v==='string'&&v.trim().length>0&&v.length<=max;
const https=v=>{try{const u=new URL(v);return text(v,2048)&&u.protocol==='https:'&&!u.username&&!u.password}catch{return false}};
const exact=(o,fields)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>fields.includes(k));
const identity=(a,b)=>a?.provider===b?.provider&&a?.externalId===b?.externalId&&!!b?.externalId;
const bound=(p,x)=>identity(x?.identity,p.identity)&&x?.sourceUrl===p.sourceUrl;
const fresh=(v,now,age=60000)=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&Math.abs(Date.parse(v)-Date.parse(now))<=age;
const workerOf=w=>({runId:w.runId,generation:w.generation,reporterId:w.reporterId});
const externalGuide=p=>bound(p,p.guideLink?.known)&&https(p.guideLink.known.url)?p.guideLink.known.url:null;
const nativeGuide=p=>Array.isArray(p.guide?.environments)&&p.guide.environments.length>0?'/field-guide/index.html?project='+encodeURIComponent(p.id):null;
const knownGuide=p=>externalGuide(p)||nativeGuide(p);
const guideRevision=p=>externalGuide(p)?p.guideLink.revision:p.guide?.revision;
const codeScope=(p,root,external=root.external)=>p.worker?.taskId===root.id&&p.worker.deliveryPolicyVersion===1&&p.identity?.provider==='github'&&external?.provider==='github'&&!external.noCode&&sha(external.prHead)&&https(external.prUrl);
const applicable=(p,root,external=root.external)=>codeScope(p,root,external)&&knownGuide(p);
const required=(p,root)=>codeScope(p,root)&&Boolean(knownGuide(p)||root.guideDelivery);
const selected=(p,root)=>p.queueControl?.activeIssueId===root.id&&root.projectId===p.id&&root.status==='open'&&!root.retirement&&bound(p,root.target)&&root.approval?.draftRevision===root.draftRevision&&root.approval.authority==='authenticated-instance-owner'&&!p.shelfRequested&&p.status!=='shelved';
function membership(s,p,root,{closure=false}={}){
 const b=p.queueControl?.activeBatch,ids=b?.issueIds??[root.id];
 if(b&&b.rootIssueId!==root.id||!Array.isArray(ids)||ids[0]!==root.id)fail('Exact Guide delivery batch root required');
 return ids.map(id=>{const i=(s.issues||[]).find(x=>x.id===id&&x.projectId===p.id);if(!i||!bound(p,i.target)||i.approval?.draftRevision!==i.draftRevision||i.approval?.authority!=='authenticated-instance-owner'||!['open',...(closure?['closed']:[])].includes(i.status)||!i.external?.externalId||i.external.prUrl!==root.external.prUrl||i.external.prHead!==root.external.prHead)fail('Guide coverage requires the exact approved shared PR and every batch member');return {issueId:id,draftRevision:i.draftRevision,externalId:i.external.externalId};});
}
// The first verified PR receipt establishes a visible pending work obligation. No
// old worker is migrated and no current or historical review record is overwritten.
export function trackGuideCandidate(p,root,external){
 const guideUrl=applicable(p,root,external);if(!guideUrl||p.queueControl?.activeIssueId!==root.id)return null;
 const base={candidate:external.prHead,prUrl:external.prUrl,guideUrl,worker:workerOf(p.worker)};
 const prior=root.guideDelivery;
 if(prior&&Object.entries(base).every(([k,v])=>(k==='guideUrl'?sameCanonicalGuideUrl(prior[k],v):same(prior[k],v))))return prior;
 root.guideDelivery={...base,trackedGuideLinkRevision:guideRevision(p),status:'pending'};
 return root.guideDelivery;
}
function exactContext(s,p,root,input,grant,now){
 if(!applicable(p,root)||!selected(p,root)||!grant.projects?.includes(p.id)||!grant.types?.includes('delivery.guide')||p.worker.reporterId!==grant.id||input.projectId!==p.id||input.issueId!==root.id||input.runId!==p.worker.runId||input.generation!==p.worker.generation||!['running','paused','hold_ready','resume_requested','succeeded'].includes(p.worker.phase))fail('Guide delivery report outside exact selected worker scope',403);
 if(!fresh(input.observedAt,now)||input.candidate!==root.external.prHead||input.prUrl!==root.external.prUrl||!sha(input.candidateTree)||!sameCanonicalGuideUrl(input.guideUrl,knownGuide(p))||input.guideLinkRevision!==guideRevision(p)||!https(input.evidenceUrl))fail('Fresh exact Guide candidate, canonical link revision, tree and evidence required');
 const members=membership(s,p,root);if(!same(input.batchIssueIds,members.map(x=>x.issueId)))fail('Exact Guide delivery batch membership required');
 const tracked=root.guideDelivery;if(!tracked||tracked.candidate!==input.candidate||tracked.prUrl!==input.prUrl||!sameCanonicalGuideUrl(tracked.guideUrl,input.guideUrl)||!same(tracked.worker,workerOf(p.worker)))fail('Guide candidate must first be tracked from actual PR receipt');
 return {tracked,members};
}
function releaseIdentity(root,r){
 const release=root.release,v=release?.verification,m=release?.merge;
 if(!r?.releasePlan||r.status!=='approved'||r.decision?.authority!=='authenticated-instance-owner'||r.decision?.outcome!=='approved'||r.decision?.mergeAuthorized!==true||!same(r.decision.releasePlan,r.releasePlan)||r.decision?.promotionRestricted||release?.phase!=='verified'||release.reviewId!==r.id||release.candidate!==r.candidate||!same(release.plan,r.releasePlan)||!sha(m?.mainSha)||m.mainTree!==r.releasePlan.candidateTree)fail('Guide Production evidence requires exact independently verified normal release');
 const source=v?.canonicalReleaseSha??v?.releaseSha,tree=v?.canonicalTree??v?.releaseTree;
 if(source!==m.mainSha||tree!==m.mainTree)fail('Guide Production source must match actual verified release');
 const sourceOnly=r.releasePlan.policy==='source-only-after-pm';
 if(sourceOnly?v.distributionVerified!==true:!text(v.deploymentId,200))fail('Guide source-only or actual deployment identity is required');
 return {source,tree,sourceOnly,deploymentId:sourceOnly?null:v.deploymentId};
}
function exactCoverage(s,p,c,{source,tree,phase,sourceOnly,deploymentId},now){
 if(!exact(c,['environment','release','source','tree','deploymentId','guideRevision','guideDigest','mode','reason','reusedSource','reusedDeploymentId'])||!text(c.environment,100)||!text(c.release,150)||c.source!==source||c.tree!==tree||!text(c.guideRevision,150)||!digest(c.guideDigest)||!['complete','no_visible_change','source_only'].includes(c.mode))fail('Guide coverage must seal the exact verified source, tree, release and Guide revision/digest');
 const o=externalGuide(p)?p.guideLink.observation:null;
 const native=nativeGuide(p)&&!externalGuide(p),inventory=p.guide?.inventory;
 const archives=(s.guideRecords||[]).filter(x=>x.projectId===p.id&&x.kind==='release'&&x.complete===true);
 if(!native&&(!bound(p,o)||o.status!=='exists'||!sameCanonicalGuideUrl(o.url,knownGuide(p))||!['owner_verified','public_verified'].includes(o.access)||!fresh(o.observedAt,now,86400000)))fail('Fresh verified canonical Guide access and coverage required');
 const nativeArchive=native?archives.find(x=>{const a=p.guide.availability?.[c.environment],i=inventory?.environments?.[c.environment];return x.environment===c.environment&&x.key===a?.archiveId&&a.status==='verified'&&a.manifestDigest===x.manifestDigest&&x.manifestDigest===c.guideDigest&&x.version===c.release&&x.guideVersion===c.guideRevision&&x.sourceCommit===source&&i?.status==='observed'&&i.buildId===x.buildId}):null;
 if(native&&!nativeArchive)fail('Native canonical Guide must have an actual matching complete current archive and observed environment');
 const environment=c.environment.toLowerCase();
 if(phase==='production'&&!sourceOnly&&environment!=='production'||phase==='candidate'&&!['canary','canary (qa)','qa','source'].includes(environment)||sourceOnly&&environment!=='source')fail('Guide coverage must identify the actual delivery environment');
 if(environment==='source'&&c.mode!=='source_only')fail('Source environment cannot assert a live Guide deployment');
 if(sourceOnly){if(c.mode!=='source_only'||c.deploymentId!==undefined||!text(c.reason))fail('Source-only Guide requires explicit non-live reason and no fictitious deployment');}
 else if(c.mode==='source_only'){
  if(phase!=='candidate'||environment!=='source'||c.deploymentId!==undefined||!text(c.reason))fail('Source-only candidate must state actual non-live qualification');
 }else if(c.mode==='complete'){
  if(!text(c.deploymentId,200)||phase==='production'&&c.deploymentId!==deploymentId)fail('Complete Guide coverage requires actual matching deployment identity');
 }else{
  if(!text(c.reason)||!sha(c.reusedSource)||!text(c.reusedDeploymentId,200)||c.reusedSource===c.source||!(native?archives.some(x=>x.sourceCommit===c.reusedSource&&x.buildId===c.reusedDeploymentId):(o?.coverage||[]).some(x=>x.source===c.reusedSource&&x.deploymentId===c.reusedDeploymentId&&['current','historical','candidate'].includes(x.status)&&sha(x.tree)&&digest(x.guideDigest)&&text(x.guideRevision,150))))fail('No-visible-change Guide requires verified existing screens, prior exact source and explicit reason');
  if(phase==='production'&&c.deploymentId!==deploymentId||phase==='candidate'&&c.deploymentId!==undefined&&c.deploymentId!==c.reusedDeploymentId)fail('No-visible-change must not invent another deployment');
 }
 if(native){if(phase==='candidate'&&c.mode==='complete'&&c.deploymentId!==nativeArchive.buildId)fail('Native candidate Guide must match observed immutable build identity');return {...structuredClone(c),coverageEvidenceUrl:inventory.environments[c.environment].evidenceUrl,access:'owner_verified',nativeArchiveId:nativeArchive.key};}
 const deployment=c.mode==='source_only'?undefined:c.deploymentId??c.reusedDeploymentId;
 const matching=(o.coverage||[]).find(x=>x.environment===c.environment&&x.release===c.release&&x.source===source&&x.tree===tree&&x.guideRevision===c.guideRevision&&x.guideDigest===c.guideDigest&&x.deploymentId===deployment&&coverageEvidenceFresh(o,x,now)&&(phase==='production'?x.status==='current':['current','candidate'].includes(x.status))&&https(x.evidenceUrl));
 if(!matching)fail('Matching current Guide coverage for the exact environment and source is missing');
 return {...structuredClone(c),coverageEvidenceUrl:matching.evidenceUrl,access:o.access};
}
export function guideDeliveryReport(s,p,root,input,now,grant){
 if(!exact(input,['type','projectId','issueId','reportId','observedAt','phase','status','runId','generation','batchIssueIds','candidate','prUrl','candidateTree','guideUrl','guideLinkRevision','evidenceUrl','reason','coverage'])||!['candidate','production'].includes(input.phase)||!['verified','blocked'].includes(input.status))fail('Unsupported Guide delivery report',400);
 const {tracked,members}=exactContext(s,p,root,input,grant,now),phase=input.phase;
 const field=phase==='candidate'?'candidateObservation':'production';const prior=tracked[field];if(prior&&Date.parse(input.observedAt)<=Date.parse(prior.observedAt))fail('Stale Guide delivery observation');
 const r=(s.pmReviews||[]).find(x=>x.id===root.pm?.id&&x.issueId===root.id&&x.projectId===p.id);
 let release=null;if(phase==='production'){if(!tracked.candidateProof||!r||r.candidate!==tracked.candidate||r.releasePlan?.candidateTree!==input.candidateTree||r.guideDelivery?.candidate!==tracked.candidate)fail('Production Guide requires exact retained PM candidate Guide evidence');release=releaseIdentity(root,r);}
 if(phase==='candidate'&&r?.status==='approved')fail('Approved candidate Guide snapshot is immutable');
 if(input.status==='blocked'&&(!text(input.reason,1000)||input.coverage!==undefined))fail('Blocked Guide report requires actual reason/evidence without claimed qualification');
 if(input.status==='verified'&&input.reason!==undefined)fail('Record coverage reason within exact Guide evidence',400);
 const detail={status:input.status,phase,candidate:input.candidate,candidateTree:input.candidateTree,prUrl:input.prUrl,guideUrl:input.guideUrl,guideLinkRevision:input.guideLinkRevision,worker:workerOf(p.worker),members,evidenceUrl:input.evidenceUrl,observedAt:input.observedAt,recordedAt:now,...input.status==='blocked'?{reason:input.reason}:{coverage:exactCoverage(s,p,input.coverage,{source:release?.source??input.candidate,tree:release?.tree??input.candidateTree,phase,sourceOnly:release?.sourceOnly??false,deploymentId:release?.deploymentId??null},now)}};
 tracked[field]=detail;tracked.status=input.status==='blocked'?'blocked':phase==='candidate'?'candidate_verified':'production_verified';
 if(phase==='candidate'){if(input.status==='verified')tracked.candidateProof=structuredClone(detail);else delete tracked.candidateProof;}
 root.updatedAt=now;
 return {event:{summary:'Exact '+phase+' Guide coverage '+input.status,context:{entityId:root.id,title:root.title??'Guide delivery',status:tracked.status,evidenceUrl:input.evidenceUrl,guideDelivery:structuredClone(detail)}},receipt:{issueId:root.id,guideDelivery:structuredClone(tracked),executionPermit:false,approval:false}};
}
export function requireCandidateGuide(s,p,root,candidate,candidateTree,guideUrl,now){
 if(!required(p,root))return null;
 const d=root.guideDelivery,c=d?.candidateProof;
 if(!d||d.status!=='candidate_verified'||!c||c.status!=='verified'||c.candidate!==candidate||c.candidateTree!==candidateTree||!sameCanonicalGuideUrl(c.guideUrl,guideUrl)||!sameCanonicalGuideUrl(guideUrl,knownGuide(p))||c.prUrl!==root.external.prUrl||c.guideLinkRevision!==guideRevision(p)||!same(c.worker,workerOf(p.worker))||!same(c.members,membership(s,p,root)))fail('Matching complete candidate Guide coverage required before PM Testing');
 if(now){const {coverageEvidenceUrl,access,nativeArchiveId,...coverage}=c.coverage;exactCoverage(s,p,coverage,{source:candidate,tree:candidateTree,phase:'candidate',sourceOnly:false,deploymentId:null},now);}
 return structuredClone(c);
}
export function requireReleaseGuide(s,p,root,r,now){
 if(!required(p,root))return null;
 const d=root.guideDelivery,c=d?.production;
 if(!r?.guideDelivery||r.guideDelivery.candidate!==r.candidate||!same(r.guideDelivery,d?.candidateProof)||d?.status!=='production_verified'||c?.status!=='verified'||c.candidate!==r.candidate||c.candidateTree!==r.releasePlan?.candidateTree||!sameCanonicalGuideUrl(c.guideUrl,knownGuide(p))||c.guideLinkRevision!==guideRevision(p)||!same(c.members,membership(s,p,root,{closure:true})))fail('Matching verified Production or source-only Guide coverage required before issue closure');
 const a=releaseIdentity(root,r);if(c.coverage.source!==a.source||c.coverage.tree!==a.tree||(!a.sourceOnly&&c.coverage.deploymentId!==a.deploymentId))fail('Guide release must match exact verified deployment');
 if(now){const {coverageEvidenceUrl,access,nativeArchiveId,...coverage}=c.coverage;exactCoverage(s,p,coverage,{...a,phase:'production'},now);}
 return structuredClone(c);
}
