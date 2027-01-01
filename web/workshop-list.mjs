// Exact message links attach current visual reviews to owning conversations;
// similar labels/titles never establish identity.
const activeVisual=r=>r.mode==="workshop"&&["draft","pending"].includes(r.status);
const time=value=>Date.parse(value)||0;
const statusFor=r=>r.status==="pending"?"Awaiting Visual Direction":"Saved Draft";
export function workshopListEntries(state){
 const sessions=state.workshopSessions||[],visuals=(state.reviews||[]).filter(activeVisual),messages=state.workshopMessages||[];
 const linked=new Set(),rows=[];
 for(const w of sessions){
  const reviewIds=new Set(messages.filter(m=>m.sessionId===w.id&&m.projectId===w.projectId&&m.reviewId).map(m=>m.reviewId));
  const references=visuals.filter(r=>r.projectId===w.projectId&&reviewIds.has(r.id));
  for(const r of references)linked.add(r.id);
  const visualStatus=[...new Set(references.map(statusFor))];
  const latest=[w.updatedAt,...references.map(r=>r.updatedAt||r.createdAt)].sort((a,b)=>time(b)-time(a))[0];
  rows.push({kind:"conversation",id:w.id,projectId:w.projectId,title:w.title,updatedAt:latest,status:[w.responseStatus,...visualStatus].filter(Boolean).join(" · "),reviewIds:references.map(r=>r.id),generation:!!w.generation});
 }
 for(const r of visuals){
  if(linked.has(r.id))continue;
  rows.push({kind:"visual",id:r.id,projectId:r.projectId,title:r.title,updatedAt:r.updatedAt||r.createdAt,status:statusFor(r),reviewIds:[],displayId:r.displayId});
 }
 return rows.sort((a,b)=>time(b.updatedAt)-time(a.updatedAt)||(a.id<b.id?-1:a.id>b.id?1:0));
}
