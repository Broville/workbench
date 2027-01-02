import {dependencyReadiness} from "../core/issue-dependencies.mjs";
// Read-only, revision-pinned agent context. No reducer input, execution permit,
// retained history rewrite, or credential expansion is introduced here.
import {APIError} from '../core/state.mjs';
import {projectStatus,issueStatus} from '../core/status-catalog.mjs';
import {leaseFresh,ownsRun} from '../core/lifecycle.mjs';
import {terminalDeliveryAttention} from '../core/terminal-recovery.mjs';
import {ciSelected} from '../core/ci-monitor.mjs';
import {guideLinkProjection} from '../core/guide-link.mjs';
import {pmContextCurrent} from '../core/pm-review.mjs';
import {projectBinding,tokenDigest} from './rest-identity.mjs';
const fail=(message,status=400)=>{throw new APIError(message,status)};
const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
const limit=64,MAX_ACTIVE=230788,MAX_RECORD=65536;
const encoder=new TextEncoder();
const bytes=v=>encoder.encode(JSON.stringify(v)).length;
const pick=(o,keys)=>Object.fromEntries(keys.filter(k=>o?.[k]!==undefined).map(k=>[k,o[k]]));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const metaSQL="SELECT revision,schema_version,legacy_revision,(SELECT revision FROM workbench_state WHERE id=1) current_legacy_revision FROM workbench_meta WHERE id=1";
const projectSQL="SELECT id,record FROM workbench_records WHERE kind='projects' AND id=?";
const projectFields=['id','name','description','status','identity','sourceUrl','queueControl','worker','workflowTeam','guideLink','guide','ciPolicy','shelfRequested','updatedAt'];
const recordKinds=Object.freeze({projects:'projects:read',issues:'issues:read',intakes:'issues:read',workstreams:'workstreams:read',pmReviews:'reviews:read',questions:'reviews:read',deliveryEvents:'activity:read'});
function grant(g){if(!['read_only','full_agent'].includes(g.preset))fail('Workflow route outside legacy credential grant',403)}
function checkedMeta(row){if(!row||row.schema_version!==2||row.legacy_revision!==row.current_legacy_revision||!Number.isSafeInteger(row.revision))fail('Workspace revision unavailable',503);return row.revision}
function source(row,p){const current=row&&JSON.parse(row.record);if(!current||projectBinding(current)!==projectBinding(p))fail('Project source binding changed',403);return current}
async function pinned(store,revision){if(await store.currentRevision()!==revision)fail('Workspace changed; retry exact context read',409)}
const ref=async(kind,record)=>({kind,id:record.id,sha256:await tokenDigest(JSON.stringify(record))});
const data=rows=>rows.map(r=>{const v=JSON.parse(r.record);if(v.id!==r.id)fail('Exact workflow record identity unavailable',503);return v});
const notEnded="(COALESCE(json_extract(record,'$.status'),'') NOT IN ('closed','retired','superseded','purged') OR json_type(record,'$.supersession.lateReceipt')='object')";
const queueFields=['id','projectId','title','status','draftRevision','queued','queuePending','position','plannedBatchId','batchRootId','target','selection','selectedAt','external','pm','duplicatePreflight','retirement','dependencies','supersessionLookup','supersession','createdAt','updatedAt'];
const issueFields=[...queueFields,'body','approval','workflow','workflowCoordination','release','guideDelivery','pmRequired','attempt','completionAttempt','adoption','manualRecovery','requestId','ownerSummary','premergeReleaseArchives'];
const pmFields=['id','projectId','issueId','revision','candidate','candidateType','status','title','source','checks','decision','releasePlan','normalDelivery','mergeAfterPM','appUrl','guideUrl','evidenceUrl','artifactIds','batchIssues','previousId','createdAt','updatedAt','evidenceManifest'];
const guideFields=['status','phase','candidate','candidateTree','prUrl','guideUrl','guideLinkRevision','trackedGuideLinkRevision','worker','members','evidenceUrl','reason','observedAt','recordedAt','coverage'];
function guideDelivery(d){if(!d)return undefined;const out=pick(d,guideFields);for(const k of ['candidateProof','candidateObservation','production'])if(d[k])out[k]=pick(d[k],guideFields);return out}
function currentGuide(p,now){
 const result={projection:guideLinkProjection(p,now)};
 if(result.projection.coverage){result.projection.historicalCount=result.projection.coverage.filter(c=>c.status==='historical').length;result.projection.coverage=result.projection.coverage.filter(c=>c.status!=='historical')}
 if(p.guideLink){result.link=pick(p.guideLink,['revision','known','pending']);const o=p.guideLink.observation;if(o)result.link.observation={...pick(o,['status','access','sourceUrl','identity','observedAt','evidenceUrl','reason']),coverageRef:{kind:'projects',id:p.id,field:'guideLink.observation.coverage'},coverageCount:o.coverage?.length??0}}
 if(p.guide)result.native=pick(p.guide,['revision','environments','inventory','status','updatedAt']);
 return result;
}
function practice(d,w){
 if(!d)return undefined;
 const run=(d.runs??[]).find(r=>r.scope?.worker?.runId===w?.runId&&r.scope?.worker?.generation===w?.generation)??(d.requalification?.scope?.worker?.runId===w?.runId&&d.requalification?.scope?.worker?.generation===w?.generation?d.requalification:null);
 const out={version:d.version,runCount:d.runs?.length??0,...pick(d,['originalPlanArchive','priorRunArchive'])};
 const archiveIds=new Set([d.originalPlanArchive?.eventId,d.priorRunArchive?.eventId,d.requalification?.compatibility?.priorTerminalEventId,d.requalification?.compatibility?.historicReviewLineage?.archive?.eventId,d.requalification?.compatibility?.historicReviewLineage?.terminalEventId].filter(Boolean));
 out.archiveRefs=[...archiveIds].map(id=>({kind:'deliveryEvents',id}));
 if(!run)return out;
 out.current=pick(run,['scope','baseline','inheritedFrom','compatibility','observedAt','recordedAt']);
 if(run.members)out.current.members=run.members.map(m=>pick(m,['issueId','draftRevision','externalId','scope','assumptions','risks','dependencies','acceptance','tasks','tests']));
 if(run.execution){const e=run.execution;out.current.execution={...pick(e,['version','planRevision','integrationOrder','waves','integratedCommit','integratedTree','createdAt']),constitution:pick(e.constitution,['mode','sourceUrl','sourceCommit','sourceTree','documents','evidenceUrl']),tasks:(e.tasks??[]).map(t=>pick(t,['id','memberId','planTaskId','owner','worktree','branch','paths','modules','resources','uncertain','dependsOn','constitutionIds','testIds','status','claim','checkpoint','verification','integration','lastObservedAt'])),planUpdateCount:e.planUpdates?.length??0}}
 const latest=new Map();for(const v of run.proofs??[])latest.set(JSON.stringify([v.memberId,v.testId,v.stage,v.taskId??null,v.combined??false]),v);
 out.current.testCount=run.proofs?.length??0;out.current.tests=[...latest.values()].map(v=>pick(v,['memberId','testId','testDigest','stage','outcome','sourceCommit','sourceTree','testedAt','evidenceUrl','exitCode','logDigest','taskId','combined','recordedAt','lateRecorded','inheritedFromWorker']));
 return out;
}
function compactProject(p,now){
 const q=pick(p.queueControl,['revision','activeIssueId','activeWorkstreamId','activeBatch','autoImplementation','autoOrder','autoBatch','pendingDrafts','approvedDrafts','changesRequested','verificationPending','queuedCount','selectedPMStatus','selectedRelease','plannedBatches','plannedBlocked','recommendation','retiringIssueId']);
 return {...pick(p,['id','name','description','status','identity','sourceUrl','worker','workflowTeam','ciPolicy','shelfRequested','updatedAt']),queueControl:q,guide:currentGuide(p,now)};
}
// Descriptive phase from retained observations, not a release or dispatch permit.
function phaseView(root,review,worker,cleanup,issues,intakes,pmCurrent){
 let number,reason;
 if(root){
  if(root.status==='closed'){number=8;reason='Selected provider closure retained'}
  else if(review?.status==='approved'&&!pmCurrent){number=5;reason='Retained PM decision does not match current exact candidate; reconcile'}
  else if(review?.status==='approved'){
   if(review.candidateType==='evidence_only'||root.release?.phase==='verified'&&(!root.guideDelivery||root.guideDelivery.status==='production_verified')){number=8;reason='Exact approved or verified delivery; provider closure remains authoritative'}
   else if(root.release?.phase==='publishing'||root.release?.phase==='verified'||root.release?.lastStage==='publishing'){number=7;reason='Actual publication retained; verify live identity and safeguards'}
   else{number=6;reason='Exact PM decision retained; normal release guards still apply'}
  }else if(review?.status==='pending'||worker?.taskId===root.id&&worker.phase==='succeeded'){number=5;reason='Exact candidate qualification or PM review'}
  else if(worker?.taskId===root.id&&ownsRun(worker)){number=4;reason='Exact retained worker and implementation plan'}
  else if(root.external?.prHead){number=5;reason='Designated candidate exists; verify current qualification'}
  else{number=3;reason='Source materialized or selected; actual dispatch required'}
 }else if(cleanup){number=9;reason='Terminal provider closure retained; reconcile exact outstanding cleanup externally'}
 else if(issues.some(i=>i.status==='approved'||i.status==='open'||i.status==='verification_pending'||i.status==='adoption_pending')){number=3;reason='Approved or open scope awaits verified source/selection'}
 else if(issues.some(i=>['draft','changes_requested','duplicate_pending','duplicate_match'].includes(i.status))){number=2;reason='Exact draft refinement or first owner decision'}
 else if(intakes.some(i=>i.agreement?.status==='agreed')){number=1;reason='Owner agreement retained; no draft or dispatch inferred'}
 else return {number:null,reason:'No retained actionable phase'};
 return {number,reason};
}
function nextAction(phase,status,root,review,worker,approvalExact,pmCurrent,attention,now){
 if(root&&!approvalExact)return 'Reconcile exact approved draft and project source before dispatch or release';
 if(review?.status==='approved'&&!pmCurrent)return 'Reconcile exact candidate source before any release';
 if(attention)return attention.nextStep;
 if(['blocked','on_hold'].includes(status.key))return status.reason??worker?.hold?.resumeCondition??'Reconcile the actual blocker before acting';
 if(worker&&ownsRun(worker)&&worker.phase==='running'&&!leaseFresh(worker,now))return 'Reconcile the exact expired worker lease and checkpoint before any new work';
 if(review?.status==='pending')return 'Await the exact owner PM Testing decision; no merge or Production action';
 return ({
  1:'Refine the exact retained owner agreement into a draft; do not create a provider issue',
  2:'Complete the exact duplicate check and draft refinement; await the first owner decision',
  3:root?'Verify current selection and provider coordination before actual worker dispatch':'Verify exact approved scope and duplicate evidence before the single provider creation or selection',
  4:'Continue the exact retained plan, dependency order, checkpoints and tests under the current lease',
  5:'Verify exact candidate source, required checks, Guide and Staging; publish the eligible PM Showcase',
  6:'Recheck the exact approved candidate, current provider main, checks and release slot; follow the existing release guards',
  7:'Verify actual live or distributed identity, health, access, data, rollback and matching Guide',
  8:'Independently verify exact provider closure only after the existing delivery guards',
  9:'Reconcile exact retained coordination cleanup and continue the next eligible scope'
 })[phase.number]??status.reason??null;
}
const allowedRecord=(kind,row)=>kind==='projects'||kind==='deliveryEvents'||row?.status!=='purged'&&!row?.orphanRemoval&&!row?.purged;
function selectedSQL(){return "SELECT json_extract(record,'$.queueControl.activeIssueId') FROM workbench_records WHERE kind='projects' AND id=? UNION SELECT j.value FROM workbench_records r,json_each(r.record,'$.queueControl.activeBatch.issueIds') j WHERE r.kind='projects' AND r.id=? UNION SELECT json_extract(record,'$.worker.taskId') FROM workbench_records WHERE kind='projects' AND id=?"}
async function snapshot(store,g,p,now){
 grant(g);await store.migrate();const db=store.db,id=p.id,selected=selectedSQL(),selArgs=[id,id,id];
 // Bound routine rows, prioritizing selected and exact queue members. Historical
 // bodies and plan archives are not loaded. Overflow explicitly requests the
 // existing full reader rather than silently claiming complete context.
 const queries=[
  stmt(db,metaSQL),stmt(db,projectSQL,id),
  stmt(db,`SELECT id,record FROM workbench_pipeline_records WHERE kind='issues' AND json_extract(record,'$.projectId')=? AND (${notEnded} OR id IN (${selected})) ORDER BY CASE WHEN id IN (${selected}) THEN 0 WHEN json_extract(record,'$.queued')=1 THEN 1 ELSE 2 END,COALESCE(json_extract(record,'$.position'),999999),id LIMIT ?`,id,...selArgs,...selArgs,limit+1),
  stmt(db,`SELECT id,record FROM workbench_structured_review_records WHERE kind='pmReviews' AND json_extract(record,'$.projectId')=? AND id IN (SELECT json_extract(record,'$.pm.id') FROM workbench_pipeline_records WHERE kind='issues' AND json_extract(record,'$.projectId')=? AND id IN (${selected})) ORDER BY id LIMIT ?`,id,id,...selArgs,limit+1),
  stmt(db,`SELECT id,record FROM workbench_structured_review_records WHERE kind='questions' AND json_extract(record,'$.projectId')=? AND (json_extract(record,'$.status')='pending' OR (json_extract(record,'$.scope.issueId') IN (${selected}) AND json_extract(record,'$.scope.runId')=(SELECT json_extract(record,'$.worker.runId') FROM workbench_records WHERE kind='projects' AND id=?))) ORDER BY id LIMIT ?`,id,...selArgs,id,limit+1),
  stmt(db,`SELECT id,record FROM workbench_records WHERE kind='workstreams' AND json_extract(record,'$.projectId')=? AND json_type(record,'$.orphanRemoval') IS NULL AND (id IN (SELECT 'issue:'||id FROM workbench_pipeline_records WHERE kind='issues' AND json_extract(record,'$.projectId')=? AND (${notEnded} OR id IN (${selected}))) OR id=(SELECT json_extract(record,'$.queueControl.activeWorkstreamId') FROM workbench_records WHERE kind='projects' AND id=?) OR id=(SELECT json_extract(record,'$.worker.workstreamId') FROM workbench_records WHERE kind='projects' AND id=?) OR (id NOT LIKE 'issue:%' AND json_extract(record,'$.status') IN ('running','waiting','queued','blocked','paused','stale'))) ORDER BY CASE WHEN id=(SELECT json_extract(record,'$.queueControl.activeWorkstreamId') FROM workbench_records WHERE kind='projects' AND id=?) THEN 0 ELSE 1 END,id LIMIT ?`,id,id,...selArgs,id,id,id,limit+1),
  stmt(db,`SELECT id,record FROM workbench_pipeline_records WHERE kind='intakes' AND json_extract(record,'$.projectId')=? AND (json_extract(record,'$.agreement.status')='agreed' OR id IN (SELECT json_extract(record,'$.requestId') FROM workbench_pipeline_records WHERE kind='issues' AND json_extract(record,'$.projectId')=? AND (${notEnded} OR id IN (${selected})))) AND COALESCE(json_extract(record,'$.purged'),0)=0 ORDER BY id LIMIT ?`,id,id,...selArgs,limit+1)
 ];
 const [m,pr,...lists]=await db.batch(queries),revision=checkedMeta(m.results[0]),p0=source(pr.results[0],p),overflow=lists.some(r=>r.results.length>limit);
 const [issues,pmReviews,questions,workstreams,intakes]=lists.map(r=>data(r.results.slice(0,limit)));
 const q=p0.queueControl??{},rootId=q.activeIssueId??null,memberIds=q.activeBatch?.issueIds??(rootId?[rootId]:[]),selectedIds=new Set(memberIds),root=issues.find(i=>i.id===rootId),missing=memberIds.filter(id=>!issues.some(i=>i.id===id));
 const missingRefs=[];for(const i of issues.filter(i=>selectedIds.has(i.id))){if(i.pm?.id&&!pmReviews.some(r=>r.id===i.pm.id))missingRefs.push({kind:'pmReviews',id:i.pm.id});if(i.requestId&&!intakes.some(r=>r.id===i.requestId))missingRefs.push({kind:'intakes',id:i.requestId})}if(q.activeWorkstreamId&&!workstreams.some(w=>w.id===q.activeWorkstreamId))missingRefs.push({kind:'workstreams',id:q.activeWorkstreamId});
 const dependencyRefs=issues.flatMap(i=>i.dependencies??[]);let dependencyState={projects:[],issues:[]};
 if(dependencyRefs.length){dependencyState=await store.readMutation([["dependencyRefs",JSON.stringify(dependencyRefs.slice(0,100))]]);if(dependencyState.revision!==revision)fail("Workspace changed; retry exact context read",409)}
 const state={projects:[p0,...(dependencyState.projects??[]).filter(p=>p.id!==p0.id)],issues:[...issues,...(dependencyState.issues??[]).filter(i=>!issues.some(v=>v.id===i.id))],pmReviews,questions,workstreams};
 const review=pmReviews.find(r=>r.id===root?.pm?.id),cleanupIssue=issues.find(i=>i.id===p0.worker?.taskId&&i.status==='closed');
 const records=[await ref('projects',pick(p0,projectFields)),...await Promise.all([...issues.map(i=>['issues',i]),...pmReviews.map(r=>['pmReviews',r]),...questions.map(r=>['questions',r]),...workstreams.map(r=>['workstreams',r]),...intakes.map(r=>['intakes',r])].map(([k,r])=>ref(k,r)))];
 const currentIssues=await Promise.all(issues.map(async i=>{
  const selected=selectedIds.has(i.id)||i.id===cleanupIssue?.id,draft=['draft','changes_requested','duplicate_pending'].includes(i.status),v=pick(i,selected?issueFields:draft?[...queueFields,'body','ownerSummary','requestId']:queueFields);
  v.displayStatus=issueStatus(state,i,now);if(i.dependencies?.length)v.dependencyReadiness=dependencyReadiness(state,i);
  if(i.approval)v.approvalExact=i.approval.authority==='authenticated-instance-owner'&&i.approval.draftRevision===i.draftRevision&&i.approval.title===i.title&&i.approval.body===i.body&&same(i.approval.target,i.target)&&same(i.target,{identity:p0.identity,sourceUrl:p0.sourceUrl})&&same(i.approval.ownerSummary??null,i.ownerSummary??null);
  const d=v.duplicatePreflight;if(d?.draft&&d.create){
   v.duplicatePreflight={...d,create:{...d.create}};
   for(const field of ['candidates','coverage'])if(d.draft[field]!==undefined&&same(d.draft[field],d.create[field])){
    delete v.duplicatePreflight.create[field];v.duplicatePreflight.create[field+'Ref']={kind:'issues',id:i.id,field:'duplicatePreflight.draft.'+field,sha256:await tokenDigest(JSON.stringify(d.draft[field]))};
   }
   if(v.duplicatePreflight.create.candidates&&Array.isArray(d.draft.candidates)&&Array.isArray(d.create.candidates)){
    v.duplicatePreflight.create.candidates=await Promise.all(d.create.candidates.map(async candidate=>{const index=d.draft.candidates.findIndex(v=>same(v,candidate));return index<0?candidate:{evidenceRef:{kind:'issues',id:i.id,field:'duplicatePreflight.draft.candidates.'+index,sha256:await tokenDigest(JSON.stringify(candidate))}}}));
   }
  }
  if(selected){
   if(v.approval&&v.approval.body===v.body){v.approval={...v.approval};delete v.approval.body;v.approval.bodyRef={kind:'issues',id:i.id,field:'body',sha256:await tokenDigest(JSON.stringify(v.body))}}
   if(v.guideDelivery)v.guideDelivery=guideDelivery(v.guideDelivery);
   if(i.deliveryPractice)v.deliveryPractice=practice(i.deliveryPractice,p0.worker);
   if(v.release?.plan&&review?.releasePlan&&same(v.release.plan,review.releasePlan)){v.release={...v.release};delete v.release.plan;v.release.planRef={kind:'pmReviews',id:review.id,field:'releasePlan',sha256:await tokenDigest(JSON.stringify(review.releasePlan))}}
  }return v;
 }));
 const currentPM=await Promise.all(pmReviews.map(async r=>{const v=pick(r,pmFields);if(v.decision?.releasePlan&&same(v.decision.releasePlan,v.releasePlan)){v.decision={...v.decision};delete v.decision.releasePlan;v.decision.releasePlanRef={kind:'pmReviews',id:r.id,field:'releasePlan',sha256:await tokenDigest(JSON.stringify(v.releasePlan))}}
  if(r.guideDelivery)v.guideDelivery={...guideDelivery(r.guideDelivery),proofRef:{kind:'pmReviews',id:r.id,field:'guideDelivery',sha256:await tokenDigest(JSON.stringify(r.guideDelivery))}};
  if(r.deliveryPractice){const d=r.deliveryPractice;v.qualification={...pick(d,['version','worker','source','planRecordedAt','baseline','candidate','candidateTree','executionPermit']),memberIds:(d.members??[]).map(m=>m.issueId),testResults:(d.members??[]).flatMap(m=>(m.tests??[]).map(t=>({memberId:m.issueId,testId:t.id,baseline:pick(t.baseline,['outcome','sourceCommit','sourceTree','testDigest','logDigest','evidenceUrl']),candidate:pick(t.candidate,['outcome','sourceCommit','sourceTree','testDigest','logDigest','evidenceUrl'])}))),proofRef:{kind:'pmReviews',id:r.id,field:'deliveryPractice',sha256:await tokenDigest(JSON.stringify(d))}}}
  return v}));

 const status=projectStatus(state,p0,now),attention=terminalDeliveryAttention(state,p0),worker=p0.worker,coord=root?.workflowCoordination;
 const pmCurrent=pmContextCurrent(state,p0,root,review),approvalExact=!!currentIssues.find(i=>i.id===rootId)?.approvalExact;
 const phase=phaseView(root,review,worker,cleanupIssue,issues,intakes,pmCurrent),currentCI=Object.values(p0.ciMonitor?.current??{}).filter(o=>o.route?.issueId===rootId);
 let context={project:compactProject(p0,now),selected:{rootId,memberIds,missingMemberIds:missing,missingRefs},status,phase,cleanup:cleanupIssue?{issueId:cleanupIssue.id,terminalWorker:worker,providerClosure:cleanupIssue.external,coordination:cleanupIssue.workflowCoordination??null}:null,conditions:{workerOwned:ownsRun(worker),workerLeaseFresh:leaseFresh(worker,now),providerWorkLeaseFresh:!!coord?.work?.expiresAt&&Date.parse(coord.work.expiresAt)>Date.parse(now),providerObservationFresh:!!coord?.observedAt&&Math.abs(Date.parse(now)-Date.parse(coord.observedAt))<=60000,sourceReceiptFresh:!!root?.external?.receipt?.observedAt&&Math.abs(Date.parse(now)-Date.parse(root.external.receipt.observedAt))<=60000,approvalStatus:root?.approval?.authority??null,approvalExact,pmStatus:review?.status??null,pmCandidateCurrent:pmCurrent,releasePhase:root?.release?.phase??q.selectedRelease?.phase??null,executionPermit:false},nextAction:nextAction(phase,status,root,review,worker,approvalExact,pmCurrent,attention,now),attention,issues:currentIssues,pmReviews:currentPM,questions,workstreams:workstreams.map(w=>pick(w,['id','projectId','title','status','nextStep','evidenceUrl','updatedAt','reporterId','reportSource','workerRun'])),intakes:await Promise.all(intakes.map(async i=>({...pick(i,['id','projectId','status','source','agreement','createdAt','updatedAt','issueIds','artifactIds']),...i.agreement?.status==='agreed'?{input:pick(i.input,['text','artifactIds','sourceId','channel'])}:i.input?{inputRef:{kind:'intakes',id:i.id,field:'input',sha256:await tokenDigest(JSON.stringify(i.input))}}:{}}))),ci:currentCI,ciActionable:rootId?ciSelected(p0,rootId):[],records,complete:!overflow&&!missing.length&&!missingRefs.length};
 if(review?.status==='approved')context.selected.reviewId=review.id;
 if(!context.complete)context.refreshReason='Active context bound or missing member; use exact records or full workflow before acting';
 if(bytes(context)>MAX_ACTIVE-1024){
  // Retain exact identity/refs and explicit fallback, never truncate an approval
  // or a body into an apparently complete decision package.
  context={project:pick(p0,['id','name','identity','sourceUrl','status']),selected:context.selected,status,phase,conditions:context.conditions,records,complete:false,refreshReason:'Active context exceeds bounded response; use exact records or full workflow before acting'};
 }
 if(bytes(context)>MAX_ACTIVE-1024)fail('Active context references exceed bound; use full workflow',413);
 await pinned(store,revision);return {revision,context};
}
function b64(s){return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')}
function unb64(s){return atob(s.replace(/-/g,'+').replace(/_/g,'/'))}
async function signature(g,p,body){const key=await crypto.subtle.importKey('raw',encoder.encode(g.digest),{name:'HMAC',hash:'SHA-256'},false,['sign']);const signed=await crypto.subtle.sign('HMAC',key,encoder.encode(JSON.stringify([g.id,g.version,projectBinding(p),body])));return Array.from(new Uint8Array(signed),x=>x.toString(16).padStart(2,'0')).join('')}
async function cursor(g,p,revision,hash){const body=b64(JSON.stringify([1,revision,hash]));return body+'.'+await signature(g,p,body)}
async function parseCursor(g,p,raw){
 if(typeof raw!=='string'||!/^[-_a-zA-Z0-9]{1,300}\.[a-f0-9]{64}$/.test(raw))fail('Invalid workflow change cursor');
 const [body,sig]=raw.split('.');if(await signature(g,p,body)!==sig)fail('Invalid or foreign workflow change cursor');
 let x;try{x=JSON.parse(unb64(body))}catch{fail('Invalid workflow change cursor')}
 if(!Array.isArray(x)||x.length!==3||x[0]!==1||!Number.isSafeInteger(x[1])||x[1]<0||!/^([a-f0-9]{64})$/.test(x[2]))fail('Invalid workflow change cursor');return {revision:x[1],hash:x[2]};
}
export async function workflowActive(store,g,p,now){const v=await snapshot(store,g,p,now),hash=await tokenDigest(JSON.stringify(v.context));return {version:1,...v,cursor:await cursor(g,p,v.revision,hash)}}
export async function workflowChanges(store,g,p,now,url){
 grant(g);if([...url.searchParams.keys()].some(k=>k!=='cursor')||url.searchParams.getAll('cursor').length!==1)fail('Exact workflow change cursor required');
 const old=await parseCursor(g,p,url.searchParams.get('cursor')),v=await snapshot(store,g,p,now),hash=await tokenDigest(JSON.stringify(v.context));
 if(old.revision>v.revision)fail('Workflow cursor revision unavailable',409);
 if(old.hash!==hash)return {version:1,revision:v.revision,unchanged:false,refreshRequired:true,reason:'Active context changed; read /workflow/active again'};
 return {version:1,revision:v.revision,unchanged:true,cursor:await cursor(g,p,v.revision,hash)};
}
export async function workflowRecord(store,g,p,kind,id,url){
 grant(g);if(!Object.hasOwn(recordKinds,kind)||!g.scopes.includes(recordKinds[kind]))fail('Workflow record unavailable',404);
 const params=url.searchParams;if([...params.keys()].some(k=>!['revision','sha256'].includes(k))||params.getAll('revision').length>1||params.getAll('sha256').length>1)fail('Unsupported record query');
 const rev=params.get('revision'),digest=params.get('sha256');if(rev!==null&&!/^(0|[1-9]\d{0,14})$/.test(rev)||digest!==null&&!/^[a-f0-9]{64}$/.test(digest))fail('Invalid exact record reference');
 await store.migrate();const db=store.db;
 let query;
 if(kind==='projects'){if(id!==p.id)fail('Workflow record unavailable',404);query=stmt(db,projectSQL,id)}
 else if(kind==='deliveryEvents'){
  // Only exact retained issue-scoped delivery evidence/history lineage, not
  // arbitrary audit events, reporter receipts, captures, or attachments.
  query=stmt(db,`SELECT r.id,r.record FROM workbench_records r WHERE r.kind='events' AND r.id=? AND json_extract(r.record,'$.projectId')=? AND (json_extract(r.record,'$.type') IN ('agent.delivery.practice','agent.delivery.guide','agent.worker.lifecycle') OR (json_extract(r.record,'$.type')='agent.release.record' AND json_type(r.record,'$.premergeReleaseArchive')='object')) AND EXISTS(SELECT 1 FROM workbench_pipeline_records i WHERE i.kind='issues' AND json_extract(i.record,'$.projectId')=? AND COALESCE(json_extract(i.record,'$.status'),'')!='purged' AND (json_extract(r.record,'$.entityId')=i.id OR json_extract(r.record,'$.entityId')='issue:'||i.id))`,id,p.id,p.id)
 }else query=stmt(db,"SELECT id,record FROM workbench_all_records_v7 WHERE kind=? AND id=? AND json_extract(record,'$.projectId')=?",kind,id,p.id);
 const [m,pr,r]=await db.batch([stmt(db,metaSQL),stmt(db,projectSQL,p.id),query]),revision=checkedMeta(m.results[0]);source(pr.results[0],p);
 if(rev!==null&&Number(rev)!==revision)fail('Workspace changed; refresh exact record reference',409);
 const row=r.results[0];if(!row||encoder.encode(row.record).length>MAX_RECORD)fail('Workflow record unavailable',404);
 const raw=JSON.parse(row.record);if(raw.id!==id)fail('Exact workflow record identity unavailable',503);if(!allowedRecord(kind,raw))fail('Workflow record unavailable',404);
 if(kind==='deliveryEvents'&&raw.premergeReleaseArchive||kind==='issues'&&raw.premergeReleaseArchives){
  // Original archives are verified by the same revision-pinned store reader;
  // routine compact context still carries only the bounded references.
  const issueId=kind==='issues'?id:raw.entityId,v=await store.readMutation([['issues',issueId]]);
  if(v.revision!==revision||!v.issues?.some(i=>i.id===issueId&&i.projectId===p.id)||kind==='deliveryEvents'&&!v.events?.some(e=>e.id===id&&same(e,raw))||kind==='issues'&&!v.issues.some(i=>i.id===id&&same(i,raw)))fail('Exact premerge archive reference changed; refresh',409);
 }
 const record=kind==='projects'?pick(raw,projectFields):raw,sha256=await tokenDigest(JSON.stringify(record));
 if(digest!==null&&digest!==sha256)fail('Exact workflow record changed; refresh reference',409);
 await pinned(store,revision);return {version:1,revision,kind,id,sha256,record};
}
