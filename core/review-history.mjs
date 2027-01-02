// Read-only projection of existing exact review records and retained revision receipts.
import {APIError} from "./state.mjs";
import {pendingReviewEntries} from "../web/activity.mjs";
const fields=[["issues","issue_draft"],["pmReviews","pm_testing"],["questions","question"],["reviews","visual"]];
const kindLabel={issue_draft:"Issue Draft Approval",pm_testing:"PM Testing Approval",question:"Response Required",visual:"Visual Preference"};
const rev=(kind,r)=>kind==="issue_draft"?r.draftRevision:kind==="visual"?r.draftRevision??1:r.revision??1;
const historyID=(kind,id,revision)=>"history:"+kind+":"+id+":"+revision;
const date=r=>r?.decision?.createdAt||r?.response?.createdAt||r?.resolution?.createdAt||r?.approval?.approvedAt||r?.updatedAt||r?.createdAt||"";
const outcome=(kind,r)=>kind==="issue_draft"&&r.approval?.draftRevision===r.draftRevision?"Approved":({approved:"Approved",answered:"Response Recorded",decided:"Decision Recorded",changes_requested:"Changes Requested",superseded:"Superseded",obsolete:"No Longer Required",retired:"Canceled",canceled:"Canceled",cancelled:"Canceled",rejected:"Rejected",closed:"Closed",pending:"Not Currently Actionable",draft:"Not Currently Actionable",adoption_pending:"Adoption Pending",verification_pending:"Verification Pending"})[r.status]||r.status;
const eventScope=(state,projectId,recordId)=>(state.events||[]).filter(e=>e.projectId===projectId&&e.entityId===recordId).sort((a,b)=>Date.parse(a.createdAt)-Date.parse(b.createdAt));
const recordMap=state=>new Map(fields.flatMap(([f,kind])=>(state[f]||[]).map(r=>[historyID(kind,r.id,rev(kind,r)),{kind,record:r}])));
export function reviewHistoryIndex(state,stored=[]){
 const current=recordMap(state),active=new Set(pendingReviewEntries(state).map(a=>a.targetId)),rows=new Map(),ids=new Map();
 for(const h of stored){try{const [kind,recordId,revision]=JSON.parse(h.scope_key);if(fields.some(x=>x[1]===kind)&&typeof recordId==="string"&&Number.isSafeInteger(revision)&&h.display_id)ids.set(historyID(kind,recordId,revision),h)}catch{}}
 for(const [key,{kind,record:r}] of current){
  const isWorkshop=r.mode==="workshop",workshopLive=isWorkshop&&["draft","pending"].includes(r.status);
  if((!isWorkshop&&active.has(r.id))||workshopLive)continue;
  const events=eventScope(state,r.projectId,r.id);
  rows.set(key,{id:key,recordId:r.id,kind,kindLabel:isWorkshop?"Visual Workshop":kindLabel[kind],projectId:r.projectId,title:r.title,revision:rev(kind,r),displayId:r.displayId??ids.get(key)?.display_id??null,outcome:outcome(kind,r),recordedAt:date(r)||events.at(-1)?.createdAt||null,snapshot:"current",workshop:isWorkshop});
 }
 // Earlier issue revisions have immutable body/feedback snapshots in the audit log.
 // Visual drafts now retain snapshots on every revision; older unretained bodies are not fabricated.
 for(const e of state.events||[]){
  if(!e.entityId||!e.projectId||!e.prior||!Number.isSafeInteger(e.prior.draftRevision)||typeof e.prior.title!=="string")continue;
  const kind=e.type.includes("workshop")&&e.type.includes("review")?"visual":"issue_draft";
  const record=(kind==="visual"?state.reviews:state.issues||[]).find(r=>r.id===e.entityId&&r.projectId===e.projectId);
  if(!record||e.prior.draftRevision>=rev(kind,record))continue;
  const key=historyID(kind,record.id,e.prior.draftRevision);
  if(rows.has(key))continue;
  rows.set(key,{id:key,recordId:record.id,kind,kindLabel:kind==="visual"?"Visual Workshop":kindLabel[kind],projectId:e.projectId,title:e.prior.title,revision:e.prior.draftRevision,displayId:ids.get(key)?.display_id??null,outcome:"Superseded Revision",recordedAt:e.createdAt,snapshot:"event",snapshotEventId:e.id,workshop:kind==="visual"});
 }
 for(const [key,h] of ids){
  if(rows.has(key)||current.has(key))continue;
  // Preserve the real older short identifier even if an old implementation did not retain the body.
  const [kind,recordId,revision]=JSON.parse(h.scope_key),r=(state[fields.find(x=>x[1]===kind)[0]]||[]).find(x=>x.id===recordId&&x.projectId===h.project_id);
  if(!r)continue;
  rows.set(key,{id:key,recordId,kind,kindLabel:r.mode==="workshop"?"Visual Workshop":kindLabel[kind],projectId:h.project_id,title:h.title,revision,displayId:h.display_id,outcome:"Superseded Revision",recordedAt:null,snapshot:"unavailable",workshop:r.mode==="workshop"});
 }
 return [...rows.values()].sort((a,b)=>(Date.parse(b.recordedAt)||0)-(Date.parse(a.recordedAt)||0)||a.id.localeCompare(b.id));
}
const ownString=x=>typeof x==="string"?x:"";
const attachmentIds=r=>[...new Set([...(r.artifactIds||[]),...(r.feedbackArtifacts||[]),...(r.draftArtifacts||[]),...(r.decision?.artifactIds||[]),...(r.options||[]).map(o=>o.artifactId).filter(Boolean)])];
const linksOf=r=>[
 ["Source Issue",r.external?.url||r.source?.issueUrl],["Cancellation Lookup",r.supersession?.lookup?.evidenceUrl],["Unexpected Late Provider Receipt",r.supersession?.lateReceipt?.url],["Pull Request",r.external?.prUrl||r.source?.prUrl],["Checks",r.external?.checksUrl||r.source?.checksUrl],["Source Evidence",r.evidenceUrl||r.external?.receipt?.evidenceUrl],["Candidate App / Canary",r.appUrl],["Development Field Guide",r.guideUrl],["Verified Evidence",r.resolution?.evidenceUrl],["Exact Issue Source",r.scope?.issueUrl],["Exact Pull Request",r.scope?.prUrl],["Exact Checks",r.scope?.checksUrl],["Original Project Source",r.approval?.target?.sourceUrl||r.target?.sourceUrl],["Verified Source Revision",r.evidenceManifest?.source?.sourceUrl]
].filter(x=>typeof x[1]==="string"&&x[1]).map(([label,url])=>({label,url}));
export function reviewHistoryDetail(state,id){
 const entry=(state.reviewHistory||[]).find(x=>x.id===id);
 if(!entry)throw new APIError("Historical review record not found",404);
 const current=(state[fields.find(x=>x[1]===entry.kind)[0]]||[]).find(r=>r.id===entry.recordId&&r.projectId===entry.projectId);
 const historicalEvent=entry.snapshot==="event"?(state.events||[]).find(e=>e.id===entry.snapshotEventId&&e.projectId===entry.projectId&&e.entityId===entry.recordId):null;
 const r=entry.snapshot==="current"&&current&&rev(entry.kind,current)===entry.revision?current:historicalEvent?.prior;
 const originalRequest=entry.kind==="issue_draft"&&current?(state.intakes||[]).find(x=>x.id===current.requestId&&x.projectId===entry.projectId):null;
 const timeline=eventScope(state,entry.projectId,entry.recordId);
 const workshopSessions=(state.workshopMessages||[]).filter(m=>m.projectId===entry.projectId&&m.reviewId===entry.recordId).map(m=>m.sessionId);
 const contextLinks=[...new Set(workshopSessions)].map(id=>({label:"Open Historical Conversation",id,route:"workshops"}));

 if(current?.previousReviewId)contextLinks.push({label:"Previous Visual Iteration",id:current.previousReviewId,route:"reviews"});
 if(current?.nextReviewId)contextLinks.push({label:"Next Visual Iteration",id:current.nextReviewId,route:"reviews"});
 if(entry.kind==="pm_testing")for(const p of state.pmReviews||[])if(p.issueId===current?.issueId&&p.id!==current.id)contextLinks.push({label:"Related PM Revision "+p.revision,id:p.id,route:"reviews"});
 const technical={entry,...r?{exactRecordedReview:r}:{unavailable:"Exact prior revision content was not retained by the earlier implementation; no substitute is inferred."},...originalRequest?{originalRequest}:{},relatedActivity:timeline};
 const result={entry,title:entry.title,body:ownString(r?.body||r?.description||r?.prompt),notes:ownString(r?.supersession?("Canceled without materialization: "+r.supersession.reason+" · "+r.supersession.createdAt+" · original approval retained"):r?.decision?.notes||r?.response?.text||r?.feedback||r?.resolution?.reason),grade:ownString(r?.decision?.grade),decision:ownString(r?.decision?.outcome||(r?.decision?.optionId?(r.options||[]).find(o=>o.id===r.decision.optionId)?.label||r.decision.optionId:r?.response?.optionId?(r.options||[]).find(o=>o.id===r.response.optionId)?.label||r.response.optionId:r?.approval?"Approved":"")),decisionAt:r?.decision?.createdAt||r?.response?.createdAt||r?.approval?.approvedAt||r?.resolution?.createdAt||null,candidate:ownString(r?.candidate),artifactIds:r?[...new Set([...attachmentIds(r),...(originalRequest?.input?.artifactIds||[])])]:[],links:r?linksOf(r):[],timeline:timeline.map(e=>({id:e.id,summary:e.summary,type:e.type,createdAt:e.createdAt,evidenceUrl:e.evidenceUrl||"",nextStep:e.nextStep||"",artifactIds:attachmentIds(e)})),contextLinks,technical:JSON.stringify(technical,null,2),unavailable:!r};
 result.options=(r?.options||[]).map(o=>{const rating=r.decision?.ratings?.find(x=>x.optionId===o.id);return {id:o.id,label:o.label,description:o.description||"",artifactId:o.artifactId||null,mediaUrl:o.mediaUrl||null,grade:rating?.grade||"",notes:rating?.notes||"",selected:r.decision?.optionId===o.id||r.response?.optionId===o.id}});
 return result;
}
