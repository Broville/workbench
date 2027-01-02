import {skillDiagnosticKey} from "../core/skill-version.mjs";
import {archiveDigest,priorRunBlock,verifyPriorRunArchives} from "../core/prior-run-archive.mjs";
import {apiGuardSQL,apiGuardArgs} from './rest-guard.mjs';
import {isChatAction,isChatReport,workshopSessionPublicRecord} from "../core/workshop-chat.mjs";
import {isGuideAction,isGuideReport,guideProjection} from "../core/field-guide.mjs";
import {isAdapterAction,isAdapterReport} from "../core/reconciliation.mjs";
import {isStructuredAction,isStructuredReport} from "../core/pm-review.mjs";
import {APIError, emptyState} from "../core/state.mjs";
import {artifactMetadata} from "../core/artifacts.mjs";
import {decisionInbox,decisionQuery} from "../core/decisions.mjs";
import {providerIdentity} from "../core/projects.mjs";
import {isWorkshopAction} from "../core/workshop.mjs";
import {isPipelineAction,isPipelineReport} from "../core/pipeline.mjs";
import {presentRecord} from "../core/status.mjs";

export const REQUIRED = ["projects","workstreams","reviews","captures","events"];
export const PIPELINE_KINDS=["intakes","issues"];
export const ATTACHMENT_KINDS=["attachmentSets","artifactBindings","visualOptions"];
export const STRUCTURED_KINDS=["pmReviews","questions"];
export const GUIDE_KINDS=["guideRecords","adapterEvents"];
export const WORKSHOP_KINDS=["workshopSessions","workshopMessages"];
export const KINDS = [...REQUIRED,"reportReceipts","artifacts",...PIPELINE_KINDS,...ATTACHMENT_KINDS,...STRUCTURED_KINDS,...GUIDE_KINDS,...WORKSHOP_KINDS];
const bytes = v => new TextEncoder().encode(JSON.stringify(v)).length;
export const SNAPSHOT_MAX = 7 * 1024 * 1024;
export const recordId = (kind, r) => kind === "reportReceipts" ? JSON.stringify([r.reporterId,r.reportId]) : r.id;
const fail = message => { throw new APIError(message, 503); };
function rows(state) {
  return KINDS.flatMap(kind => (state[kind] || []).map((r,ordinal) => {
    const id = recordId(kind,r);
    if (typeof id !== "string" || !id.length || id.length > 512 || bytes(r)>65536) fail("Invalid or oversized retained record");
    if(kind==="reportReceipts" && (typeof r.reporterId!=="string" || typeof r.reportId!=="string")) fail("Invalid retained receipt");
    if(kind==="artifacts") artifactMetadata(r);
    return {kind,id,ordinal,record:JSON.stringify(r)};
  }));
}
export function validateLegacy(state) {
  if(!state || state.schemaVersion!==1 || !Number.isSafeInteger(state.revision) || state.revision<0 ||
     Object.keys(state).some(k=>!["schemaVersion","revision",...KINDS.filter(k=>k!=="artifacts"&&!PIPELINE_KINDS.includes(k)&&!ATTACHMENT_KINDS.includes(k)&&!STRUCTURED_KINDS.includes(k)&&!GUIDE_KINDS.includes(k)&&!WORKSHOP_KINDS.includes(k))].includes(k)) ||
     REQUIRED.some(k=>!Array.isArray(state[k])) || (state.reportReceipts!==undefined&&!Array.isArray(state.reportReceipts))) fail("Unsupported legacy schema");
  const records=rows(state);
  if(new Set(records.map(r=>JSON.stringify([r.kind,r.id]))).size!==records.length) fail("Duplicate retained record identity");
  return state;
}
export function assertSnapshotSize(state) {
  if(bytes(state)>SNAPSHOT_MAX)throw new APIError("Workspace exceeds legacy snapshot limit; use paginated records and v2 actions",413);
}
const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
const activeNoteGuard="kind='captures' AND COALESCE(json_extract(record,'$.noteStatus'),'active')='active'";
const legacyNoteCondition="COALESCE(json_extract(record,'$.scope.kind'),'') NOT IN ('issue','batch')";
const verifiedMember=(issuePath,externalPath)=>`EXISTS(SELECT 1 FROM workbench_pipeline_records i WHERE i.kind='issues' AND i.id=${issuePath} AND json_extract(i.record,'$.projectId')=json_extract(workbench_records.record,'$.projectId') AND json_extract(i.record,'$.status')='closed' AND json_extract(i.record,'$.external.provider')='github' AND json_extract(i.record,'$.external.state')='closed' AND json_extract(i.record,'$.external.stateReason')='completed' AND json_extract(i.record,'$.external.externalId')=${externalPath})`;
const closedNoteCondition=`((json_extract(record,'$.scope.kind')='issue' AND ${verifiedMember("json_extract(workbench_records.record,'$.scope.issueId')","json_extract(workbench_records.record,'$.scope.externalId')")}) OR (json_extract(record,'$.scope.kind')='batch' AND json_array_length(record,'$.scope.members') BETWEEN 2 AND 5 AND NOT EXISTS(SELECT 1 FROM json_each(workbench_records.record,'$.scope.members') member WHERE NOT ${verifiedMember("json_extract(member.value,'$.issueId')","json_extract(member.value,'$.externalId')")})))`;
const legacyNoteGuard=`${activeNoteGuard} AND (${legacyNoteCondition} OR ${closedNoteCondition})`;
const metaSQL=`SELECT m.*, (SELECT revision FROM workbench_state WHERE id=1) AS current_legacy_revision, EXISTS(SELECT 1 FROM workbench_records WHERE ${legacyNoteGuard}) AS legacy_notes_pending FROM workbench_meta m WHERE id=1`;
function checkMeta(meta){
 if(!meta||meta.schema_version!==2||meta.legacy_revision!==meta.current_legacy_revision)fail("Migration state unavailable or legacy writer detected");
 return meta;
}
const results = r => r.results || [];
async function validatePlanArchive(issue,events){
 const ref=issue.deliveryPractice?.originalPlanArchive;
 if(!ref)return null;
 const event=events.find(e=>e.id===ref.eventId),archive=event?.originalPlanArchive;
 if(event?.type!=="agent.delivery.guide"||event.projectId!==issue.projectId||event.entityId!==issue.id||event.reporterId!==ref.reporterId||archive?.version!==1||JSON.stringify(archive.identity)!==JSON.stringify(ref)||!Array.isArray(archive.runs)||!archive.runs.length)fail("Exact immutable original plan archive unavailable");
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(archive.runs)))),x=>x.toString(16).padStart(2,"0")).join("");
 if(hash!==ref.digest)fail("Immutable original plan archive digest mismatch");
 return archive;
}
async function validatePremergeArchives(issue,events){
 const refs=issue.premergeReleaseArchives;if(refs===undefined)return [];
 if(!Array.isArray(refs)||refs.length>16||new Set(refs.map(r=>r?.eventId)).size!==refs.length||new Set(refs.map(r=>r?.reviewId)).size!==refs.length)fail('Invalid immutable premerge release archive identities');
 const result=[];
 for(const ref of refs){
  if(!ref||typeof ref.eventId!=='string'||typeof ref.reporterId!=='string'||!Number.isSafeInteger(ref.revision)||!/^([a-f0-9]{64})$/.test(ref.digest)||!/^([a-f0-9]{64})$/.test(ref.evidenceDigest))fail('Invalid immutable premerge release archive identity');
  const event=events.find(e=>e.id===ref?.eventId),a=event?.premergeReleaseArchive,r=a?.record;
  if(event?.type!=='agent.release.record'||event.projectId!==issue.projectId||event.entityId!==issue.id||event.reporterId!==ref.reporterId||a?.version!==1||JSON.stringify(a.identity)!==JSON.stringify(ref)||r?.phase!=='blocked'||r.reviewId!==ref.reviewId||r.revision!==ref.revision||r.candidate!==ref.candidate||Object.keys(r).some(k=>!['reviewId','revision','candidate','plan','blocker','phase','observedAt','recordedAt'].includes(k))||await archiveDigest(r)!==ref.digest||await archiveDigest({reconciliation:a.reconciliation,providerProof:a.providerProof,priorCoordinationRelease:a.priorCoordinationRelease})!==ref.evidenceDigest)fail('Exact immutable premerge release archive unavailable or digest mismatch');
  result.push(a);
 }
 return result;
}
async function restore(meta, records) {
 const s={...emptyState(),revision:meta.revision};
 if(meta.has_report_receipts)s.reportReceipts=[];
 for(const row of records){(s[row.kind] ??= []).push(JSON.parse(row.record));}
 for(const issue of s.issues||[]){await validatePlanArchive(issue,s.events);await verifyPriorRunArchives(issue,s.events);await validatePremergeArchives(issue,s.events);}
 return s;
}
// Both adapters use the same SQL, transactional batch and revision guards.
export class SqlStore {
 constructor(db){this.db=db;}
 async readLegacy(){
   const row=await stmt(this.db,"SELECT revision,state FROM workbench_state WHERE id=1").first();
   if(!row)return null;
   let data;try{data=validateLegacy(JSON.parse(row.state));}catch(e){fail("Invalid retained legacy state: "+e.message);}
   if(data.revision!==row.revision)fail("Legacy revision mismatch");
   return data;
 }
 async migrate(){
   const existing=await stmt(this.db,metaSQL).first();
   if(existing){checkMeta(existing);if(existing.legacy_notes_pending)await this.archiveLegacyNotes();return;}
   const old=await this.readLegacy(), revision=old?.revision??0;
   // Batch inserts each record directly from the frozen legacy row. Never rewrite it.
   const guard="NOT EXISTS (SELECT 1 FROM workbench_meta WHERE id=1)";
   const plan=KINDS.filter(k=>k!=="artifacts"&&!PIPELINE_KINDS.includes(k)&&!ATTACHMENT_KINDS.includes(k)&&!STRUCTURED_KINDS.includes(k)&&!GUIDE_KINDS.includes(k)&&!WORKSHOP_KINDS.includes(k)).map(kind=>
     stmt(this.db,`INSERT INTO workbench_records(kind,id,ordinal,record)
        SELECT ?, ${kind==="reportReceipts"?"json_array(json_extract(j.value,'$.reporterId'),json_extract(j.value,'$.reportId'))":"json_extract(j.value,'$.id')"}, CAST(j.key AS INTEGER), j.value
        FROM workbench_state s, json_each(s.state,?) j WHERE s.id=1 AND s.revision=? AND ${guard}`,kind,"$."+kind,revision));
   plan.push(stmt(this.db,`INSERT INTO workbench_meta(id,schema_version,revision,legacy_revision,has_report_receipts)
      SELECT 1,2,?,?,? WHERE ${guard} AND ((SELECT revision FROM workbench_state WHERE id=1) IS ?)`,
      revision,old?revision:null,old?.reportReceipts?1:0,old?revision:null));
   await this.db.batch(plan);
   const migrated=checkMeta(await stmt(this.db,metaSQL).first());if(migrated.legacy_notes_pending)await this.archiveLegacyNotes();
 }
 async archiveLegacyNotes(){
   const guard=legacyNoteGuard;
   const at=new Date().toISOString();await this.db.batch([stmt(this.db,`UPDATE workbench_records SET record=json_set(record,'$.noteStatus','archived','$.noteArchiveReason',CASE WHEN ${legacyNoteCondition} THEN 'legacy-unbound' ELSE 'verified-provider-closure' END,'$.noteArchivedAt',?,'$.noteRevision',COALESCE(json_extract(record,'$.noteRevision'),0)+1) WHERE ${guard}`,at),stmt(this.db,"UPDATE workbench_meta SET revision=revision+1 WHERE id=1 AND changes()>0")]);
 }
 async readSnapshot({readOnly=false}={}){
   if(!readOnly)await this.migrate();
   const [m,n,r]=await this.db.batch([stmt(this.db,metaSQL),stmt(this.db,"SELECT COALESCE(SUM(length(CAST(record AS BLOB))),0) AS bytes FROM workbench_snapshot_v7"),stmt(this.db,"SELECT kind,record FROM workbench_snapshot_v7 WHERE (SELECT COALESCE(SUM(length(CAST(record AS BLOB))),0) FROM workbench_snapshot_v7)<=? ORDER BY kind,ordinal",SNAPSHOT_MAX)]);
   const meta=results(m)[0];
   if(!meta){if(readOnly)return (await this.readLegacy())??emptyState();fail("Missing migration");}
   checkMeta(meta);
   if(results(n)[0].bytes>SNAPSHOT_MAX)throw new APIError("Workspace exceeds legacy snapshot limit; use paginated records and v2 actions",413);
   const s=await restore(meta,results(r));assertSnapshotSize(s);return s;
 }
 // The interactive workspace must not depend on the bounded legacy export.
 // Retain the fast bounded read when it fits. Otherwise collect at most
 // 64 retained rows (each <=64 KiB) per SQL response, pin
 // every page to the same revision, and restart on a concurrent writer.
 // Preserve every record, including the private idempotency receipts: owner
 // reducers such as orphan retirement still need the complete source state.
 async readWorkspace(){
   try{return await this.readSnapshot()}catch(error){if(!(error instanceof APIError)||error.status!==413)throw error;}
   const limit=64;
   for(let attempt=0;attempt<3;attempt++){
     let meta=null,kind="",ordinal=-1,records=[];
     for(;;){
       const [m,r]=await this.db.batch([stmt(this.db,metaSQL),stmt(this.db,"SELECT kind,ordinal,record FROM workbench_snapshot_v7 WHERE kind>? OR (kind=? AND ordinal>?) ORDER BY kind,ordinal LIMIT ?",kind,kind,ordinal,limit)]);
       const current=checkMeta(results(m)[0]);
       if(meta&&current.revision!==meta.revision)break;
       meta=current;
       const page=results(r);records.push(...page);
       if(page.length<limit)return restore(meta,records);
       ({kind,ordinal}=page.at(-1));
     }
   }
   throw new APIError("Workspace changed while loading; retry",409);
 }
 // Human-only, revision-pinned presentation reader. It is not a reducer input:
 // retained audit archives, report receipts and dormant upload records are not
 // hydrated into routine views. Owner actions still read/validate exact guards.
 async readOwnerView(view,{since=null,observedAt=null,now=new Date().toISOString()}={}){
   await this.migrate();
   const history=['activity','detail'].includes(view),allIssues=history||['issues','projects','manager'].includes(view),allReviews=history||view==='workshops';
   const current=checkMeta(await stmt(this.db,metaSQL).first()),from=Date.parse(observedAt),at=Date.parse(now);
   if(since===current.revision&&Number.isFinite(from)&&from<=at&&at-from<60000){
     // Time-dependent lease/status projections must be refreshed even if no
     // database revision changed. Other time-based badges refresh at 60s.
     const crossed=await stmt(this.db,`SELECT 1 AS expired FROM workbench_records WHERE (kind='projects' AND json_extract(record,'$.worker.leaseExpiresAt')>? AND json_extract(record,'$.worker.leaseExpiresAt')<=?) OR (kind='workstreams' AND json_extract(record,'$.status')='running' AND ((json_extract(record,'$.workerRun.retained')=1 AND json_extract(record,'$.workerRun.leaseExpiresAt')>? AND json_extract(record,'$.workerRun.leaseExpiresAt')<=?) OR (COALESCE(json_extract(record,'$.workerRun.retained'),0)!=1 AND julianday(json_extract(record,'$.updatedAt'))+1>julianday(?) AND julianday(json_extract(record,'$.updatedAt'))+1<=julianday(?)))) LIMIT 1`,observedAt,now,observedAt,now,observedAt,now).first();
     if(!crossed&&await this.currentRevision()===current.revision)return {unchanged:true,revision:current.revision};
   }
   const active="(COALESCE(json_extract(record,'$.status'),'') NOT IN ('closed','retired','superseded','purged') OR (kind='issues' AND json_type(record,'$.supersession.lateReceipt')='object') OR (kind='issues' AND id IN (SELECT json_extract(record,'$.queueControl.activeIssueId') FROM workbench_records WHERE kind='projects' UNION SELECT j.value FROM workbench_records p,json_each(p.record,'$.queueControl.activeBatch.issueIds') j WHERE p.kind='projects' UNION SELECT json_extract(d.value,'$.issueId') FROM workbench_pipeline_records i,json_each(i.record,'$.dependencies') d WHERE i.kind='issues' AND json_extract(i.record,'$.status')='open')))",reviewActive="(json_extract(record,'$.status') IN ('pending','draft','changes_requested') OR COALESCE(json_extract(record,'$.issueId'),json_extract(record,'$.scope.issueId')) IN (SELECT id FROM workbench_pipeline_records WHERE kind='issues' AND COALESCE(json_extract(record,'$.status'),'') NOT IN ('closed','retired','superseded','purged')))";
   const conditions=["kind IN ('projects','workstreams','artifactBindings')",`(kind IN ('issues','intakes') AND ${allIssues?'1':active})`,`(kind IN ('reviews','pmReviews','questions') AND ${allReviews?'1':reviewActive})`,history?"kind='events'":"(kind='events' AND ordinal>COALESCE((SELECT MAX(ordinal)-60 FROM workbench_records WHERE kind='events'),-1))"];
   if(history)conditions.push("kind IN ('workshopSessions','workshopMessages')");
   if(history)conditions.push("kind='artifacts'", "kind='visualOptions'");
   const where='('+conditions.join(' OR ')+')';
   for(let attempt=0;attempt<3;attempt++){
     const start=checkMeta(await stmt(this.db,metaSQL).first()),state={...emptyState(),revision:start.revision};let kind='',ordinal=-1,valid=true;
     for(;;){const [m,r]=await this.db.batch([stmt(this.db,metaSQL),stmt(this.db,`SELECT kind,ordinal,record FROM workbench_snapshot_v7 WHERE ${where} AND (kind>? OR (kind=? AND ordinal>?)) ORDER BY kind,ordinal LIMIT 64`,kind,kind,ordinal)]);if(checkMeta(results(m)[0]).revision!==start.revision){valid=false;break;}const page=results(r);for(const row of page){const record=JSON.parse(row.record);if(!history&&row.kind==='events'){delete record.originalPlanArchive;delete record.priorRunArchive;delete record.compatibilityArchive;delete record.maintenanceArchive;delete record.premergeReleaseArchive;} (state[row.kind]??=[]).push(record);}if(page.length<64)break;({kind,ordinal}=page.at(-1));}
     if(!valid)continue;
     let omittedCounts=null;if(!allIssues){const [m,counts]=await this.db.batch([stmt(this.db,metaSQL),stmt(this.db,`SELECT json_extract(record,'$.status') AS status,COUNT(*) AS count FROM workbench_pipeline_records WHERE kind='issues' AND json_extract(record,'$.status') IN ('closed','retired','superseded') AND json_extract(record,'$.batchRootId') IS NULL AND json_extract(record,'$.plannedBatchId') IS NULL GROUP BY json_extract(record,'$.status')`)]);if(checkMeta(results(m)[0]).revision!==start.revision)continue;omittedCounts=Object.fromEntries(results(counts).map(x=>[x.status,x.count]));}
     if(history)for(const issue of state.issues||[]){await validatePlanArchive(issue,state.events);await verifyPriorRunArchives(issue,state.events);}
     return {state,history,omittedCounts};
   }
   throw new APIError('Workspace changed while loading view; retry',409);
 }
 // Decision reader never migrates or writes. A migrated store reads only the requested slice.
 async decisions(grant,url){
   const {after,afterId,limit}=decisionQuery(grant,url);
   const [m,r]=await this.db.batch([stmt(this.db,metaSQL),stmt(this.db,`SELECT r.record AS review,p.record AS project
     FROM workbench_records r JOIN workbench_records p ON p.kind='projects' AND p.id=json_extract(r.record,'$.projectId')
     WHERE r.kind='reviews' AND json_extract(r.record,'$.status')='decided'
       AND (?=1 OR p.id IN (SELECT value FROM json_each(?)))
       AND (? IS NULL OR julianday(json_extract(r.record,'$.decision.createdAt'))>julianday(?)
          OR julianday(json_extract(r.record,'$.decision.createdAt'))=julianday(?) AND r.id>?)
     ORDER BY julianday(json_extract(r.record,'$.decision.createdAt')),r.id LIMIT ?`,
     grant.projects==="all"?1:0,JSON.stringify(grant.projects==="all"?[]:grant.projects),after,after,after,afterId,limit+1)]);
   const meta=results(m)[0];if(!meta)return decisionInbox((await this.readLegacy())??emptyState(),grant,url);
   checkMeta(meta);
   const records=results(r);
   return decisionInbox({reviews:records.map(x=>JSON.parse(x.review)),projects:records.map(x=>JSON.parse(x.project))},grant,url);
 }
 // Read only the entities a reducer can touch; receipt and event insertion remain atomic.
 async readMutation(selectors){
   await this.migrate();
   for(const [kind,id] of selectors)if(kind==="projectGuide"){const q=await stmt(this.db,"SELECT COALESCE(SUM(length(CAST(record AS BLOB))),0) AS bytes FROM workbench_guide_records WHERE json_extract(record,'$.projectId')=?",id).first();if(q.bytes>3145728)throw new APIError("Guide archive exceeds bounded project reader",413)}
   const queries=selectors.filter(x=>typeof x[1]==="string").map(([kind,id])=>kind==="sessionWorkshop"?stmt(this.db,"SELECT kind,record FROM workbench_workshop_records WHERE json_extract(record,'$.sessionId')=? AND json_extract(record,'$.projectId')=? ORDER BY kind,ordinal",...JSON.parse(id)):kind==="projectGuide"?stmt(this.db,"SELECT kind,record FROM workbench_guide_records WHERE json_extract(record,'$.projectId')=? AND (SELECT COALESCE(SUM(length(CAST(record AS BLOB))),0) FROM workbench_guide_records WHERE json_extract(record,'$.projectId')=?)<=3145728 ORDER BY kind,ordinal",id,id):kind==="closingIssueNotes"?stmt(this.db,"SELECT kind,record FROM workbench_records WHERE kind='captures' AND json_extract(record,'$.projectId')=? AND COALESCE(json_extract(record,'$.noteStatus'),'active')='active' AND (json_extract(record,'$.scope.issueId')=? OR EXISTS(SELECT 1 FROM json_each(record,'$.scope.members') m WHERE json_extract(m.value,'$.issueId')=?)) ORDER BY ordinal",...JSON.parse(id)):kind==="projectNotes"?stmt(this.db,"SELECT kind,record FROM workbench_records WHERE kind='captures' AND json_extract(record,'$.projectId')=? AND COALESCE(json_extract(record,'$.noteStatus'),'active')='active' ORDER BY ordinal",id):kind==="projectStructured"?stmt(this.db,"SELECT kind,record FROM workbench_structured_review_records WHERE json_extract(record,'$.projectId')=? ORDER BY kind,ordinal",id):kind==="captureReferences"?stmt(this.db,"SELECT kind,record FROM workbench_pipeline_records WHERE kind='intakes' AND json_extract(record,'$.source.channel')='capture' AND json_extract(record,'$.source.sourceId')=?",id):kind==="workstreamReferences"?stmt(this.db,"SELECT kind,record FROM workbench_all_records_v7 WHERE instr(record,?)>0",JSON.stringify(id)):kind==="projectWorkstreams"?stmt(this.db,"SELECT kind,record FROM workbench_records WHERE kind='workstreams' AND json_extract(record,'$.projectId')=? ORDER BY ordinal",id):kind==="projectPipeline"?
     stmt(this.db,"SELECT kind,record FROM workbench_pipeline_records WHERE json_extract(record,'$.projectId')=? ORDER BY kind,ordinal",id):
     kind==="draftEvents"?stmt(this.db,"SELECT kind,record FROM workbench_records WHERE kind='events' AND json_extract(record,'$.entityId')=?",id):
     kind==="manualRecoverySource"?stmt(this.db,"SELECT kind,record FROM workbench_pipeline_records WHERE kind='issues' AND json_extract(record,'$.manualRecovery.decision.priorApproval.sourceId')=?",id):
     kind==="externalIdentity"?stmt(this.db,"SELECT kind,record FROM workbench_pipeline_records WHERE kind='issues' AND json_extract(record,'$.external.provider')=? AND json_extract(record,'$.external.externalId')=?",...JSON.parse(id)):
     kind==="identity"?
     stmt(this.db,"SELECT kind,record FROM workbench_records WHERE kind='projects' AND json_extract(record,'$.identity.provider')=? AND json_extract(record,'$.identity.externalId')=?",...JSON.parse(id)):
     stmt(this.db,"SELECT kind,record FROM workbench_all_records_v7 WHERE kind=? AND id=?",kind,id));
   const [m,...rs]=await this.db.batch([stmt(this.db,metaSQL),...queries]);
   const meta=checkMeta(results(m)[0]),unique=new Map();for(const row of rs.flatMap(results))unique.set(row.kind+":"+recordId(row.kind,JSON.parse(row.record)),row);
   const dependencySeeds=selectors.filter(x=>x[0]==="dependencyRefs").flatMap(x=>JSON.parse(x[1]));
   const changed=selectors.filter(x=>x[0]==="dependencyDependents").flatMap(x=>JSON.parse(x[1]));
   const absorb=async(qs)=>{if(!qs.length)return;const [m2,...parts]=await this.db.batch([stmt(this.db,metaSQL),...qs]);if(checkMeta(results(m2)[0]).revision!==meta.revision)throw new APIError("Workspace changed during prerequisite verification",409);for(const row of parts.flatMap(results))unique.set(row.kind+":"+recordId(row.kind,JSON.parse(row.record)),row)};
   // A verified prerequisite closure can reconsider only directly dependent
   // projects under their existing owner automation settings, not agent scope.
   if(changed.length){
    const key=JSON.stringify(changed.slice(0,20)),sub="SELECT DISTINCT json_extract(i.record,'$.projectId') FROM workbench_pipeline_records i,json_each(i.record,'$.dependencies') d WHERE i.kind='issues' AND json_extract(i.record,'$.status')='open' AND json_extract(d.value,'$.issueId') IN (SELECT value FROM json_each(?))";
    const found=await this.db.batch([stmt(this.db,metaSQL),stmt(this.db,"SELECT id FROM workbench_records WHERE kind='projects' AND id IN ("+sub+") LIMIT 9",key)]);
    if(checkMeta(results(found[0])[0]).revision!==meta.revision)throw new APIError("Workspace changed during dependent lookup",409);
    const ids=results(found[1]).map(x=>x.id);if(ids.length>8)throw new APIError("Dependent fanout exceeds safe atomic bound",409);
    await absorb(ids.flatMap(id=>[stmt(this.db,"SELECT kind,record FROM workbench_records WHERE kind='projects' AND id=?",id),stmt(this.db,"SELECT kind,record FROM workbench_pipeline_records WHERE kind='issues' AND json_extract(record,'$.projectId')=? AND json_extract(record,'$.status')='open' ORDER BY ordinal",id),stmt(this.db,"SELECT kind,record FROM workbench_records WHERE kind='workstreams' AND json_extract(record,'$.projectId')=? AND id LIKE 'issue:%' ORDER BY ordinal",id)]));
   }
   const walked=new Set();let pending=dependencySeeds;
   for(let depth=0;depth<21;depth++){
    const refs=[...pending,...[...unique.values()].filter(r=>r.kind==="issues").flatMap(r=>JSON.parse(r.record).dependencies??[])].filter(r=>typeof r?.issueId==="string"&&typeof r?.projectId==="string"&&!walked.has(r.projectId+":"+r.issueId));pending=[];
    const fresh=[...new Map(refs.map(r=>[r.projectId+":"+r.issueId,r])).values()];if(!fresh.length)break;
    if(walked.size>=100||depth===20)break;const bounded=fresh.slice(0,100-walked.size);
    bounded.forEach(r=>walked.add(r.projectId+":"+r.issueId));
    await absorb(bounded.flatMap(r=>[...unique.has("issues:"+r.issueId)?[]:[stmt(this.db,"SELECT kind,record FROM workbench_pipeline_records WHERE kind='issues' AND id=? AND json_extract(record,'$.projectId')=?",r.issueId,r.projectId)],...unique.has("projects:"+r.projectId)?[]:[stmt(this.db,"SELECT kind,record FROM workbench_records WHERE kind='projects' AND id=?",r.projectId)]]));
   }
   // Hydrate only server-retained archive IDs referenced by selected issues,
   // on the same workspace revision. Never accept an agent-provided plan ID.
   const refs=[...new Set([...unique.values()].filter(r=>r.kind==="issues").flatMap(r=>{const issue=JSON.parse(r.record),practice=issue.deliveryPractice;return [...(Array.isArray(issue.premergeReleaseArchives)?issue.premergeReleaseArchives:[]).map(a=>a?.eventId),practice?.originalPlanArchive?.eventId,practice?.priorRunArchive?.eventId,practice?.requalification?.compatibility?.historicReviewLineage?.archive?.eventId,practice?.requalification?.compatibility?.priorTerminalEventId,practice?.requalification?.compatibility?.historicReviewLineage?.terminalEventId].filter(id=>typeof id==="string"&&!unique.has("events:"+id));}))];
   const fetchArchiveRows=async(ids)=>{
    for(let n=0;n<ids.length;n+=16){
     const [m2,a]=await this.db.batch([stmt(this.db,metaSQL),stmt(this.db,"SELECT kind,record FROM workbench_records WHERE kind='events' AND id IN (SELECT value FROM json_each(?))",JSON.stringify(ids.slice(n,n+16)))]);
     if(checkMeta(results(m2)[0]).revision!==meta.revision)throw new APIError("Workspace changed while loading retained plan; retry",409);
     for(const row of results(a))unique.set(row.kind+":"+recordId(row.kind,JSON.parse(row.record)),row);
    }
   };
   await fetchArchiveRows(refs);
   // Follow only the exact same-root server-stored block references; no
   // agent-selected IDs, and each bounded response is pinned to the same CAS.
   const issues=[...unique.values()].filter(r=>r.kind==="issues").map(r=>JSON.parse(r.record));
   const cursors=issues.filter(i=>i.deliveryPractice?.priorRunArchive!==undefined).map(issue=>({issue,ref:issue.deliveryPractice.priorRunArchive,seen:new Set()}));
   while(cursors.some(c=>c.ref)){
    const wanted=[...new Set(cursors.filter(c=>c.ref&&!unique.has("events:"+c.ref.eventId)).map(c=>c.ref.eventId))];
    await fetchArchiveRows(wanted);
    for(const c of cursors.filter(c=>c.ref)){
     if(c.seen.has(c.ref.eventId))fail("Cyclic prior run archive lineage");
     c.seen.add(c.ref.eventId);const row=unique.get("events:"+c.ref.eventId);
     const block=priorRunBlock(c.issue,row?[JSON.parse(row.record)]:[],c.ref);
     if(await archiveDigest({runs:block.runs,previous:block.previous})!==block.identity.digest)fail("Immutable prior run archive digest mismatch");
     c.ref=block.previous;
    }
   }
   return restore(meta,[...unique.values()]);
 }
 async guideProject(projectId,archive){const s=await this.readMutation([["projects",projectId],["projectGuide",projectId]]);return guideProjection(s,{projectId},archive)}
 async rollbackSnapshot(){
   // Export a new v1-compatible snapshot only when there is no v2-only artifact data.
   const snapshot=await this.readSnapshot();
   if(snapshot.projects.some(p=>p.guide||p.guideLink||p.adapter))throw new APIError("Cannot downgrade guide or adapter records",409);
   if(snapshot.workshopSessions?.length||snapshot.workshopMessages?.length)throw new APIError("Cannot downgrade Workshop transcripts",409);
   if(snapshot.pmReviews?.length||snapshot.questions?.length)throw new APIError("Cannot downgrade structured PM reviews",409);
   if(snapshot.attachmentSets?.length||snapshot.artifactBindings?.length||snapshot.visualOptions?.length)throw new APIError("Cannot downgrade private attachment or workshop state",409);
   if(snapshot.intakes?.length||snapshot.issues?.length)throw new APIError("Cannot downgrade managed issue pipeline",409);
   if(snapshot.artifacts?.length)throw new APIError("Cannot downgrade private artifact metadata",409);
   if(snapshot.projects.some(p=>p.identity||p.worker||p.shelfRequested||p.beforeShelfStatus))throw new APIError("Cannot downgrade registered project or worker lifecycle state",409);
   return validateLegacy(snapshot);
 }
 async currentRevision(){const m=checkMeta(await stmt(this.db,metaSQL).first());if(m.legacy_notes_pending){await this.archiveLegacyNotes();return checkMeta(await stmt(this.db,metaSQL).first()).revision;}return m.revision;}
 async recordArtifact(metadata,expectedRevision){
   const m=artifactMetadata(metadata),before=await this.readMutation([["artifacts",m.id]]);
   if(before.revision!==expectedRevision)throw new APIError("Conflict",409,{revision:before.revision});
   if(before.artifacts?.length){
     if(JSON.stringify(artifactMetadata(before.artifacts[0]))===JSON.stringify(m))return before.revision;
     throw new APIError("Artifact identities are immutable",409);
   }
   if(!await this.commit(before,{...before,artifacts:[m],revision:before.revision+1}))throw new APIError("Conflict",409);
   return before.revision+1;
 }
 async commit(previous,next,{uploadSetId=null,agentGrant=null,apiGrant=null}={}){
   if(next.revision!==previous.revision+1)fail("Invalid mutation revision");
   for(const issue of next.issues||[]){
    const saved=(previous.issues||[]).find(i=>i.id===issue.id),prior=saved?.deliveryPractice?.originalPlanArchive,ref=issue.deliveryPractice?.originalPlanArchive;
    if(prior&&JSON.stringify(prior)!==JSON.stringify(ref))fail("Original plan archive identity is immutable");
    if(ref&&!prior){
     const archive=await validatePlanArchive(issue,next.events||[]);
     if(saved&&(!Array.isArray(saved.deliveryPractice?.runs)||JSON.stringify(saved.deliveryPractice.runs)!==JSON.stringify(archive.runs)||issue.deliveryPractice.runs.length))fail("Original plan archive must preserve exact retained run bytes");
    }
    if(saved?.supersession){const old=saved.supersession,nextDecision=issue.supersession;if(!nextDecision||issue.status!=="superseded"||issue.external!=null||JSON.stringify(saved.approval)!==JSON.stringify(issue.approval)||JSON.stringify(saved.attempt)!==JSON.stringify(issue.attempt)||JSON.stringify({...old,lateReceipt:undefined})!==JSON.stringify({...nextDecision,lateReceipt:undefined})||old.lateReceipt&&JSON.stringify(old.lateReceipt)!==JSON.stringify(nextDecision.lateReceipt))fail("Canceled request approval, attempt, decision and late receipt are immutable");}
    const oldReleases=saved?.premergeReleaseArchives??[],newReleases=issue.premergeReleaseArchives??[];
    if(!Array.isArray(oldReleases)||!Array.isArray(newReleases)||newReleases.length<oldReleases.length||newReleases.length>oldReleases.length+1||JSON.stringify(newReleases.slice(0,oldReleases.length))!==JSON.stringify(oldReleases))fail('Premerge release archive references are immutable');
    if(newReleases.length>oldReleases.length){
     const a=(await validatePremergeArchives(issue,next.events||[])).at(-1);
     if(!saved?.release||JSON.stringify(saved.release)!==JSON.stringify(a.record)||issue.release!==undefined||(previous.events||[]).some(e=>e.id===a.identity.eventId))fail('Premerge archive must atomically preserve the exact prior blocked release');
    }
    const oldHead=saved?.deliveryPractice?.priorRunArchive,newHead=issue.deliveryPractice?.priorRunArchive;
    if(oldHead&&!newHead)fail("Prior run archive head cannot be removed");
    if(newHead&&JSON.stringify(oldHead)!==JSON.stringify(newHead)){
     const chain=await verifyPriorRunArchives(issue,next.events||[]),block=chain.at(-1);
     if(saved&&(!Array.isArray(saved.deliveryPractice?.runs)||!saved.deliveryPractice.runs.length||
        JSON.stringify(saved.deliveryPractice.runs)!==JSON.stringify(block.runs)||
        JSON.stringify(oldHead??null)!==JSON.stringify(block.previous)||
        issue.deliveryPractice.runs.length!==1||
        !Number.isSafeInteger(issue.deliveryPractice.runs[0].scope?.worker?.generation)||
        issue.deliveryPractice.runs[0].scope.worker.generation<=block.runs.at(-1).scope.worker.generation))
      fail("Prior run archival must preserve exact previous bytes and extend the immutable head");
    }
   }
   const old=new Map(rows(previous).map(r=>[JSON.stringify([r.kind,r.id]),r.record]));
   const allChanged=rows(next).filter(r=>old.get(JSON.stringify([r.kind,r.id]))!==r.record);
   for(const r of allChanged.filter(r=>r.kind==="events")){const saved=old.get(JSON.stringify([r.kind,r.id]));if(saved&&(JSON.parse(saved).maintenanceArchive||JSON.parse(saved).originalPlanArchive||JSON.parse(saved).priorRunArchive||JSON.parse(saved).premergeReleaseArchive))fail("Maintenance qualification archives are immutable");}
   for(const r of allChanged.filter(r=>r.kind==="events")){const a=JSON.parse(r.record).premergeReleaseArchive;if(a&&!(next.issues||[]).some(i=>i.premergeReleaseArchives?.some(ref=>ref.eventId===r.id&&JSON.stringify(ref)===JSON.stringify(a.identity))))fail('Premerge archive requires an exact retained issue reference');}
   const purgeRoots=(next.issues||[]).filter(i=>i.status==="purged"&&(previous.issues||[]).find(v=>v.id===i.id)?.status!=="purged");
   const changed=allChanged.filter(r=>r.kind!=="events"||!purgeRoots.some(i=>JSON.parse(r.record).entityId===i.id&&JSON.parse(r.record).type==="issue.draft_purged_history"));
   if(changed.length>50)fail("Mutation too large");
   const apiGuard=apiGrant?apiGuardSQL:"";
   const grantGuard=(agentGrant?" AND EXISTS(SELECT 1 FROM workbench_site_agent_grants WHERE project_id=? AND identity_key=? AND enabled=1)":"")+apiGuard;const grantArgs=[...(agentGrant?[agentGrant.projectId,agentGrant.identityKey]:[]),...(apiGrant?apiGuardArgs(apiGrant):[])];const guard="EXISTS (SELECT 1 FROM workbench_meta WHERE id=1 AND revision=? AND legacy_revision IS (SELECT revision FROM workbench_state WHERE id=1))"+(uploadSetId?" AND EXISTS(SELECT 1 FROM workbench_upload_sets WHERE id=? AND abandoned=0)":"")+grantGuard;
   const plan=changed.map(r=>{const table=WORKSHOP_KINDS.includes(r.kind)?"workbench_workshop_records":GUIDE_KINDS.includes(r.kind)?"workbench_guide_records":PIPELINE_KINDS.includes(r.kind)?"workbench_pipeline_records":ATTACHMENT_KINDS.includes(r.kind)?"workbench_attachment_records":STRUCTURED_KINDS.includes(r.kind)?"workbench_structured_review_records":"workbench_records";return stmt(this.db,`INSERT INTO ${table}(kind,id,ordinal,record)
       SELECT ?,?,COALESCE((SELECT MAX(ordinal)+1 FROM ${table} WHERE kind=?),0),? WHERE ${guard}
       ${(ATTACHMENT_KINDS.includes(r.kind)||GUIDE_KINDS.includes(r.kind)||r.kind==="workshopMessages"||r.kind==="events"&&(JSON.parse(r.record).maintenanceArchive||JSON.parse(r.record).originalPlanArchive||JSON.parse(r.record).priorRunArchive||JSON.parse(r.record).premergeReleaseArchive))?"":r.kind==="events"?"ON CONFLICT(kind,id) DO UPDATE SET record=CASE WHEN (json_type(workbench_records.record,'$.maintenanceArchive') IS NOT NULL OR json_type(workbench_records.record,'$.originalPlanArchive') IS NOT NULL OR json_type(workbench_records.record,'$.priorRunArchive') IS NOT NULL OR json_type(workbench_records.record,'$.premergeReleaseArchive') IS NOT NULL) THEN NULL ELSE excluded.record END":"ON CONFLICT(kind,id) DO UPDATE SET record=excluded.record"}`,r.kind,r.id,r.kind,r.record,previous.revision,...uploadSetId?[uploadSetId]:[],...grantArgs);});
   for(const i of purgeRoots){
     plan.push(stmt(this.db,`UPDATE workbench_records SET record=json_patch(json_object('id',id,'projectId',?,'entityId',?,'type','issue.draft_purged_history','summary','Discarded unapproved draft (content removed)','createdAt',json_extract(record,'$.createdAt'),'status','purged','draftPurged',json('true')),CASE WHEN json_type(record,'$.actionDigest')='text' THEN json_object('actionDigest',json_extract(record,'$.actionDigest')) ELSE '{}' END) WHERE kind='events' AND json_extract(record,'$.projectId')=? AND json_extract(record,'$.entityId')=? AND json_extract(record,'$.type')!='issue.delete_draft' AND json_type(record,'$.maintenanceArchive') IS NULL AND json_type(record,'$.originalPlanArchive') IS NULL AND json_type(record,'$.priorRunArchive') IS NULL AND json_type(record,'$.premergeReleaseArchive') IS NULL AND ${guard}`,i.projectId,i.id,i.projectId,i.id,previous.revision,...uploadSetId?[uploadSetId]:[],...grantArgs));
     plan.push(stmt(this.db,`UPDATE workbench_review_ids SET title='' WHERE kind='issue_draft' AND project_id=? AND record_id=? AND ${guard}`,i.projectId,i.id,previous.revision,...uploadSetId?[uploadSetId]:[],...grantArgs));
   }
   // For an API grant the final check is an atomic abort fence: if a
   // credential expires during the batch (or the final grant check fails),
   // CHECK(revision>=0) rolls back every earlier statement instead of
   // committing a partially guarded mutation without a revision advance.
   if(apiGrant)plan.push(stmt(this.db,`UPDATE workbench_meta SET revision=CASE WHEN 1=1${grantGuard} THEN ? ELSE -1 END,has_report_receipts=MAX(has_report_receipts,?) WHERE id=1 AND revision=? AND legacy_revision IS (SELECT revision FROM workbench_state WHERE id=1)${uploadSetId?" AND EXISTS(SELECT 1 FROM workbench_upload_sets WHERE id=? AND abandoned=0)":""}`,...grantArgs,next.revision,next.reportReceipts?1:0,previous.revision,...uploadSetId?[uploadSetId]:[]));
   else plan.push(stmt(this.db,`UPDATE workbench_meta SET revision=?,has_report_receipts=MAX(has_report_receipts,?) WHERE id=1 AND revision=? AND legacy_revision IS (SELECT revision FROM workbench_state WHERE id=1)${uploadSetId?" AND EXISTS(SELECT 1 FROM workbench_upload_sets WHERE id=? AND abandoned=0)":""}${grantGuard}`,next.revision,next.reportReceipts?1:0,previous.revision,...uploadSetId?[uploadSetId]:[],...grantArgs));
   try{const result=await this.db.batch(plan);return result.at(-1).meta.changes===1}
   catch(error){if(apiGrant&&/CHECK constraint failed: revision\s*>=\s*0/i.test(String(error?.message)))return false;throw error}
 }
 async page(url){
   await this.migrate();
   const q=url.searchParams,kind=q.get("kind"),after=q.get("after")??"-1",limit=q.get("limit")??"50",revision=q.get("revision");
   if([...q.keys()].some(k=>!["kind","after","limit","revision"].includes(k)) || !KINDS.includes(kind) || GUIDE_KINDS.includes(kind) || kind==="reportReceipts" ||
       !/^(?:-1|0|[1-9][0-9]*)$/.test(after)||!Number.isSafeInteger(Number(after))||
       !/^[1-9][0-9]{0,2}$/.test(limit)||Number(limit)>100 ||
       (revision!==null&&(!/^\d+$/.test(revision)||!Number.isSafeInteger(Number(revision)))) || (Number(after)>=0&&revision===null))throw new APIError("Invalid page cursor");
   const [m,r]=await this.db.batch([stmt(this.db,metaSQL),stmt(this.db,"SELECT r.ordinal,r.record, CASE WHEN r.kind='projects' THEN EXISTS(SELECT 1 FROM workbench_snapshot_v7 q WHERE q.kind IN ('reviews','pmReviews','questions') AND json_extract(q.record,'$.projectId')=r.id AND json_extract(q.record,'$.status')='pending') ELSE 0 END AS pending FROM workbench_snapshot_v7 r WHERE r.kind=? AND r.ordinal>? AND (r.kind!='workstreams' OR json_extract(r.record,'$.orphanRemoval') IS NULL) AND (r.kind!='issues' OR json_extract(r.record,'$.status')!='purged') AND (r.kind!='intakes' OR COALESCE(json_extract(r.record,'$.purged'),0)!=1) ORDER BY r.ordinal LIMIT ?",kind,Number(after),Number(limit)+1)]);
   const meta=checkMeta(results(m)[0]);if(revision!==null&&Number(revision)!==meta.revision)throw new APIError("Page revision changed; restart",409,{revision:meta.revision});
   const all=results(r),page=all.slice(0,Number(limit)),now=new Date().toISOString();
   // The paginated surface uses the same scoped presentation context as the
   // full owner view. Read a bounded set of represented project contexts;
   // check the exact snapshot revision before accepting the separate read.
   const values=page.map(row=>JSON.parse(row.record)),ids=[...new Set(values.map(v=>kind==="projects"?v.id:v.projectId).filter(Boolean))];
   let context=null;
   if(["projects","issues","workstreams"].includes(kind)&&ids.length){
     context=await this.readMutation(ids.flatMap(id=>[["projects",id],["projectPipeline",id],["projectStructured",id]]));
     if(context.revision!==meta.revision)throw new APIError("Page revision changed; restart",409,{revision:context.revision});
   }
   return {schemaVersion:2,revision:meta.revision,observedAt:now,records:values.map((value,n)=>kind==="workshopSessions"?workshopSessionPublicRecord(value,now):presentRecord(kind,value,now,Boolean(page[n].pending),context)),nextCursor:all.length>page.length?{after:page.at(-1).ordinal,revision:meta.revision}:null};
 }
}
export function actionSelectors(action){
 const rows=baseActionSelectors(action);if(typeof action?.actionId==="string"&&/^[a-f0-9-]{36}$/i.test(action.actionId))rows.push(["events","client:"+action.actionId.toLowerCase()]);return rows;
}
function baseActionSelectors(action){
 const p=action?.payload??{};
 const refs=(rows,ids)=>{if(Array.isArray(ids))for(const id of ids.slice(0,10)){rows.push(["artifacts",id],["artifactBindings",id])}};
 if(isChatAction(action?.type)){const rows=[["projects",p.projectId],["workshopSessions",p.sessionId],["sessionWorkshop",JSON.stringify([p.sessionId,p.projectId])]];refs(rows,p.artifactIds);return rows;}
 if(isGuideAction(action?.type)||isAdapterAction(action?.type))return [["projects",p.projectId],["projectGuide",p.projectId],...action?.type==="guide.rebind"?[["projectPipeline",p.projectId]]:[]];
 if(isStructuredAction(action?.type)){const rows=[["projects",p.projectId],["projectPipeline",p.projectId],["projectStructured",p.projectId]];refs(rows,p.artifactIds);return rows;}
 if(isWorkshopAction(action?.type)){
  const rows=action.type==="review.workshop_save"?[["projects",p.projectId],["reviews","workshop:"+p.draftId],["reviews",p.previousReviewId]]:[["reviews",p.id]];
  if(action.type==="review.workshop_save"){refs(rows,p.artifactIds);refs(rows,Array.isArray(p.options)?p.options.map(o=>o?.artifactId):[]);}
  return rows;
 }
 if(isPipelineAction(action?.type)){
  const rows=[["projects",p.projectId],["projectPipeline",p.projectId],["projectStructured",p.projectId],["projectWorkstreams",p.projectId]];
  if(action.type==="issue.delete_draft")rows.push(["draftEvents",p.issueId]);
  if(action.type==="issue.reconcile_completed")rows.push(["manualRecoverySource",p.sourceId]);
  if(["intake.request","intake.agree"].includes(action.type)){rows.push(["intakes",p.channel+":"+p.sourceId]);if(p.channel==="capture")rows.push(["captures",p.sourceId]);if(p.channel==="workshop")rows.push(["workshopMessages",p.sourceId]);refs(rows,p.artifactIds);}else if(["issue.feedback","issue.revise"].includes(action.type))refs(rows,p.artifactIds);
  return rows;
 }
 if(["capture.edit","capture.archive","capture.restore","capture.delete"].includes(action?.type))return [["captures",p.id],...action.type==="capture.delete"?[["captureReferences",p.id]]:[]];
 if(action?.type==="capture.create"){const rows=[["projects",p.projectId],["captures","note:"+p.sourceId]];refs(rows,p.artifactIds);return rows;}
 if(action?.type==="workstream.remove_orphan")return [["projects",p.projectId],["workstreams",p.id],["workstreamReferences",p.id]];
 const targets={"workstream.update":"workstreams","review.decide":"reviews","project.update":"projects","project.shelf":"projects","project.unshelf":"projects"};
 const selected=targets[action?.type] ? [[targets[action.type],p.id]] : [["projects",p.projectId]];
 if(["project.update","project.shelf","project.unshelf"].includes(action?.type))selected.push(["projectStructured",p.id],["projectPipeline",p.id]);
 if(action?.type==="worker.control")selected.push(["projectStructured",p.projectId],["projectPipeline",p.projectId]);
 if(action?.type==="project.unshelf")selected.push(["projectPipeline",p.id],["projectWorkstreams",p.id]);
 if(["project.create","project.update"].includes(action?.type)&&p.identity){const identity=providerIdentity(p.identity);selected.push(["identity",JSON.stringify([identity.provider,identity.externalId])]);}
 return selected;
}
export function reportSelectors(p,grant){const selected=baseReportSelectors(p,grant);if(p?.type==="issue.dependencies"&&Array.isArray(p.dependencies)&&p.dependencies.length<=20)selected.push(["dependencyRefs",JSON.stringify(p.dependencies)]);if(p?.type==="issue.adapter"&&p.op==="lookup"&&p.receipt?.state==="closed"&&p.receipt?.stateReason==="completed")selected.push(["dependencyDependents",JSON.stringify([p.issueId])]);if(p?.type==="issue.adapter"&&p.op==="lookup"&&p.receipt?.state==="closed"&&p.receipt?.stateReason==="completed")selected.push(["closingIssueNotes",JSON.stringify([p.projectId,p.issueId,p.issueId])]);return selected;}
function baseReportSelectors(p,grant){
 const trim=v=>typeof v==="string"?v.trim():null;
 const gid=trim(grant.id),project=trim(p?.projectId),key=trim(p?.workstreamKey);
 if(p?.type==="skill.version"){const diagnostic=skillDiagnosticKey(p);return [["projects",project],["reportReceipts",JSON.stringify([gid,trim(p.reportId)])],...diagnostic?[["reportReceipts",JSON.stringify([gid,diagnostic])]]:[]]}
 if(isChatReport(p?.type)){const rows=[["projects",project],["workshopSessions",p.sessionId],["sessionWorkshop",JSON.stringify([p.sessionId,project])],["reportReceipts",JSON.stringify([gid,trim(p?.reportId)])]];if(p.type==="workshop.generated")rows.push(["projectPipeline",project],["projectStructured",project],["projectWorkstreams",project]);if(p.reviewId)rows.push(["reviews",p.reviewId]);for(const ref of (Array.isArray(p.artifactIds)?p.artifactIds.slice(0,5):[]))rows.push(["artifacts",ref],["artifactBindings",ref]);return rows;}
 if(p?.type==="review.workshop"){const rows=[["projects",project],["reviews","workshop:"+trim(p.sourceId)],["reviews",p.previousReviewId],["reportReceipts",JSON.stringify([gid,trim(p.reportId)])]];for(const ref of [...(Array.isArray(p.artifactIds)?p.artifactIds.slice(0,5):[]),...(Array.isArray(p.options)?p.options.slice(0,5).map(x=>x?.artifactId):[])])rows.push(["artifacts",ref],["artifactBindings",ref]);return rows;}
 if(isGuideReport(p?.type)||isAdapterReport(p?.type)){const rows=[["projects",project],["projectGuide",project],["projectPipeline",project],["reportReceipts",JSON.stringify([gid,trim(p?.reportId)])]];if(typeof p.record?.artifactId==="string")rows.push(["artifacts",p.record.artifactId],["artifactBindings",p.record.artifactId]);return rows;}
 if(isPipelineReport(p?.type)||isStructuredReport(p?.type)){
  const rows=[["projects",project],["projectPipeline",project],["projectStructured",project],["projectWorkstreams",project],["reportReceipts",JSON.stringify([gid,trim(p?.reportId)])]];
  if(["delivery.guide","pm.showcase","issue.adapter","release.record"].includes(p.type))rows.push(["projectGuide",project]);
  if(p.type==="delivery.practice"&&p.phase==="requalify"){if(typeof p.priorTerminalEventId==="string")rows.push(["events",p.priorTerminalEventId]);if(typeof p.priorArchiveEventId==="string")rows.push(["events",p.priorArchiveEventId]);}
  if(Array.isArray(p?.artifactIds))for(const ref of p.artifactIds.slice(0,5))rows.push(["artifacts",ref],["artifactBindings",ref]);
  if(typeof p?.receipt?.externalId==="string"&&typeof p?.receipt?.provider==="string")rows.push(["externalIdentity",JSON.stringify([p.receipt.provider,p.receipt.externalId])]);
  return rows;
 }
 const id=key ? "agent:"+gid+":"+project+":"+key : trim(p?.workstreamId);
 return [["projects",project],["workstreams",id],...p?.type==="worker.lifecycle"?[["projectPipeline",project],["projectStructured",project]]:[],["reportReceipts",JSON.stringify([gid,trim(p?.reportId)])]];
}
