import {evidenceCandidateCurrent,questionScopeCurrent} from "./pm-review.mjs";
// One shared read projection for the owner-facing command deck. No dispatch authority.
const priorities={issue_draft:0,pm_testing:1,question:2,visual:3};
export function commandDeck(state){
 const attention=[],projects=state.projects||[];
 const add=(r,kind,label)=>{if(!projects.some(p=>p.id===r.projectId))return;attention.push({id:kind+":"+r.id,targetId:r.id,projectId:r.projectId,title:r.title,kind,actionLabel:label,createdAt:r.createdAt||r.updatedAt||""})};
 for(const x of state.issues||[])if(x.status==="draft")add(x,"issue_draft","Review Issue Draft");
 for(const x of state.pmReviews||[])if(x.status==="pending"){const current=(state.issues||[]).find(i=>i.id===x.issueId);const project=projects.find(p=>p.id===x.projectId);const actionable=current?.pm?.id===x.id&&current.pm.status==="pending"&&current.pm.candidate===x.candidate&&current.target?.sourceUrl===project?.sourceUrl&&(x.candidateType==="evidence_only"?evidenceCandidateCurrent(state,project,current,x):x.source?.provider!=="github"||current.external?.prHead===x.candidate);add(x,"pm_testing",actionable?"Open Showcase":"Review Stale Candidate");}
 for(const x of state.questions||[])if(x.status==="pending"&&questionScopeCurrent(state,projects.find(p=>p.id===x.projectId)||{},x))add(x,"question","Answer Question");
 for(const x of state.reviews||[])if(x.status==="pending")add(x,"visual","Compare Options");
 attention.sort((a,b)=>priorities[a.kind]-priorities[b.kind]||a.createdAt.localeCompare(b.createdAt)||a.id.localeCompare(b.id));
 return {schemaVersion:1,attention,projectActions:projects.map(p=>{
   const pending=attention.filter(x=>x.projectId===p.id),activeIssue=(state.issues||[]).find(x=>x.id===p.queueControl?.activeIssueId&&x.projectId===p.id);
   const queue=(state.issues||[]).filter(x=>x.projectId===p.id&&x.queued===true);
   const next=pending[0]||null;
   return {projectId:p.id,attentionCount:pending.length,nextAction:next,activeIssueId:activeIssue?.id||null,activeIssueTitle:activeIssue?.title||null,queuedCount:queue.length,sourceIssue:activeIssue?.external?.url||null,sourcePR:activeIssue?.external?.prUrl||null,sourceChecks:activeIssue?.external?.checksUrl||null,ownerDecisionMissing:p.worker?.taskId===activeIssue?.id&&p.worker?.phase==="paused"&&p.worker?.hold?.ownerInputRequired===true&&!((state.questions||[]).some(q=>q.projectId===p.id&&q.scope&&questionScopeCurrent(state,p,q)&&["pending","answered"].includes(q.status)))};
 })};
}
