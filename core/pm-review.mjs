import {guideDeliveryReport,requireCandidateGuide,requireReleaseGuide} from "./delivery-guide.mjs";
import {practiceReport,requirePractice} from "./delivery-practice.mjs";
import {APIError} from "./state.mjs";
import {releasePlan,applyReleaseObservation,applyPremergeDeferral} from "./release.mjs";
import {ciSelected} from "./ci-monitor.mjs";
import {ownerSummary} from "./owner-summary.mjs";
import {boundArtifacts} from "./workshop.mjs";
const fail=(m,s=400)=>{throw new APIError(m,s)};
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const PM_EVIDENCE_LIMIT=5*1024*1024, PM_ROW_LIMIT=65536;
const encoded=x=>new TextEncoder().encode(x).byteLength;
const recordBytes=x=>encoded(JSON.stringify(x));
function artifactBytes(s,ids){
 return ids.reduce((total,id)=>{const b=(s.artifactBindings||[]).find(a=>a.id===id),m=(s.artifacts||[]).find(a=>a.id===id);
  if(!b?.verified||!Number.isSafeInteger(b.size)||b.size<1||m?.size!==b.size||m.sha256!==b.sha256)fail("Verified immutable PM attachment size required",409);
  return total+b.size;},0);
}
function evidenceBudget(qualificationBytes,showcaseBytes,feedbackBytes=0){
 const totalBytes=qualificationBytes+showcaseBytes+feedbackBytes;
 if(totalBytes>PM_EVIDENCE_LIMIT)fail("PM evidence exceeds the 5 MiB aggregate allowance",409);
 return {limit:PM_EVIDENCE_LIMIT,qualificationBytes,showcaseBytes,feedbackBytes,totalBytes};
}
export function deliveryEvidenceProjection(r){
 if(r.deliveryEvidenceText!==undefined)return r.deliveryEvidenceText;
 return r.guideDelivery||r.deliveryPractice?JSON.stringify({...r.guideDelivery?{guide:r.guideDelivery}:{},...r.deliveryPractice?{practice:r.deliveryPractice}:{}},null,r.deliveryPractice?.execution?0:2):undefined;
}

const keys=(x,allowed)=>{if(!x||typeof x!=="object"||Array.isArray(x)||Object.keys(x).some(k=>!allowed.includes(k)))fail("Unsupported review field")};
const text=(x,n,max,required=false)=>{if(x==null)x="";if(typeof x!=="string"||x.length>max||required&&!x.trim()||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(x))fail("Invalid "+n);return x.trim()};
const key=(x,n)=>{x=text(x,n,160,true);if(!/^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/.test(x))fail("Invalid "+n);return x};
const gradeValues=new Set(["","A++","A+","A","A-","B+","B","B-","C+","C","C-","D+","D","D-","F"]);
const grade=x=>{x=text(x,"grade",3);if(!gradeValues.has(x))fail("Unsupported grade");return x};
const fresh=(x,now)=>{if(typeof x!=="string"||!x.endsWith("Z")||!Number.isFinite(Date.parse(x))||Math.abs(Date.parse(x)-Date.parse(now))>60000)fail("Fresh verified observation required",409)};
const list=(x,n,required=true)=>{if(!Array.isArray(x)||x.length>20||(required&&!x.length))fail("Provide "+n);return x.map(v=>text(v,n,1500,true))};
const link=(v,n,optional=false,local=false)=>{v=text(v,n,2048,!optional);if(!v)return "";let u;try{u=new URL(v)}catch{fail("Invalid "+n)}if(u.username||u.password||!(u.protocol==="https:"||(local&&u.protocol==="http:"&&["localhost","127.0.0.1","[::1]"].includes(u.hostname))))fail(n+" must use HTTPS (loopback only for local previews)");return u.href};
const project=(s,p)=>{const x=s.projects.find(x=>x.id===p.projectId);if(!x)fail("Project not found",404);return x};
const issue=(s,p,id)=>{const x=(s.issues||[]).find(i=>i.id===id&&i.projectId===p.id);if(!x)fail("Issue not found",404);return x};
const sameTarget=(p,i)=>equal(i.target,{identity:p.identity,sourceUrl:p.sourceUrl});
const active=(p,i)=>{if(i.retirement||!sameTarget(p,i)||p.queueControl?.activeIssueId!==i.id||i.status!=="open"||!i.approval||!i.external||p.shelfRequested||p.status==="shelved")fail("Review requires exact approved selected open root",409)};
const pmId=(i,rev)=>"pm:"+i.id+":"+rev;
const batchCurrent=(s,p,r,closure=false)=>{
 const b=p.queueControl?.activeBatch;if(!b)return !r.batchIssues?.length;
 if(!r.batchIssues||!equal(b.issueIds,r.batchIssues.map(x=>x.issueId)))return false;
 return r.batchIssues.every(x=>{const v=s.issues.find(i=>i.id===x.issueId&&i.projectId===p.id);return v&&sameTarget(p,v)&&v.approval?.draftRevision===x.draftRevision&&v.external?.externalId===x.externalId&&v.external?.prUrl===r.source.prUrl&&v.external?.prHead===r.candidate&&(v.status==="open"||closure&&v.status==="closed")});
};
// Explicit owner-approved read-only modes. The narrow legacy generated intake is
// supported without rewriting its already approved provider issue or marker.
function legacyGeneratedAudit(title,body){
 const m=/^## Requested Scope\n([^\n]+)\n\n## Acceptance Criteria\n- \[ \] Verify the requested behavior and preserve unrelated behavior\.\n- \[ \] Provide test evidence before PM Testing\.$/.exec(body);
 if(!m||title!==m[1].slice(0,160).trim())return false;
 const parts=m[1].split(/(?<=\.) /);
 if(parts.shift()!=="Run a complete analysis and audit of the app.")return false;
 // Product names are bounded noun slots, never a free-form instruction.
 const product="[A-Z][A-Za-z0-9]*(?: [A-Z][A-Za-z0-9]*){0,3}";
 const pattern=x=>new RegExp("^"+x+"$");
 const optional=x=>{if(x.test(parts[0]??""))parts.shift()};
 optional(/^It was diverted to being a web app and no longer a Mac app\.$/);
 optional(/^With that in mind, it'll be hosted on the homelab\.$/);
 optional(pattern("Initially it will be private ingress(?:, same as "+product+" and "+product+")?\\."));
 optional(/^It'll need a canary build and production build\.$/);
 if(!pattern("After running full analysis and audit, then run deep research and gather all the features(?:, capabilities, and functionalities of "+product+" software)?\\.").test(parts.shift()??""))return false;
 if(!pattern("Then do deep research to locate (?:open source API|any open source API, graphql, etc that is open to the public, no authentication to fulfill the needs to get "+product+" just as capable as "+product+" software)\\.").test(parts.shift()??""))return false;
 optional(/^Keep in mind that we've done some of the work already\.$/);
 if((parts[0]??"").startsWith("I need to be able to ")){
  // Only non-code activities, expressed as contextual desired capabilities;
  // never arbitrary verbs, code objects or additional imperatives.
  const capability=parts.shift().slice("I need to be able to ".length);
  const clauses=capability.replace(/, and so much more\.$|\.$/,"").split(" and ");
  const safe=/^(?:build (?:sermons|lessons|reports)|(?:Bible studies|study notes|reports)|research (?:commentaries|references|sources)|read\/study (?:the Bible|source texts|reference materials))$/;
  if(!capability.endsWith(".")||!clauses.length||clauses.some(c=>!safe.test(c)))return false;
 }
 optional(/^Whatever sources we use must be credible and reliable\.$/);
 return parts.length===0;
}
export function evidenceOnlyScope(i){
 const a=i.approval;if(!a||a.authority!=="authenticated-instance-owner"||a.draftRevision!==i.draftRevision||a.title!==i.title||a.body!==i.body||!equal(a.target,i.target))return false;
 const title=a.title.trim(),body=a.body.trim();
 const legacy=title==="Analyze the current state."&&body==="## Requested Scope\nAnalyze the current state.\n\n## Acceptance\n- Verify the requested behavior and preserve existing unrelated behavior.\n- Provide evidence before PM Testing.";
 const lines=body.split(/\r?\n/),mutating=/^(?:[-*] |\d+\. )?(?:\*\*)?(?:implement|fix|modify|change|update|add|remove|deploy|merge|patch|refactor|rewrite|edit|create|delete|replace|commit|push)\b/i;
 const explicit=/^(Audit|Analyze|Assess|Investigate|Inspect|Review)\b/i.test(title)&&!/\b(?:implement|fix|modify|update|add|remove|deploy|merge|patch|refactor|rewrite|edit|create|delete|replace|commit|push)\b/i.test(title)&&lines.includes("Work Mode: Evidence Only (No Repository Changes)")&&!lines.some(line=>mutating.test(line.trim()));
 // Older generated requests had no mode field. Admit only the bounded
 // historical audit form: recognized contextual sentences, two exact research
 // commands, and optional non-code user capabilities. Unknown clauses fail
 // closed. The generated title must bind the complete owner-approved text.
 const legacyAudit=legacyGeneratedAudit(title,body);
 return legacy||explicit||legacyAudit;
}
// Verified external report only: start/end source must match; no PR or check
// identity can coexist with a no-code qualification. This is an attestation
// by the trusted scoped adapter, not a substitute for independent provider read.
export function qualifiedNoCodeReceipt(p,i,r){
 const n=r.noCode;if(n===undefined)return null;
 keys(n,["startRevision","sourceRevision","sourceUrl","noSourceChanges"]);
 if(r.provider!=="github"||!evidenceOnlyScope(i)||i.external?.prUrl||i.external?.prHead||i.external?.checksUrl||i.adoption?.external?.prUrl||[r.prUrl,r.prHead,r.prNumber,r.prIssueId,r.checksUrl,r.checksHead].some(v=>v!==undefined)||n.noSourceChanges!==true||!(/^[a-f0-9]{40}$/.test(n.sourceRevision||""))||n.startRevision!==n.sourceRevision||n.sourceUrl!==p.sourceUrl.replace(/\/$/,"")+"/commit/"+n.sourceRevision)fail("Evidence-only receipt requires exact approved read-only scope, unchanged verified source and no PR/checks",409);
 return {startRevision:n.startRevision,sourceRevision:n.sourceRevision,sourceUrl:n.sourceUrl,noSourceChanges:true};
}
const evidenceType=r=>r?.candidateType==="evidence_only";
const approvedBinding=i=>({draftRevision:i.approval?.draftRevision,approvedAt:i.approval?.approvedAt,title:i.approval?.title,body:i.approval?.body,target:i.approval?.target,...i.approval?.ownerSummary?{ownerSummary:i.approval.ownerSummary}:{}});
const terminalBinding=p=>{const w=p.worker;return w&&{taskId:w.taskId,runId:w.runId,generation:w.generation,workstreamId:w.workstreamId,reporterId:w.reporterId,terminal:w.terminal}};
function validTerminal(p,i){
 const w=p.worker,t=w?.terminal;
 return w?.phase==="succeeded"&&w.taskId===i.id&&w.workstreamId==="issue:"+i.id&&typeof w.runId==="string"&&typeof w.reporterId==="string"&&Number.isSafeInteger(w.generation)&&t?.outcome==="succeeded"&&Number.isSafeInteger(t.seq)&&t.seq===w.lastSeq&&typeof t.observedAt==="string"&&typeof t.recordedAt==="string"&&typeof t.evidenceUrl==="string"&&!!t.evidenceUrl;
}
export const evidenceCandidate=(e,w,revision)=>"evidence:"+e.noCode.sourceRevision+":"+w.generation+":"+w.terminal.seq+":"+revision;
function evidenceManifest(p,i,e,revision,artifactIds,s,evidenceUrl){
 if(!evidenceOnlyScope(i)||!e.noCode||e.provider!=="github"||e.prUrl||e.prHead||e.checksUrl||p.queueControl?.activeBatch||i.batchRootId||!validTerminal(p,i)||p.worker.terminal.evidenceUrl!==evidenceUrl)fail("Evidence-only PM requires exact approved no-code source and terminal success",409);
 const artifacts=artifactIds.map(id=>{const b=s.artifactBindings.find(a=>a.id===id);return {id,sha256:b.sha256,size:b.size,mime:b.mime,scope:structuredClone(b.scope)}});
 return {approvedDraft:structuredClone(approvedBinding(i)),source:structuredClone(e.noCode),worker:structuredClone(terminalBinding(p)),evidenceUrl,artifacts};
}
function evidenceCurrent(s,p,i,r,e=i.external){
 const m=r.evidenceManifest;
 return !!m&&evidenceOnlyScope(i)&&e?.provider==="github"&&!!e.noCode&&!e.prUrl&&!e.prHead&&!e.checksUrl&&!p.queueControl?.activeBatch&&!i.batchRootId&&validTerminal(p,i)&&equal(m.approvedDraft,approvedBinding(i))&&equal(m.source,e.noCode)&&equal(m.worker,terminalBinding(p))&&m.evidenceUrl===p.worker.terminal.evidenceUrl&&r.evidenceUrl===m.evidenceUrl&&equal(r.artifactIds,m.artifacts.map(a=>a.id))&&r.candidate===evidenceCandidate(e,p.worker,r.revision);
}
// Owner-facing attention projection must recognize evidence-only candidates using
// the same immutable source, approved-draft and worker checks as the approval gate.
export function evidenceCandidateCurrent(s,p,i,r){
 return !!p&&!!i&&evidenceType(r)&&i.projectId===p.id&&r.projectId===p.id&&r.issueId===i.id&&p.queueControl?.activeIssueId===i.id&&i.status==="open"&&!p.shelfRequested&&p.status!=="shelved"&&sameTarget(p,i)&&i.pm?.id===r.id&&i.pm?.revision===r.revision&&i.pm?.candidate===r.candidate&&r.source?.externalId===i.external?.externalId&&r.source?.repositoryId===i.external?.repositoryId&&equal(r.source?.target,i.target)&&evidenceCurrent(s,p,i,r);
}
const sourceMatches=(s,p,i,r,e=i.external)=>r.source.externalId===e?.externalId&&(r.source.provider!=="github"||r.source.repositoryId===e?.repositoryId)&&r.source.provider===e?.provider&&equal(r.source.target,i.target)&&(evidenceType(r)?evidenceCurrent(s,p,i,r,e):r.source.prUrl===(e.prUrl??"")&&(r.source.provider!=="github"||r.candidate===e.prHead));
// Descriptive read-only scope check for compact agent context. Reuse the exact
// existing candidate/source/batch predicates; a true result is not a permit.
// A verified partially closed batch retains its exact closure lineage.
export function pmContextCurrent(s,p,i,r){
 if(!p||!i||!r)return false;
 if(evidenceType(r))return evidenceCandidateCurrent(s,p,i,r);
 const closure=!!p.queueControl?.activeBatch&&i.release?.phase==='verified'&&r.status==='approved';
 if(i.projectId!==p.id||r.projectId!==p.id||r.issueId!==i.id||p.queueControl?.activeIssueId!==i.id||i.retirement||p.shelfRequested||p.status==='shelved'||!i.approval||!i.external||!sameTarget(p,i)||i.status!=='open'&&!(closure&&i.status==='closed'))return false;
 return i.pm?.id===r.id&&i.pm.revision===r.revision&&i.pm.candidate===r.candidate&&i.pm.status===r.status&&sourceMatches(s,p,i,r)&&batchCurrent(s,p,r,closure);
}
const current=(s,p,i,r)=>{active(p,i);if(!r||i.pm?.id!==r.id||i.pm?.revision!==r.revision||i.pm?.candidate!==r.candidate||i.pm?.status!==r.status||!sameTarget(p,i)||!sourceMatches(s,p,i,r)||!batchCurrent(s,p,r))fail("Candidate is stale or superseded",409);return r};
const findPM=(s,id)=>{const r=(s.pmReviews||[]).find(x=>x.id===id);if(!r)fail("PM Testing review not found",404);return r};
const result=(p,r,message)=>({projectId:p.id,summary:message,context:{entityId:r.id,title:r.title,status:r.status}});
export const isStructuredAction=t=>["pm.publish","pm.decide","question.create","question.respond"].includes(t);
export const isStructuredReport=t=>["pm.showcase","question.request","pm.merge_scope","pm.evidence_scope","pm.observe","question.observe","release.record","delivery.guide","delivery.practice"].includes(t);
function showcase(s,p,i,input,now,reporter){
 keys(input,["projectId","issueId","revision","candidate","candidateType","title","description","changes","whatToTest","checks","limitations","appUrl","guideUrl","artifactIds","mergeAfterPM","evidenceUrl","batchIssues","releasePlan","ownerSummary"]);
 active(p,i);const previous=i.pm?s.pmReviews?.find(r=>r.id===i.pm.id):null;
 if(i.pm&&!previous)fail("Prior review unavailable",409);
 const revision=input.revision;if(!Number.isSafeInteger(revision)||revision!==(previous?.revision??0)+1)fail("Review revision changed",409);
 if(previous&&!["changes_requested","superseded"].includes(previous.status)){
   if(previous.status==="approved"&&(previous.candidate===input.candidate||i.external.provider==="github"&&(!evidenceType(previous)||evidenceCurrent(s,p,i,previous))))fail("Prior candidate needs actionable feedback or verified source invalidation",409);
   previous.priorStatus=previous.status;previous.status="superseded";previous.supersededByHead=input.candidate;
 }
 const candidate=key(input.candidate,"exact candidate"),id=pmId(i,revision),provider=i.external.provider,isGit=provider==="github",evidenceOnly=input.candidateType==="evidence_only";
 if(i.workflow?.coordinationRequired&&!evidenceOnly&&input.releasePlan?.policy!=="source-only-after-pm"){
  const proof=i.workflowCoordination,stage=proof?.stage;const previewOnly=!input.appUrl&&proof?.preview?.mode==="verified-private-artifact"&&proof.preview.candidate===candidate&&proof.preview.tree===input.releasePlan?.candidateTree&&Array.isArray(input.artifactIds)&&input.artifactIds.length>0;let target;try{if(!previewOnly)target=new URL(input.appUrl).origin}catch{fail("Exact reserved Staging target required",409)}
  if((!previewOnly&&(!stage||stage.candidate!==candidate||stage.tree!==input.releasePlan?.candidateTree||stage.targetOrigin!==target))||!(previewOnly?proof.preview.observedAt:stage?.observedAt)||Math.abs(Date.parse(now)-Date.parse(previewOnly?proof.preview.observedAt:stage.observedAt))>60000)fail("Independently verified exact Stage candidate required before Showcase",409);
 }
 if(input.candidateType!==undefined&&!evidenceOnly)fail("Unsupported candidate type");
 if(evidenceOnly&&previous&&!evidenceType(previous))fail("A designated PR review cannot become evidence-only",409);
 if(!["github","local","site"].includes(provider))fail("No supported exact PM source adapter",409);
 if(evidenceOnly){
  if(!isGit||!i.external.noCode||!validTerminal(p,i)||candidate!==evidenceCandidate(i.external,p.worker,revision)||input.mergeAfterPM!==false||input.batchIssues!==undefined)fail("Exact verified evidence-only GitHub candidate required; no merge or batch authority",409);
  fresh(i.external.receipt.observedAt,now);
 }else if(isGit){
  if(!/^[a-f0-9]{40}$/.test(candidate)||candidate!==i.external.prHead||!i.external.prUrl||!i.external.checksUrl||!i.external.url)fail("Candidate must match designated verified PR and checks head",409);
  fresh(i.external.receipt.observedAt,now);
  if(previous&&!evidenceType(previous)&&previous.source.prUrl!==i.external.prUrl)fail("Revision must retain designated PR",409);
 }else if(i.external.prUrl||typeof i.external.externalId!=="string")fail("Local/Site source must use its actual identity",409);
 if(typeof input.mergeAfterPM!=="boolean"||!isGit&&input.mergeAfterPM)fail("Only explicit GitHub exact-head merge scope supported");
 let batchIssues;const b=p.queueControl?.activeBatch;
 if(b){if(!Array.isArray(input.batchIssues)||!equal(b.issueIds,input.batchIssues.map(x=>x.issueId)))fail("Exact combined scope must include every selected batch issue in order",409);
  batchIssues=input.batchIssues.map(x=>{keys(x,["issueId","acceptance","evidenceUrl","ownerSummary"]);const v=issue(s,p,x.issueId);const prior=b.original.find(a=>a.issueId===v.id);if(v.status!=="open"||!sameTarget(p,v)||v.approval?.draftRevision!==prior?.draftRevision||v.external?.externalId!==prior?.providerIssueId||v.external?.prUrl!==i.external.prUrl||v.external?.prHead!==candidate||!v.external?.checksUrl)fail("Batch members must bind exact approved draft and shared PR checks head",409);fresh(v.external.receipt.observedAt,now);return {issueId:v.id,issueNumber:v.external.number,issueUrl:v.external.url,title:v.title,draftRevision:v.draftRevision,externalId:v.external.externalId,acceptance:text(x.acceptance,"per-issue acceptance",1500,true),evidenceUrl:link(x.evidenceUrl,"per-issue evidence"),...x.ownerSummary?{ownerSummary:ownerSummary(x.ownerSummary,{draftRevision:v.draftRevision,revision,candidate})}:{}};});
 }else if(input.batchIssues!==undefined)fail("No selected batch",409);
 const checks=input.checks;if(!Array.isArray(checks)||(!evidenceOnly&&checks.length<1)||checks.length>12)fail("Provide verified checks");
 const checked=checks.map(c=>{keys(c,["label","status","required","evidenceUrl"]);if(!["passed","failed","pending","skipped","not_applicable"].includes(c.status)||typeof c.required!=="boolean")fail("Invalid check status");return {label:text(c.label,"check label",160,true),status:c.status,required:c.required,evidenceUrl:link(c.evidenceUrl,"check evidence",c.status!=="passed",!isGit)}});
 const limitations=list(input.limitations??[],"limitations",false);
 if(checked.some(c=>c.status!=="passed")&&!limitations.length)fail("State limitations for incomplete or skipped checks");
 const appUrl=link(input.appUrl,"actual app or Canary",true,!isGit),nativeGuide="/field-guide/index.html?project="+encodeURIComponent(p.id),guideUrl=input.guideUrl===nativeGuide&&p.guide?.environments?.length?nativeGuide:link(input.guideUrl,"Field Guide",true,!isGit),evidenceUrl=link(input.evidenceUrl,"candidate evidence",false,!isGit);
 const artifactIds=boundArtifacts(s,input.artifactIds??[],{projectId:p.id,kind:"pm_showcase",sourceId:i.id+":"+revision});
 if(!evidenceOnly&&!appUrl&&!artifactIds.length)fail("Usable Showcase requires actual app/Canary link or verified private evidence");
 if(!evidenceOnly&&!appUrl&&!artifactIds.some(a=>{const b=s.artifactBindings?.find(x=>x.id===a);return b?.width&&b?.height}))fail("Preview-only Showcase requires verified raster evidence");
 const plan=input.releasePlan===undefined?null:releasePlan(input.releasePlan,p,i,candidate);if(plan&&(evidenceOnly||!isGit||!input.mergeAfterPM))fail("Release plan requires an exact GitHub merge candidate");
 // Unknown targets are never invented. Every new code-bearing review carries the
 // normal-delivery intent; when an established deployable target is known, the
 // exact target/source/rollback plan must be attached before the final PM gate.
 const normalDelivery=!evidenceOnly;
 const knownProduction=(s.pmReviews||[]).some(v=>v.projectId===p.id&&(v.releasePlan?.site||v.releasePlan?.target))||p.guide?.environments?.some(v=>String(v).toLowerCase()==="production")||p.guideLink?.observation?.coverage?.some(v=>String(v.environment).toLowerCase()==="production"&&v.status==="current");
 if(normalDelivery&&isGit&&(!plan||knownProduction&&plan.policy==="source-only-after-pm"))fail("Exact established Production target or verified source-only normal release plan required before PM Testing",409);
 // New selected workers using the typed delivery reports qualify exact approved
 // scope before PM; already-started legacy and evidence-only records retain their
 // original contract. No extra owner decision is introduced.
 let guideDelivery=null,deliveryPractice=null;
 if(isGit&&!evidenceOnly){
  guideDelivery=requireCandidateGuide(s,p,i,candidate,plan?.candidateTree,guideUrl,now);
  if(guideDelivery?.coverage?.mode==="source_only"&&plan?.policy!=="source-only-after-pm")fail("Source-only Guide proof cannot replace the live candidate environment",409);
  deliveryPractice=requirePractice(s,p,i,candidate,plan?.candidateTree);
  if((guideDelivery||deliveryPractice||p.worker?.deliveryPolicyVersion===1)&&checked.some(c=>c.required&&c.status!=="passed"))fail("Required exact candidate qualification remains incomplete",409);
 }
 const deliveryEvidence=guideDelivery||deliveryPractice?{...guideDelivery?{guide:guideDelivery}:{},...deliveryPractice?{practice:deliveryPractice}:{}}:null;
 const deliveryEvidenceText=deliveryEvidence?JSON.stringify(deliveryEvidence,null,deliveryPractice?.execution?0:2):null;
 const budget=evidenceBudget(deliveryEvidenceText?encoded(deliveryEvidenceText):0,artifactBytes(s,artifactIds));
 const manifest=evidenceOnly?evidenceManifest(p,i,i.external,revision,artifactIds,s,evidenceUrl):null;
 const summary=ownerSummary(input.ownerSummary,{revision,candidate});
 const r={id,projectId:p.id,issueId:i.id,revision,candidate,...guideDelivery?{guideDelivery}:{},...deliveryPractice?{deliveryPractice}:{},evidenceBudget:budget,...summary?{ownerSummary:summary}:{},...evidenceOnly?{candidateType:"evidence_only",evidenceManifest:manifest}:{},kind:"pm_testing",status:"pending",title:text(input.title,"Showcase title",160,true),description:text(input.description,"Showcase overview",3000),changes:list(input.changes,"changes"),whatToTest:list(input.whatToTest,"what to test"),checks:checked,limitations,appUrl,guideUrl,evidenceUrl,artifactIds,source:{provider,repositoryId:p.identity.externalId,externalId:i.external.externalId,issueNumber:i.external.number??null,issueUrl:i.external.url??"",prUrl:i.external.prUrl??"",checksUrl:i.external.checksUrl??"",target:structuredClone(i.target)},mergeAfterPM:input.mergeAfterPM,normalDelivery,...plan?{releasePlan:plan}:{},...batchIssues?{batchIssues}:{},previousId:previous?.id??null,createdAt:now,reporterId:reporter?.id??null,reporterLabel:reporter?.label??"Owner-attested"};
 // The exact typed evidence is retained once; bulk file bytes live in verified
 // existing attachment chunks. Keep room for the decision's immutable context.
 const decisionHeadroom=8192+recordBytes({ownerSummary:r.ownerSummary,releasePlan:r.releasePlan});
 if(recordBytes(r)+decisionHeadroom>PM_ROW_LIMIT)fail("PM structured record exceeds safe row headroom; use verified sealed files for additional evidence",409);
 s.pmReviews??=[];if(s.pmReviews.some(x=>x.id===id))fail("Duplicate PM revision",409);
 s.pmReviews.push(r);i.pmRequired=true;i.pm={id,revision,candidate,status:r.status,prUrl:r.source.prUrl,latestGrade:previous?.decision?.grade??i.pm?.latestGrade??""};i.updatedAt=now;
 return result(p,r,"PM Testing Showcase ready for exact owner decision");
}
// A decision is bound to the selected approved root, exact provider revision and
// retained worker checkpoint. The reporter cannot attest an owner's response.
export function questionScopeCurrent(s,p,r){
 if(!r?.scope)return true; // Historical/general questions remain readable.
 const b=r.scope,i=s.issues?.find(x=>x.id===b.issueId&&x.projectId===p.id),w=p.worker;
 return !!i&&i.status==="open"&&!i.retirement&&!p.shelfRequested&&p.status!=="shelved"&&p.queueControl?.activeIssueId===i.id&&sameTarget(p,i)&&equal(i.approval?.target,i.target)&&i.draftRevision===b.draftRevision&&i.approval?.draftRevision===b.draftRevision&&(!b.approvedAt||i.approval.approvedAt===b.approvedAt)&&(!b.target||equal(b.target,i.target))&&(!b.prUrl||i.external?.prUrl===b.prUrl)&&i.external?.externalId===b.externalId&&(i.external?.prHead??null)===b.candidate&&equal(p.queueControl?.activeBatch?.issueIds??[i.id],b.batchIssueIds)&&w?.taskId===i.id&&w.runId===b.runId&&w.generation===b.generation&&w.checkpoint?.id===b.checkpointId&&["paused","hold_ready","resume_requested"].includes(w.phase);
}
export function reconcileQuestions(s,p,now){
 for(const r of s.questions||[])if(r.projectId===p?.id&&r.status==="pending"&&r.scope&&!questionScopeCurrent(s,p,r)){
  r.status="obsolete";r.resolution={reason:"Selected issue, source or retained checkpoint changed",createdAt:now,authority:"verified-scope-reconciliation"};
 }
}
function question(s,p,input,now,reporter){
 keys(input,["projectId","id","title","prompt","responseType","options","scope"]);
 let scope;
 if(input.scope!==undefined){
  const b=input.scope;keys(b,["issueId","draftRevision","externalId","candidate","batchIssueIds","runId","generation","checkpointId","reason"]);
  scope={...structuredClone(b),reason:text(b.reason,"decision reason",300,true)};
  if(!questionScopeCurrent(s,p,{scope})||reporter&&p.worker.reporterId!==reporter.id)fail("Question requires exact current owner-input checkpoint and selected issue",409);
  if((s.questions||[]).some(q=>q.status==="pending"&&q.projectId===p.id&&q.scope&&q.scope.issueId===scope.issueId&&q.scope.runId===scope.runId&&q.scope.generation===scope.generation&&q.scope.checkpointId===scope.checkpointId))fail("Current checkpoint already has a pending decision",409);
  const exact=s.issues.find(i=>i.id===scope.issueId&&i.projectId===p.id);scope={...scope,target:structuredClone(exact.target),approvedAt:exact.approval.approvedAt,issueUrl:exact.external.url??null,prUrl:exact.external.prUrl??null,checksUrl:exact.external.checksUrl??null};
 }else if(reporter&&p.worker?.taskId===p.queueControl?.activeIssueId&&p.worker?.phase==="paused")fail("Owner-input hold requires exact selected issue, candidate and checkpoint",409);
 const id="question:"+key(input.id,"question ID"),responseType=input.responseType;
 if(!["choice","text"].includes(responseType))fail("Explicit response type required");
 let options=input.options??[];if(!Array.isArray(options)||options.length>8||responseType==="choice"&&options.length<2||responseType==="text"&&options.length)fail("Invalid question options");
 options=options.map(o=>{keys(o,["id","label","description"]);return {id:key(o.id,"option ID"),label:text(o.label,"option label",160,true),description:text(o.description,"option description",1500)}});
 if(new Set(options.map(x=>x.id)).size!==options.length)fail("Duplicate response option");
 s.questions??=[];if(s.questions.some(x=>x.id===id))fail("Question already exists",409);
 const r={id,projectId:p.id,kind:"question",status:"pending",title:text(input.title,"question title",160,true),prompt:text(input.prompt,"requested response",6000,true),responseType,options,...scope?{scope}:{},createdAt:now,reporterId:reporter?.id??null,reporterLabel:reporter?.label??"Owner"};
 s.questions.push(r);return result(p,r,"Response requested (not an approval)");
}
export function structuredAction(s,type,x,now){
 if(type==="question.create"){const p=project(s,x);return question(s,p,x,now,null)}
 if(type==="question.respond"){
  keys(x,["projectId","id","optionId","response","channel","sourceId"]);const p=project(s,x),r=(s.questions||[]).find(q=>q.id===x.id&&q.projectId===p.id);
  if(!r||r.status!=="pending"||!questionScopeCurrent(s,p,r))fail("Question unavailable, stale or already answered",409);
  const choice=text(x.optionId,"choice",160),response=text(x.response,"response",4000,r.responseType==="text");
  if(r.responseType==="choice"&&!r.options.some(o=>o.id===choice)||r.responseType==="text"&&choice)fail("Choose the requested response type");
  const channel=x.channel??"workbench";if(!["workbench","chat","voice"].includes(channel)||channel!=="workbench"&&!x.sourceId)fail("Authenticated owner response requires exact channel reference");
  const sourceId=x.sourceId===undefined?null:key(x.sourceId,"owner response source");if(sourceId&&(s.questions||[]).some(q=>q.response?.sourceId===sourceId))fail("Owner response source already recorded",409);
  r.status="answered";r.response={optionId:choice,text:response,createdAt:now,authority:"authenticated-instance-owner",channel,sourceId};return result(p,r,"Response recorded; no approval or execution authority");
 }
 const p=project(s,x),i=issue(s,p,x.issueId);
 if(type==="pm.publish")return showcase(s,p,i,x,now,null);
 keys(x,["projectId","issueId","id","revision","candidate","outcome","grade","notes","artifactIds","promotionRestricted"]);
 const r=current(s,p,i,findPM(s,x.id));if(r.status!=="pending"||x.revision!==r.revision||x.candidate!==r.candidate)fail("Exact pending PM candidate required",409);
 if(!["approved","changes_requested"].includes(x.outcome))fail("Explicit approve or request changes required");
 const g=grade(x.grade),notes=text(x.notes,"feedback notes",4000),artifactIds=boundArtifacts(s,x.artifactIds??[],{projectId:p.id,kind:"pm_feedback",sourceId:i.id+":"+r.revision});
 if(x.outcome==="changes_requested"&&!notes&&!artifactIds.length)fail("Provide actionable feedback or an attachment");
 if(x.promotionRestricted!==undefined&&typeof x.promotionRestricted!=="boolean"||x.promotionRestricted===true&&(x.outcome!=="approved"||evidenceType(r)||!r.releasePlan||r.releasePlan.policy==="source-only-after-pm"||!notes))fail("An exceptional owner promotion restriction requires explicit approval and reason");
 const productionAuthorized=x.outcome==="approved"&&!evidenceType(r)&&!!(r.releasePlan?.site||r.releasePlan?.target)&&x.promotionRestricted!==true;
 if(r.evidenceBudget){const b=r.evidenceBudget;r.evidenceBudget=evidenceBudget(b.qualificationBytes,b.showcaseBytes,artifactBytes(s,artifactIds));}
 r.status=x.outcome;r.decision={outcome:x.outcome,grade:g,notes,artifactIds,candidate:r.candidate,revision:r.revision,createdAt:now,authority:"authenticated-instance-owner",...r.ownerSummary?{ownerSummary:structuredClone(r.ownerSummary)}:{},mergeAuthorized:x.outcome==="approved"&&r.mergeAfterPM,...evidenceType(r)?{closureAuthorized:x.outcome==="approved"&&r.checks.every(c=>!c.required||c.status==="passed")}:{},...r.releasePlan&&x.outcome==="approved"?{releasePlan:structuredClone(r.releasePlan)}:{},productionAuthorized,...r.normalDelivery?{normalDeliveryAuthorized:x.outcome==="approved"&&x.promotionRestricted!==true,promotionRestricted:x.promotionRestricted===true}:{}};if(recordBytes(r)>PM_ROW_LIMIT)fail("PM decision exceeds safe record size; use a sealed feedback attachment",409);i.pm.status=r.status;i.pm.latestGrade=g;i.updatedAt=now;
 return result(p,r,r.status==="approved"?"Exact PM Testing approval recorded; normal delivery follows":"Changes requested on same issue; fresh PM revision required");
}
export function structuredReport(s,x,grant,now,options={}){
 fresh(x.observedAt,now);const p=project(s,x);
 if(!grant.projects.includes(p.id)||!grant.types.includes(x.type))fail("Report outside scope",403);
 const {type,reportId,observedAt,...input}=x;
 if(type==="question.request"){
  if(input.op==="obsolete"){
   keys(input,["projectId","id","op","candidate","checkpointId","condition","evidenceUrl"]);
   const r=(s.questions||[]).find(q=>q.id===input.id&&q.projectId===p.id);
   if(!r||r.status!=="pending"||r.reporterId!==grant.id||!r.scope||!questionScopeCurrent(s,p,r)||input.candidate!==r.scope.candidate||input.checkpointId!==r.scope.checkpointId||p.worker.phase!=="hold_ready"||p.worker.hold?.readyEvidenceUrl!==input.evidenceUrl)fail("Obsolete question requires exact verified satisfied hold condition",409);
   r.status="obsolete";r.resolution={reason:text(input.condition,"satisfied condition",300,true),evidenceUrl:link(input.evidenceUrl,"condition evidence"),createdAt:now,authority:"scoped-reporter-observation"};
   return {event:result(p,r,"Question no longer required; actual condition satisfied without owner response"),receipt:{questionId:r.id,status:r.status,approval:false,executionPermit:false}};
  }
  const a=question(s,p,input,now,grant);return {event:a,receipt:{questionId:a.context.entityId,approval:false}}
 }
 if(type==="question.observe"){keys(input,["projectId","id"]);const q=(s.questions||[]).find(x=>x.id===input.id&&x.projectId===p.id&&x.reporterId===grant.id);if(!q)fail("Question outside reporter scope",403);return {readOnly:true,receipt:{questionId:q.id,status:q.status,current:questionScopeCurrent(s,p,q),scope:q.scope??null,response:q.response??null,resolution:q.resolution??null,approval:false,executionPermit:false}}}
 const i=issue(s,p,input.issueId);
 if(type==="delivery.guide"||type==="delivery.practice"){active(p,i);return type==="delivery.guide"?guideDeliveryReport(s,p,i,{...input,type,reportId,observedAt},now,grant):practiceReport(s,p,i,{...input,type,reportId,observedAt},now,grant,options);}
 if(type==="release.record"){const r=current(s,p,i,findPM(s,input.id));if(r.revision!==input.revision||r.candidate!==input.candidate||(r.reporterId!==grant.id&&!(r.reporterId===null&&p.worker?.taskId===i.id&&p.worker.reporterId===grant.id)))fail("Exact scoped release review required",403);if(["qualified","publishing","verified"].includes(input.phase)&&ciSelected(p,i.id).some(o=>o.providerRequired||o.status==="failed"||o.priorFailure))fail("Current required CI remediation remains unresolved",409);return input.phase==='defer_premerge'?applyPremergeDeferral(s,p,i,r,{...input,observedAt},now,{premergeArchive:options.premergeArchive,coordination:options.coordination,reporterId:grant.id}):applyReleaseObservation(s,p,i,r,{...input,observedAt},now)}
 if(type==="pm.showcase"){const a=showcase(s,p,i,input,now,grant);return {event:a,receipt:{reviewId:a.context.entityId,approval:false}}}
 if(type==="pm.observe"){keys(input,["projectId","issueId","id","revision","candidate"]);const r=findPM(s,input.id);if(r.projectId!==p.id||r.issueId!==i.id||r.reporterId!==grant.id||input.revision!==r.revision||input.candidate!==r.candidate)fail("Review outside reporter scope",403);return {readOnly:true,receipt:{reviewId:r.id,revision:r.revision,candidate:r.candidate,status:r.status,current:i.pm?.id===r.id&&i.pm.status===r.status&&r.status!=="superseded"&&sameTarget(p,i)&&sourceMatches(s,p,i,r),normalDeliveryAuthorized:r.decision?.normalDeliveryAuthorized===true,feedback:r.decision?{outcome:r.decision.outcome,grade:r.decision.grade,notes:r.decision.notes,attachmentCount:r.decision.artifactIds.length,...evidenceType(r)?{closureAuthorized:r.decision.closureAuthorized===true}:{}}:null,executionPermit:false,productionAuthorized:r.decision?.productionAuthorized===true}}}
 if(type==="pm.evidence_scope"){
  keys(input,["projectId","issueId","id","revision","candidate"]);
  const r=current(s,p,i,findPM(s,input.id));
  if(!evidenceType(r)||r.status!=="approved"||r.decision?.closureAuthorized!==true||r.revision!==input.revision||r.candidate!==input.candidate)fail("No exact evidence-only PM closure scope",403);
  fresh(i.external.receipt.observedAt,now);
  if(r.checks.some(c=>c.required&&c.status!=="passed"))fail("Required evidence check not passed",409);
  return {readOnly:true,receipt:{closureScope:{projectId:p.id,issueId:i.id,reviewId:r.id,reviewRevision:r.revision,candidate:r.candidate,repositoryId:r.source.repositoryId,externalId:r.source.externalId,issueUrl:r.source.issueUrl,sourceRevision:r.evidenceManifest.source.sourceRevision,approvedAt:r.decision.createdAt,requiresIndependentProviderChecks:true,mergeAuthorized:false,productionAuthorized:false},executionPermit:false}};
 }
 keys(input,["projectId","issueId","id","revision","candidate","prUrl"]);
 const r=current(s,p,i,findPM(s,input.id));
 if(evidenceType(r)||r.status!=="approved"||!r.decision?.mergeAuthorized||r.revision!==input.revision||r.candidate!==input.candidate||r.source.prUrl!==input.prUrl||r.source.provider!=="github")fail("No exact explicit PM merge scope",403);
 fresh(i.external.receipt.observedAt,now);
 if(r.checks.some(c=>c.required&&c.status!=="passed"))fail("Required check not passed; independent verification required",409);
 return {readOnly:true,receipt:{mergeScope:{projectId:p.id,issueId:i.id,reviewId:r.id,repositoryId:r.source.repositoryId,prUrl:r.source.prUrl,expectedHead:r.candidate,reviewRevision:r.revision,approvedAt:r.decision.createdAt,requiresIndependentProviderChecks:true,productionAuthorized:r.decision.productionAuthorized===true,normalDeliveryAuthorized:r.decision.normalDeliveryAuthorized===true,...r.releasePlan?{releasePlan:structuredClone(r.decision.releasePlan),releaseIntentOnly:true}:{},...r.batchIssues?{batchIssues:r.batchIssues}:{}},executionPermit:false}};
}
export function invalidatePMForSource(s,i,external){
 if(!i.pm)return;
 const r=(s.pmReviews||[]).find(r=>r.id===i.pm.id);if(!r)fail("PM lineage unavailable",409);
 if(evidenceType(r)){
  if(!external.noCode||external.prUrl||!equal(r.evidenceManifest.source,external.noCode)){
   if(r.status!=="superseded"){r.priorStatus=r.status;r.status="superseded";i.pm.status="superseded";}
  }
  return;
 }
 if(r.source.provider==="github"&&external.prUrl!==r.source.prUrl)fail("Retain designated PR continuity",409);
 if(r.source.provider==="github"){
  // Every member independently observes the same designated PR. Do not
  // overwrite the first exact supersession or its historic owner decision.
  if(external.prHead!==r.candidate&&r.status!=="superseded"){r.priorStatus=r.status;r.status="superseded";r.supersededByHead=external.prHead;i.pm.status="superseded"}
 }
}
export function requirePMClosure(s,p,i,external=i.external){
 if(!i.pmRequired)return;
 if(ciSelected(p,p.queueControl?.activeIssueId).some(o=>o.providerRequired||o.status==="failed"||o.priorFailure))fail("Current exact CI remediation or required qualification remains pending",409);
 const b=p.queueControl?.activeBatch;if(b?.issueIds.includes(i.id)){const root=s.issues.find(v=>v.id===b.rootIssueId),r=s.pmReviews?.find(v=>v.id===root?.pm?.id),member=r?.batchIssues?.find(v=>v.issueId===i.id);if(!r||root.pm.status!=="approved"||r.status!=="approved"||!r.decision?.mergeAuthorized||!member||member.externalId!==external?.externalId||r.source.prUrl!==external.prUrl||r.candidate!==external.prHead||!batchCurrent(s,p,r,true)||r.checks.some(c=>c.required&&c.status!=="passed"))fail("Exact combined PM approval and source closure required",409);if(r.normalDelivery&&r.source.provider==="github"&&!r.releasePlan)fail("Normal delivery policy and exact target/source-only qualification required before batch closure",409);if(r.releasePlan&&(root.release?.reviewId!==r.id||root.release.candidate!==r.candidate||root.release.phase!=="verified"||!equal(root.release.plan,r.decision.releasePlan)))fail("Exact reviewed release requires verified live delivery before batch closure",409);requireReleaseGuide(s,p,root,r,external?.receipt?.observedAt);return;}
 const r=(s.pmReviews||[]).find(r=>r.id===i.pm?.id);
 if(evidenceType(r)){
  if(i.pm.status!=="approved"||r.status!=="approved"||r.decision?.outcome!=="approved"||r.decision.closureAuthorized!==true||r.decision.mergeAuthorized||r.decision.productionAuthorized||!sameTarget(p,i)||!sourceMatches(s,p,i,r,external)||r.checks.some(c=>c.required&&c.status!=="passed"))fail("Exact approved current evidence-only PM and provider closure required",409);
  return;
 }
 if(!r||i.pm.status!=="approved"||r.status!=="approved"||r.decision?.outcome!=="approved"||r.source.externalId!==external?.externalId||r.source.provider!==external?.provider||!sameTarget(p,i)||r.source.provider==="github"&&(r.source.prUrl!==external.prUrl||r.candidate!==external.prHead||!r.decision.mergeAuthorized))fail("Exact PM Testing approval required before selected closure",409);
 if(r.source.provider==="github"&&r.checks.some(c=>c.required&&c.status!=="passed"))fail("Required PM checks not passed",409);
 if(r.normalDelivery&&r.source.provider==="github"&&!r.releasePlan)fail("Normal delivery policy and exact target/source-only qualification required before closure",409);if(r.releasePlan&&(i.release?.reviewId!==r.id||i.release.candidate!==r.candidate||i.release.phase!=="verified"||!equal(i.release.plan,r.decision.releasePlan)))fail("Exact reviewed release requires verified live delivery before closure",409);
 requireReleaseGuide(s,p,i,r,external?.receipt?.observedAt);
 if(r.source.provider!=="github"&&p.worker?.terminal?.evidenceUrl!==r.evidenceUrl)fail("Terminal candidate evidence changed after PM approval",409);
}
