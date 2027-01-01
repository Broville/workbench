import {patchNotes,patchNotesView} from "./patch-notes.mjs";
// Experimental read-only presentation of the already-authorized owner snapshot.
// Never makes network requests, mutates policy, infers approval, or dispatches work.
const arr=x=>Array.isArray(x)?x:[];
const label=(x,max=180)=>typeof x==="string"?Array.from(x).slice(0,max).join(""):"";
const id=x=>typeof x==="string"&&x.length>0;
const stamp=x=>typeof x==="string"?Date.parse(x):NaN;
const newest=(a,b)=> (stamp(b.updatedAt??b.createdAt)||0)-(stamp(a.updatedAt??a.createdAt)||0)||String(a.id).localeCompare(String(b.id));
const rank={blocked:0,needs_review:1,queued:2,verifying:3,deploying:4,on_hold:5};
const plainStatus={blocked:"Blocked",needs_review:"Needs your review",queued:"Queued",verifying:"Checking",deploying:"Release steps",on_hold:"On hold",idle:"Idle",shelved:"Shelved",closed:"Closed",canceled:"Canceled",working:"Working"};
const cap=(rows,n=12)=>({items:rows.slice(0,n),total:rows.length,omitted:Math.max(0,rows.length-n)});
const href=x=>{try{const u=new URL(x);return u.protocol==="https:"&&!u.username&&!u.password?u.href:null;}catch{return null;}};
function exactChecks(state,a,issues,projects){
  if(a.kind!=="pm_testing")return null;
  const r=arr(state.pmReviews).find(x=>x.id===a.targetId&&x.projectId===a.projectId);
  const i=r&&issues.get(r.issueId);
  const p=projects.get(a.projectId);
  if(!r||!i||!p||r.status!=="pending"||i.pm?.id!==r.id||i.pm?.candidate!==r.candidate||i.pm?.status!=="pending"||i.target?.sourceUrl!==p.sourceUrl||a.actionLabel==="Review Stale Candidate")return {current:false,summary:"Candidate requires fresh review. Do not infer safety.",artifacts:0};
  const required=arr(r.checks).filter(c=>c.required===true);
  const passed=required.filter(c=>c.status==="passed").length;
  return {current:true,summary:required.length?passed+" of "+required.length+" required checks reported passed. Safety beyond those checks is not established.":"No required checks recorded; safety not established.",artifacts:arr(r.artifactIds).length,evidence:href(r.evidenceUrl),research:"Research sources are not structured in this snapshot. Open the review for any citations."};
}
export function managerOffice(state,{connected=false,now=Date.now(),freshMs=120_000,includePatchNotes=false}={}){
  const deck=state?.commandDeck, observed=stamp(state?.observedAt);
  if(!connected||!deck||deck.schemaVersion!==1||!Number.isFinite(observed)||observed>now||now-observed>freshMs)return {available:false,reason:"Current owner snapshot unavailable or stale. Return to Advanced or refresh; no current work status inferred."};
  const projects=new Map(arr(state.projects).filter(p=>id(p.id)).map(p=>[p.id,p]));
  const issues=new Map(arr(state.issues).filter(i=>id(i.id)&&projects.has(i.projectId)).map(i=>[i.id,i]));
  const owner=arr(deck.attention).filter(a=>id(a.targetId)&&projects.has(a.projectId)).map(a=>({id:a.targetId,project:label(projects.get(a.projectId).name),title:label(a.title),action:label(a.actionLabel,80),kind:a.kind,checks:exactChecks(state,a,issues,projects)}));
  const active=[],selected=[];
  for(const w of arr(deck.progress)){
    const p=projects.get(w.projectId);const i=issues.get(w.id);
    if(!p||!i||i.projectId!==p.id||i.batchRootId||p.status==="shelved")continue;
    const expires=stamp(p.worker?.leaseExpiresAt);
    const verified=w.working===true&&p.lifecycle?.activeWorker===true&&p.worker?.phase==="running"&&p.worker?.taskId===w.id&&Number.isFinite(expires)&&now<expires;
    const key=verified?"working":w.presentationStatus?.key==="working"?"verifying":w.presentationStatus?.key;
    const row={id:w.id,project:label(p.name),title:label(w.title),status:plainStatus[key]||"Status unverified",reason:label(w.reason,220),source:href(w.sourceIssue),evidence:href(w.ciEvidenceUrl||w.releaseEvidenceUrl||w.sourceChecks),reviewId:id(w.reviewId)?w.reviewId:null,batchCount:Number.isSafeInteger(w.batchCount)?w.batchCount:1};
    selected.push(row);if(verified)active.push(row);
  }
  const activeIds=new Set(selected.map(w=>w.id));
  const upcoming=[...issues.values()].filter(i=>i.status==="open"&&!i.batchRootId&&!i.plannedBatchId&&!activeIds.has(i.id)&&(i.queued===true||i.queuePending===true||i.presentationStatus?.key==="blocked"))
    .sort((a,b)=>(rank[a.presentationStatus?.key]??8)-(rank[b.presentationStatus?.key]??8)||((a.position??Number.MAX_SAFE_INTEGER)-(b.position??Number.MAX_SAFE_INTEGER))||newest(a,b))
    .map(i=>({id:i.id,project:label(projects.get(i.projectId).name),title:label(i.title),status:plainStatus[i.presentationStatus?.key]||"Queued",reason:label(i.presentationStatus?.reason,220),source:href(i.external?.url)}));
  const completed=[...issues.values()].filter(i=>i.status==="closed"&&i.presentationStatus?.key==="closed").sort(newest)
    .map(i=>({id:i.id,project:label(projects.get(i.projectId).name),title:label(i.title),status:"Closed",reason:"Closure recorded in the authorized Workbench snapshot. Open issue for evidence.",source:href(i.external?.url)}));
  const recommendation=owner.length?["Review the first owner decision",owner[0].title]:selected.some(x=>x.status==="Blocked")?["Inspect the blocked selection",selected.find(x=>x.status==="Blocked").title]:active.length?["Let verified work continue",active[0].title]:upcoming.length?["Review the next queued issue",upcoming[0].title]:["No immediate action","No current selection or queue item is reported."];
  return {available:true,observedAt:state.observedAt,revision:state.revision,active:cap(active),selected:cap(selected.filter(x=>!active.some(a=>a.id===x.id))),decisions:cap(owner),upcoming:cap(upcoming),completed:cap(completed),recommendation,...includePatchNotes?{patchNotes:patchNotes(state,{connected,now,freshMs})}:{}};
}

export function managerOfficeView(model,{el,head,section,empty,link,routeHref,view,selectedProject,onProjectChange}){
  const back=el("a",{class:"button-link",href:"#today"},"Advanced workspace");
  const title=view==="patchNotes"?head("Patch notes","Manager’s Office · What changed, with exact delivery evidence.",back):head("Manager’s Office","Experimental · What happened, what is next, and what needs you.",back);
  if(!model.available)return [title,empty("Status unavailable",model.reason)];
  if(view==="patchNotes")return [title,el("p",{class:"row-meta",text:"Owner snapshot · "+new Date(model.observedAt).toLocaleString()+" · Revision "+model.revision}),patchNotesView(model.patchNotes,{el,section,empty,routeHref,selectedProject,onProjectChange})];
  const count=(value,text)=>el("div",{class:"manager-number"},el("strong",{text:value}),el("span",{text}));
  const header=el("div",{class:"manager-header"},el("span",{class:"row-meta",text:"Owner snapshot · "+new Date(model.observedAt).toLocaleString()+" · Revision "+model.revision}),el("div",{class:"manager-counts"},count(model.active.total,"Verified active"),count(model.upcoming.total,"Queued / blocked"),count(model.decisions.total,"Needs you"),count(model.completed.total,"Closed")));
  const issueRow=r=>el("article",{class:"manager-row","data-manager-issue":r.id},el("div",{class:"manager-row-head"},el("div",{},el("span",{class:"row-meta",text:r.project}),el("h3",{text:r.title})),el("span",{class:"manager-status",text:r.status})),r.reason?el("p",{text:r.reason}):null,el("div",{class:"manager-actions"},el("a",{class:"button-link",href:routeHref("issues",r.id)},"Open issue"),r.reviewId?el("a",{class:"button-link",href:routeHref("reviews",r.reviewId)},"Review"):null,r.source?link("Source",r.source):null,r.evidence?link("Checks / evidence",r.evidence):null));
  const decisionRow=r=>el("article",{class:"manager-row","data-manager-decision":r.id},el("div",{class:"manager-row-head"},el("div",{},el("span",{class:"row-meta",text:r.project}),el("h3",{text:r.title})),el("span",{class:"manager-status",text:"Needs you"})),el("p",{text:"Review the existing exact request. No choice or approval is inferred."}),r.checks?el("div",{class:"manager-evidence"},el("strong",{text:"Safety / evidence"}),el("p",{text:r.checks.summary}),r.checks.research?el("p",{text:r.checks.research}):null,r.checks.artifacts?el("p",{text:r.checks.artifacts+" attached evidence item(s). Open the review for visuals."}):null,r.checks.evidence?link("Evidence source",r.checks.evidence):null):null,el("a",{class:"button-link",href:routeHref("reviews",r.id)},r.action||"Open review"));
  const group=(name,list,renderer,none)=>section(name+" · "+list.total,list.items.length?el("div",{class:"manager-list"},list.items.map(renderer),list.omitted?el("p",{class:"row-meta",text:list.omitted+" more in Advanced workspace"}):null):empty("Nothing to show",none));
  const recommended=el("section",{class:"manager-recommendation"},el("span",{class:"row-meta",text:"RECOMMENDED NEXT STEP"}),el("h2",{text:model.recommendation[0]}),el("p",{text:model.recommendation[1]}),el("p",{class:"row-meta",text:"Recommendation only. The existing review and worker workflows remain authoritative."}));
  if(view==="decisions")return [title,header,group("Waiting on you",model.decisions,decisionRow,"No current owner requests.")];
  if(view==="completed")return [title,header,group("What was done",model.completed,issueRow,"No verified closed issues in the current snapshot.")];
  if(view==="roadmap")return [title,header,recommended,group("Up next",model.upcoming,issueRow,"No queued or blocked unselected issues reported."),group("Selected but not actively working",model.selected,issueRow,"No selected waiting work."),el("p",{class:"row-meta",text:"Managed Workbench issues only. External milestone and dependency coverage is not inferred."})];
  const brief=l=>({items:l.items.slice(0,3),total:l.total,omitted:Math.max(0,l.total-3)});
  return [title,header,recommended,group("Waiting on you",brief(model.decisions),decisionRow,"No current owner requests."),group("Currently working",brief(model.active),issueRow,"No fresh matching worker lease."),group("Up next",brief(model.upcoming),issueRow,"No managed queue item reported."),group("What was done",brief(model.completed),issueRow,"No verified closed issues in the current snapshot."),group("Selected but not actively working",brief(model.selected),issueRow,"No selected waiting work.")];
}
