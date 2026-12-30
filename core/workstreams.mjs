// Legacy owner-created rows may be removed from current views only after exact
// owner confirmation and positive historical provenance. The retained tombstone
// and audit event preserve original data and fence future observations.
export const visibleWorkstream=w=>!w.orphanRemoval;
const contains=(v,id)=>v===id||Array.isArray(v)&&v.some(x=>contains(x,id))||v&&typeof v==="object"&&Object.values(v).some(x=>contains(x,id));
export function eligibleOrphan(s,w){
 if(!w||!visibleWorkstream(w)||!w.id||/^(?:issue:|agent:)/.test(w.id)||w.workerRun||w.reporterId||w.reporterLabel||w.reportSource&&w.reportSource!=="owner-report"||w.evidenceUrl)return false;
 const p=s.projects.find(x=>x.id===w.projectId);
 if(!p||contains(p.worker,w.id)||contains(p.queueControl,w.id))return false;
 for(const k of ["projects","issues","intakes","reviews","pmReviews","questions","workstreams","guideRecords","reportReceipts","artifactBindings"]){
  if((s[k]||[]).some(x=>x!==w&&contains(x,w.id)))return false;
 }
 const events=(s.events||[]).filter(e=>contains(e,w.id));
 return events.some(e=>e.type==="workstream.create"&&e.projectId===w.projectId&&e.entityId===w.id)&&events.every(e=>e.projectId===w.projectId&&e.entityId===w.id&&["workstream.create","workstream.update"].includes(e.type)&&!e.reporterId&&!e.evidenceUrl);
}
