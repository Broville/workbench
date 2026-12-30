export const projectPalette=["#a8b9f4","#e4a5bf","#83c9cf","#b9a4e7","#d9c5a1","#8fc2a8","#aeb8cd","#d3a99d"];
const known=new Set(["queued","running","waiting","blocked","verified","paused","created","pending","decided","reported","captured","stale","unavailable","verification_pending"]);
const worktypes=new Set(["workstream.create","workstream.update","agent.progress"]);
export function paletteIndex(id){let hash=2166136261;for(const byte of new TextEncoder().encode(id||"")){hash=Math.imul(hash^byte,16777619)>>>0;}return hash%projectPalette.length;}
export function eventView(e,state){
 let {title="",status="",entityId="",nextStep}=e;
 let work=worktypes.has(e.type);
 if(!entityId&&work){
 const suffix=(e.summary||"").match(/^(.*): (queued|running|waiting|blocked|verified|paused)$/);
 const label=e.type==="workstream.create"&&(e.summary||"").startsWith("Queued: ")?e.summary.slice(8):e.type==="workstream.update"?suffix?.[1]:"";
 const matches=label?state.workstreams.filter(w=>w.projectId===e.projectId&&w.title===label):[];
 if(matches.length===1){entityId=matches[0].id;title=label;status=e.type==="workstream.create"?"queued":suffix[2];}
 }
 if(!status){status=e.type==="project.create"?"created":e.type==="review.create"||e.type==="agent.review.request"?"pending":e.type==="review.decide"?"decided":e.type==="capture.create"?"captured":"reported";}
 if(!known.has(status))status="reported";
 const current=work&&entityId?state.workstreams.find(w=>w.id===entityId&&w.projectId===e.projectId):null;
 const currentStep=nextStep===undefined?current?.nextStep||"":"";
 return {...e,title:title||e.summary,status,entityId,entityKey:entityId?(work?"work:":e.type.startsWith("review.")||e.type==="agent.review.request"?"review:":"project:")+(e.projectId||"")+":"+entityId:"",nextStep:nextStep||"",currentStep,project:state.projects.find(p=>p.id===e.projectId)?.name||"Unassigned",palette:paletteIndex(e.projectId)};
}
export function activityGroups(state,raw=false){
 const events=state.events.map((e,i)=>({...eventView(e,state),i})).sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt)||b.i-a.i);
 const groups=[],last=new Map();
 for(const event of events){
 let group=!raw&&event.entityKey?last.get(event.entityKey):null;
 if(group&&Date.parse(group.latest.createdAt)-Date.parse(event.createdAt)<=3600000){group.events.push(event);continue;}
 group={id:event.id,latest:event,events:[event]};groups.push(group);if(!raw&&event.entityKey)last.set(event.entityKey,group);
 }
 return groups.map(g=>({...g,evidence:[...new Set(g.events.map(e=>e.evidenceUrl).filter(Boolean))],reportedVerification:g.latest.status==="verified"?(g.latest.evidenceUrl?"Reported verified · evidence supplied":"Reported verified · no evidence link"):"No verification claimed for this event"}));
}
// Only current actionable cards belong in Review Studio. The ledger remains unchanged.
export function pendingReviewEntries(state){
 return (state?.commandDeck?.attention||[]).filter(a=>a.kind!=="workshop"&&a.actionLabel!=="Review Stale Candidate").filter(a=>{
  const list=a.kind==="issue_draft"?state.issues:a.kind==="pm_testing"?state.pmReviews:a.kind==="question"?state.questions:state.reviews;
  const r=(list||[]).find(x=>x.id===a.targetId&&x.projectId===a.projectId);
  return r&&(a.kind==="issue_draft"?r.status==="draft":r.status==="pending");
 });
}
