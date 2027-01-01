// Read-only projection of the already-authorized Workbench owner snapshot.
// This module never fetches, invokes workers, changes review records, or
// infers current installation/deployment from issue closure or PR text.
const categories=["Added","Changed","Fixed","Removed","Security"];
const list=x=>Array.isArray(x)?x:[];
const token=x=>typeof x==="string"&&/^[A-Za-z0-9][A-Za-z0-9._:~-]{0,199}$/.test(x);
const sha=x=>typeof x==="string"&&/^[a-f0-9]{40}$/.test(x);
const digest=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const same=(a,b)=>a!=null&&b!=null&&JSON.stringify(a)===JSON.stringify(b);
const timestamp=(x,limit)=>typeof x==="string"&&x.endsWith("Z")&&Number.isFinite(Date.parse(x))&&Date.parse(x)<=limit?new Date(x).toISOString():null;
const safeLabel=x=>typeof x==="string"&&x.trim()&&!/[\p{Cc}\p{Cf}<>]/u.test(x)?Array.from(x.trim()).slice(0,120).join(""):"Unnamed project";
const emptyNotes=()=>Object.fromEntries(categories.map(k=>[k,[]]));
const noteKey=value=>value.normalize("NFKC").toLowerCase().replace(/ß/g,"ss").replace(/ς/g,"σ");
const sensitive=/(https?:\/\/|file:|bearer\s|gh[pousr]_[A-Za-z0-9_]+|sk-[A-Za-z0-9_-]{8,}|AKIA[A-Z0-9]{16}|password\s*[:=]|token\s*[:=]|[/\\][A-Za-z0-9_.-]+[/\\]|javascript:|data:|mailto:|ftp:|\bwww\.|[\w.+-]+@[\w.-]+\.[A-Za-z]{2,})/i;
const uniqueMap=(records,key)=>{
 const map=new Map(),duplicate=new Set();
 for(const r of list(records)){if(!r||!token(r[key]))continue;const id=r[key];if(map.has(id))duplicate.add(id);else map.set(id,r);}
 for(const id of duplicate)map.delete(id);
 return map;
};
// Deliberate opt-in grammar in the existing exact owner-facing review summary.
// No markdown rendering, HTML, links, raw worker/issue text, inferred categories,
// pasted paths or free-form prose. Invalid blocks fail closed rather than
// displaying a partially interpreted note. Owner summary remains unchanged.
export function authoredPatchNotes(summary,binding){
 if(!summary||Object.entries(binding).some(([k,v])=>summary[k]!==v)||typeof summary.summary!=="string"||summary.summary.length>1600)return null;
 const lines=summary.summary.split(/\r?\n/).filter(v=>v.trim());
 if(lines[0]?.trim()!=="Patch notes"||lines.length<2||lines.length>21)return null;
 const out=emptyNotes(),seen=new Map();
 for(const line of lines.slice(1)){
  const m=line.match(/^(Added|Changed|Fixed|Removed|Security): ([^\r\n]+)$/);
  if(!m)return null;
  const value=m[2];
  if(!value||value!==value.trim()||Array.from(value).length>240||/[<>`\[\]{}]/u.test(value)||Array.from(value).some(ch=>ch!==" "&&/[\p{C}\p{Z}]/u.test(ch))||sensitive.test(value))return null;
  const key=noteKey(value),prior=seen.get(key);
  if(prior&&prior!==m[1])return null;
  if(!prior){seen.set(key,m[1]);out[m[1]].push(value);}
 }
 return out;
}
const approved=r=>r.status==="approved"&&r.decision?.authority==="authenticated-instance-owner"&&r.decision?.outcome==="approved"&&r.decision?.candidate===r.candidate&&r.decision?.revision===r.revision;
const current=(i,r)=>i.pm?.id===r.id&&i.pm?.revision===r.revision&&i.pm?.candidate===r.candidate&&i.pm?.status===r.status;
function sourceBound(p,i,r){
 const source=r.source;
 return !!source&&p.id===i.projectId&&r.projectId===p.id&&r.issueId===i.id&&source.provider===p.identity?.provider&&
   source.repositoryId===p.identity?.externalId&&source.externalId===i.external?.externalId&&
   i.target?.sourceUrl===p.sourceUrl&&source.target?.sourceUrl===p.sourceUrl&&
   source.target?.identity?.externalId===p.identity?.externalId&&i.target?.identity?.externalId===p.identity?.externalId;
}
function mergeBound(r,x){
 const m=x?.merge,plan=r.releasePlan;
 return approved(r)&&r.decision.mergeAuthorized===true&&same(r.decision.releasePlan,plan)&&same(x?.plan,plan)&&
   x?.reviewId===r.id&&x.revision===r.revision&&x.candidate===r.candidate&&
   r.source.provider==="github"&&sha(r.candidate)&&sha(plan?.candidateTree)&&m?.repositoryId===r.source.repositoryId&&m?.prUrl===r.source.prUrl&&
   m?.candidate===r.candidate&&m?.candidateTree===plan.candidateTree&&sha(m?.mergeSha)&&m.mainSha===m.mergeSha&&m.mainTree===plan.candidateTree&&
   m.mergeSha!==r.candidate&&Array.isArray(m.parents)&&m.parents.length===2&&sha(m.parents[0])&&m.parents[1]===r.candidate&&
   (plan.branch?m.branch===plan.branch:m.branch===undefined||m.branch==="main");
}
function qualifiedBound(x){const q=x?.qualification,m=x?.merge;return q?.status==="passed"&&q.mainSha===m?.mainSha&&q.mainTree===m?.mainTree;}
function verifiedDelivery(r,x){
 const plan=r.releasePlan,m=x.merge,v=x.verification,b=x.preparation,pub=x.publication;
 if(x.phase!=="verified"||x.lastStage!=="verified"||!qualifiedBound(x)||!v)return null;
 if(plan.policy==="source-only-after-pm"){
  return !plan.target&&!plan.site&&v.releaseSha===m.mainSha&&v.releaseTree===m.mainTree&&v.releaseBranch===plan.branch&&v.distributionVerified===true?
   {status:"source_verified",label:"Source delivery verified",detail:"Source distribution was verified. No live deployment or installation is established.",identity:"source"}:null;
 }
 if(r.decision.productionAuthorized!==true||r.decision.promotionRestricted===true||!b||!pub)return null;
 if(plan.policy==="existing-production-after-pm"){
  const t=plan.target;
  if(!t||b.targetId!==t.id||b.targetOrigin!==t.origin||b.priorRevision!==t.priorRevision||b.priorReleaseId!==t.priorReleaseId||b.releaseSha!==m.mainSha||b.releaseTree!==m.mainTree||!digest(b.artifactDigest)||
   pub.targetId!==t.id||pub.releaseSha!==m.mainSha||pub.releaseTree!==m.mainTree||pub.artifactDigest!==b.artifactDigest||!token(pub.releaseId)||pub.releaseId===t.priorReleaseId||!token(pub.deploymentId)||
   v.targetId!==t.id||v.targetOrigin!==t.origin||v.releaseId!==pub.releaseId||v.deploymentId!==pub.deploymentId||v.releaseSha!==m.mainSha||v.releaseTree!==m.mainTree||v.artifactDigest!==pub.artifactDigest||
   v.healthy!==true||v.dataPreserved!==true||v.accessPreserved!==true||v.rollbackReleaseId!==t.priorReleaseId)return null;
  return {status:"live_verified",label:"Live delivery verified",detail:"The exact target was verified at the recorded time. Current live state and device installation are not established.",rollback:"Prior rollback reference retained; restoration not recorded.",identity:"target:"+t.id+":"+pub.releaseId};
 }
 if(plan.policy!=="current-main-after-pm")return null;
 const s=plan.site;
 if(!s||b.siteProjectId!==s.projectId||b.siteOrigin!==s.origin||b.priorSiteSourceSha!==s.priorSiteSourceSha||b.priorCanonicalSha!==s.priorCanonicalSha||b.priorVersionId!==s.priorVersionId||b.aclRevision!==s.aclRevision||b.canonicalReleaseSha!==m.mainSha||b.canonicalTree!==m.mainTree||!digest(b.trackedBytesDigest)||b.privateOverlayPreserved!==true||
  pub.siteProjectId!==s.projectId||pub.canonicalReleaseSha!==m.mainSha||pub.canonicalTree!==m.mainTree||pub.priorSiteSourceSha!==b.priorSiteSourceSha||!sha(pub.newSiteSourceSha)||[b.priorSiteSourceSha,m.mainSha].includes(pub.newSiteSourceSha)||!digest(pub.archiveDigest)||!token(pub.versionId)||pub.versionId===s.priorVersionId||!token(pub.deploymentId)||
  v.siteProjectId!==s.projectId||v.siteOrigin!==s.origin||v.versionId!==pub.versionId||v.deploymentId!==pub.deploymentId||v.siteSourceSha!==pub.newSiteSourceSha||v.canonicalReleaseSha!==m.mainSha||v.canonicalTree!==m.mainTree||v.healthy!==true||v.ownerOnly!==true||v.aclRevision!==s.aclRevision||v.dataPreserved!==true||v.rollbackVersionId!==s.priorVersionId)return null;
 return {status:"live_verified",label:"Live delivery verified",detail:"The exact private target was verified at the recorded time. Current live state and device installation are not established.",rollback:"Prior rollback reference retained; restoration not recorded.",identity:"site:"+s.projectId+":"+pub.versionId};
}
function classification(i,r,limit){
 if(r.candidateType==="evidence_only"){
  if(!current(i,r)||!approved(r))return null;
  return {status:"evidence_only",label:"Evidence-only review",detail:"Research or reviewed evidence; no code delivery established.",identity:r.id,version:null,date:timestamp(r.decision.createdAt,limit),notes:false};
 }
 const x=i.release;
 if(mergeBound(r,x)&&["merged","qualified","prepared","publishing","verified","blocked"].includes(x.phase)&&["merged","qualified","prepared","publishing","verified"].includes(x.lastStage)&&timestamp(x.observedAt,limit)){
  const valid=verifiedDelivery(r,x);
  if(valid)return {...valid,version:x.merge.mainSha,date:timestamp(x.observedAt,limit),notes:true};
  // Even a partial or inconsistent later receipt cannot strengthen exact merge evidence.
  return {status:"source_merged",label:"Source merged",detail:"An exact source merge is recorded. Live delivery and installation are not verified by this record.",identity:"source",version:x.merge.mainSha,date:timestamp(x.observedAt,limit),notes:true};
 }
 if(!current(i,r)||!["pending","approved","changes_requested"].includes(r.status))return null;
 return {status:"candidate",label:r.status==="changes_requested"?"Candidate · Changes requested":"Candidate · Not shipped",detail:"Current exact review candidate only. No verified merge, release or installation inferred.",identity:r.candidate,version:sha(r.candidate)?r.candidate:null,date:timestamp(r.decision?.createdAt,limit)||timestamp(r.createdAt,limit),notes:true};
}
// Track reviewed outcomes across batch/duplicate release records. Conflicting
// category claims are withheld from BOTH categories, not counted twice.
function addOutcome(acc,key,row){
 const old=acc.get(key);
 if(acc.has(key)){
  if(old===null||row===null||old.category!==row.category)acc.set(key,null);
 }else acc.set(key,row);
}
function addNotes(acc,from){
 if(!from)return;
 for(const category of categories)for(const text of from[category])addOutcome(acc,noteKey(text),{category,text});
}
function materialize(acc){
 const notes=emptyNotes();let notesTruncated=false,notesConflict=false;
 for(const row of acc.values()){
  if(!row){notesConflict=true;continue;}
  if(notes[row.category].length>=20){notesTruncated=true;continue;}
  notes[row.category].push(row.text);
 }
 return {notes,notesTruncated,notesConflict};
}
function notesFor(p,i,r,issues){
 const out=new Map(),binding={revision:r.revision,candidate:r.candidate};
 // Once approved, only the immutable decision's exact copy qualifies. A
 // mismatched/missing approval summary cannot be promoted from mutable text.
 const summary=r.status==="approved"?(approved(r)&&same(r.decision.ownerSummary,r.ownerSummary)?r.decision.ownerSummary:null):r.ownerSummary;
 addNotes(out,authoredPatchNotes(summary,binding));
 // Exact combined review already retains each member's authored summary.
 // Never scan companion issue body/title/worker report to fill absent notes.
 if(r.status==="approved"&&!approved(r))return out;
 const members=list(r.batchIssues);
 if(members.length>40||new Set(members.map(v=>v?.issueId)).size!==members.length||!members.some(v=>v?.issueId===i.id))return out;
 for(const member of members){
  const item=issues.get(member?.issueId);
  if(!item||item.projectId!==p.id||item.draftRevision!==member.draftRevision||item.external?.externalId!==member.externalId||item.target?.sourceUrl!==p.sourceUrl||item.target?.identity?.externalId!==p.identity?.externalId||
   item.id!==i.id&&item.batchRootId!==i.id)continue;
  addNotes(out,authoredPatchNotes(member.ownerSummary,{...binding,draftRevision:member.draftRevision}));
 }
 return out;
}
export function patchNotes(state,{connected=false,now=Date.now(),freshMs=120_000}={}){
 const observed=timestamp(state?.observedAt,now);
 if(!connected||!observed||now-Date.parse(observed)>freshMs)return {available:false,reason:"Owner snapshot unavailable or stale. Release status is not inferred.",projects:[]};
 const projects=uniqueMap(state.projects,"id"),issues=uniqueMap(state.issues,"id"),reviews=uniqueMap(state.pmReviews,"id"),grouped=new Map();
 for(const r of reviews.values()){
  const p=projects.get(r.projectId),i=issues.get(r.issueId);
  if(!p||!i||!sourceBound(p,i,r)||i.batchRootId||!Number.isSafeInteger(r.revision)||r.revision<1||!token(r.candidate))continue;
  const status=classification(i,r,Date.parse(observed));
  if(!status)continue;
  const identity=JSON.stringify([p.id,status.status,status.version,status.identity]);
  let group=grouped.get(identity);
  if(!group){
   group={projectId:p.id,status:status.status,label:status.label,detail:status.detail,rollback:status.rollback??null,version:status.version?(status.status==="candidate"?"Candidate ":"Source ")+status.version.slice(0,12):"Version not recorded",date:status.date,accumulator:new Map(),reviewIds:[],reviewsTruncated:false};
   grouped.set(identity,group);
  }else if(status.date&&(!group.date||status.date>group.date))group.date=status.date;
  if(!group.reviewIds.includes(r.id)){
   if(group.reviewIds.length<20)group.reviewIds.push(r.id);else group.reviewsTruncated=true;
  }
  if(status.notes)for(const [key,row] of notesFor(p,i,r,issues))addOutcome(group.accumulator,key,row);
 }
 const order={live_verified:0,source_verified:1,source_merged:2,candidate:3,evidence_only:4};
 return {available:true,observedAt:observed,projects:[...projects.values()].sort((a,b)=>safeLabel(a.name).localeCompare(safeLabel(b.name))||a.id.localeCompare(b.id)).map(p=>{
  const groups=[...grouped.values()].filter(g=>g.projectId===p.id).sort((a,b)=>(Date.parse(b.date)||0)-(Date.parse(a.date)||0)||(order[a.status]-order[b.status])||a.version.localeCompare(b.version)||a.reviewIds[0].localeCompare(b.reviewIds[0]));
  return {id:p.id,name:safeLabel(p.name),total:groups.length,omitted:Math.max(0,groups.length-12),groups:groups.slice(0,12).map(({accumulator,...g})=>({...g,...materialize(accumulator)}))};
 })};
}
export function patchNotesView(model,{el,section,empty,routeHref,selectedProject="all",onProjectChange}){
 if(!model?.available)return empty("Patch notes unavailable",model?.reason||"Current projection not available.");
 const selected=model.projects.some(p=>p.id===selectedProject)?selectedProject:"all";
 const shown=model.projects.filter(p=>selected==="all"?p.total>0:p.id===selected);
 const groups=shown.map(p=>section(p.name+" · "+p.total,
  p.groups.length?el("div",{class:"manager-list"},p.groups.map(g=>el("article",{class:"manager-row patch-note-card"},
   el("div",{class:"manager-row-head"},el("div",{},el("h3",{text:g.label}),el("span",{class:"row-meta",text:g.version+" · "+(g.date?"Evidence observed "+new Date(g.date).toLocaleDateString():"Date unavailable")}))),
   el("p",{text:g.detail}),g.rollback?el("p",{class:"row-meta",text:g.rollback}):null,
   categories.some(k=>g.notes[k].length)?categories.filter(k=>g.notes[k].length).map(k=>el("div",{class:"patch-note-group"},el("h4",{text:k}),el("ul",{},g.notes[k].map(v=>el("li",{text:v}))))):
    el("p",{class:"row-meta",text:"No explicit patch-note summary is retained for this evidence. Changes are unknown; not a claim of unchanged behavior."}),
   g.notesConflict?el("p",{class:"row-meta",text:"Conflicting change categories were withheld. Review the exact evidence."}):null,
   g.notesTruncated||g.reviewsTruncated?el("p",{class:"row-meta",text:"Additional notes or review links omitted by the display limit."}):null,
   el("div",{class:"manager-actions"},g.reviewIds.map((id,index)=>el("a",{class:"button-link",href:routeHref("reviews",id),text:g.reviewIds.length===1?"Open review evidence":"Review evidence "+(index+1)}))))),p.omitted?el("p",{class:"row-meta",text:p.omitted+" older records not shown."}):null):empty("No retained patch notes","No exact release or review evidence is recorded in this owner snapshot.")));
 return el("div",{class:"patch-notes"},
  el("p",{class:"row-meta",text:"Historical evidence, not a current deployment or installation check. No version number is invented."}),
  el("label",{class:"patch-notes-filter"},el("span",{text:"Project"}),el("select",{"aria-label":"Patch notes project",value:selected,onChange:e=>{if(typeof onProjectChange==="function")onProjectChange(e.target.value);}},el("option",{value:"all",selected:selected==="all",text:"All projects"}),model.projects.map(p=>el("option",{value:p.id,selected:selected===p.id,text:p.name})))),
  shown.length?groups:empty("No retained patch notes","No explicit change summary or exact review/release record is available."),selected==="all"&&model.projects.some(p=>p.total===0)?el("p",{class:"row-meta",text:model.projects.filter(p=>p.total===0).length+" project(s) have no retained records; select a project to inspect."}):null);
}
