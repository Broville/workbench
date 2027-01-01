import {applyReleaseObservation} from "../../core/release.mjs";
export const base=Date.parse("2026-12-30T00:00:00Z"),at=n=>new Date(base+n*1000).toISOString(),now=base+30000;
export const head="1".repeat(40),tree="2".repeat(40),main="3".repeat(40),parent="4".repeat(40),oldSite="5".repeat(40),oldCanonical="6".repeat(40),newSite="7".repeat(40),artifact="8".repeat(64);
const evidence="https://fixture.example/evidence",repo="https://github.com/example/fictional",pr=repo+"/pull/7";
const target={id:"fictional-target",origin:"https://fixture.example",priorRevision:"old",priorReleaseId:"release-v1",policyEvidenceUrl:evidence};
const site={projectId:"appgprj_fictional",origin:"https://fixture.example",priorSiteSourceSha:oldSite,priorCanonicalSha:oldCanonical,priorVersionId:"appgprj_fictional~v1",aclRevision:1};
export const summary={revision:1,candidate:head,summary:"Patch notes\nAdded: A fictional dashboard.\nRemoved: An outdated sample menu.\nFixed: An invented sorting bug.",whatToTest:[],limitations:[]};
const plan=policy=>({policy,candidateTree:tree,policyEvidenceUrl:evidence,candidateEvidenceUrl:evidence,...policy==="current-main-after-pm"?{site}:policy==="existing-production-after-pm"?{branch:"main",target}:{branch:"main"}});
export function fixture(policy="existing-production-after-pm") {
 const p={id:"fictional-project",name:"Fictional Project",sourceUrl:repo,identity:{provider:"github",externalId:"101"},worker:{taskId:"issue-1",phase:"succeeded"},queueControl:{}};
 const i={id:"issue-1",projectId:p.id,title:"RAW ISSUE TITLE – never displayed",body:"RAW PRIVATE BODY",target:{sourceUrl:repo,identity:p.identity},external:{externalId:"issue-external",url:repo+"/issues/7"},draftRevision:1,status:"open",pm:{id:"review-1",revision:1,candidate:head,status:"approved"}};
 const r={id:"review-1",projectId:p.id,issueId:i.id,source:{provider:"github",repositoryId:p.identity.externalId,externalId:i.external.externalId,prUrl:pr,target:i.target},candidate:head,revision:1,kind:"pm_testing",status:"approved",createdAt:at(0),ownerSummary:structuredClone(summary),releasePlan:plan(policy),changes:["RAW PRIVATE CHANGE"],checks:[{required:true,status:"passed"}],decision:{authority:"authenticated-instance-owner",outcome:"approved",revision:1,candidate:head,mergeAuthorized:true,productionAuthorized:policy!=="source-only-after-pm",createdAt:at(1)}};
 r.decision.releasePlan=structuredClone(r.releasePlan);r.decision.ownerSummary=structuredClone(r.ownerSummary);
 const s={revision:1,observedAt:at(30),projects:[p,{id:"empty-project",name:"Empty Demo",sourceUrl:"https://example.test/empty",identity:{provider:"github",externalId:"202"}}],issues:[i],pmReviews:[r],commandDeck:{schemaVersion:1,progress:[],attention:[]}};
 let step=2;
 const observe=(phase,key,body)=>{const time=at(step++);return applyReleaseObservation(s,p,i,r,{projectId:p.id,issueId:i.id,id:r.id,revision:r.revision,candidate:r.candidate,phase,[key]:body,observedAt:time},time);};
 const merge=()=>observe("merged","merge",{repositoryId:p.identity.externalId,prUrl:pr,candidate:head,candidateTree:tree,mergeSha:main,mainSha:main,mainTree:tree,parents:[parent,head],branch:"main",evidenceUrl:evidence});
 const qualify=()=>observe("qualified","qualification",{mainSha:main,mainTree:tree,status:"passed",evidenceUrl:evidence});
 const publish=()=>{
  if(policy==="source-only-after-pm")throw Error("No production for source-only");
  if(policy==="current-main-after-pm"){
   observe("prepared","preparation",{siteProjectId:site.projectId,siteOrigin:site.origin,priorSiteSourceSha:oldSite,priorCanonicalSha:oldCanonical,priorVersionId:site.priorVersionId,aclRevision:1,canonicalReleaseSha:main,canonicalTree:tree,trackedBytesDigest:artifact,privateOverlayPreserved:true,evidenceUrl:evidence});
   observe("publishing","publication",{siteProjectId:site.projectId,canonicalReleaseSha:main,canonicalTree:tree,priorSiteSourceSha:oldSite,newSiteSourceSha:newSite,archiveDigest:artifact,versionId:"appgprj_fictional~v2",deploymentId:"appgdep_fictional",evidenceUrl:evidence});
  }else{
   observe("prepared","preparation",{targetId:target.id,targetOrigin:target.origin,priorRevision:target.priorRevision,priorReleaseId:target.priorReleaseId,releaseSha:main,releaseTree:tree,artifactDigest:artifact,evidenceUrl:evidence});
   observe("publishing","publication",{targetId:target.id,releaseSha:main,releaseTree:tree,artifactDigest:artifact,releaseId:"release-v2",deploymentId:"deployment-v2",evidenceUrl:evidence});
  }
 };
 const verify=()=>{
  if(policy==="source-only-after-pm")observe("verified","verification",{releaseSha:main,releaseTree:tree,releaseBranch:"main",distributionVerified:true,evidenceUrl:evidence});
  else if(policy==="current-main-after-pm")observe("verified","verification",{siteProjectId:site.projectId,siteOrigin:site.origin,versionId:"appgprj_fictional~v2",deploymentId:"appgdep_fictional",siteSourceSha:newSite,canonicalReleaseSha:main,canonicalTree:tree,healthy:true,ownerOnly:true,aclRevision:1,dataPreserved:true,rollbackVersionId:site.priorVersionId,evidenceUrl:evidence});
  else observe("verified","verification",{targetId:target.id,targetOrigin:target.origin,releaseId:"release-v2",deploymentId:"deployment-v2",releaseSha:main,releaseTree:tree,artifactDigest:artifact,healthy:true,dataPreserved:true,accessPreserved:true,rollbackReleaseId:target.priorReleaseId,evidenceUrl:evidence});
 };
 return {s,p,i,r,merge,qualify,publish,verify};
}
