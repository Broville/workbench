import {applyReport} from "../../core/report.mjs";
export const fixtureSourcePlan={policy:"source-only-after-pm",branch:"main",policyEvidenceUrl:"https://example.com/fictional-source-policy",candidateTree:"c".repeat(40),candidateEvidenceUrl:"https://example.com/fictional-candidate"};
export async function qualifySource(s,grant,now,issueId){
 const i=s.issues.find(x=>x.id===issueId),r=s.pmReviews.find(x=>x.id===i.pm.id),head=r.candidate,tree=r.releasePlan.candidateTree,main="d".repeat(40),base="e".repeat(40),e="https://example.com/fictional-delivery";
 for(const [n,phase,key,value] of [[1,"merged","merge",{repositoryId:r.source.repositoryId,prUrl:r.source.prUrl,candidate:head,candidateTree:tree,mergeSha:main,mainSha:main,mainTree:tree,parents:[base,head],branch:"main",evidenceUrl:e}],[2,"qualified","qualification",{mainSha:main,mainTree:tree,status:"passed",evidenceUrl:e}],[3,"verified","verification",{releaseSha:main,releaseTree:tree,releaseBranch:"main",distributionVerified:true,evidenceUrl:e}]]){
 const time=new Date(Date.parse(now)+n).toISOString();s=(await applyReport(s,{type:"release.record",projectId:i.projectId,issueId:i.id,id:r.id,revision:r.revision,candidate:head,reportId:"source-qualify-"+i.id+"-"+phase,observedAt:time,phase,[key]:value},{...grant,types:[...grant.types,"release.record"]},{now:time})).state;
 }
 return s;
}
