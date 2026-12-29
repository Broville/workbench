import {APIError} from "./state.mjs";
import {boundArtifacts} from "./workshop.mjs";
const fail=(m,s=400)=>{throw new APIError(m,s)};
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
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
const active=(p,i)=>{if(!sameTarget(p,i)||p.queueControl?.activeIssueId!==i.id||i.status!=="open"||!i.approval||!i.external||p.shelfRequested||p.status==="shelved")fail("Review requires exact approved selected open root",409)};
const pmId=(i,rev)=>"pm:"+i.id+":"+rev;
const batchCurrent=(s,p,r,closure=false)=>{
 const b=p.queueControl?.activeBatch;if(!b)return !r.batchIssues?.length;
 if(!r.batchIssues||!equal(b.issueIds,r.batchIssues.map(x=>x.issueId)))return false;
 return r.batchIssues.every(x=>{const v=s.issues.find(i=>i.id===x.issueId&&i.projectId===p.id);return v&&sameTarget(p,v)&&v.approval?.draftRevision===x.draftRevision&&v.external?.externalId===x.externalId&&v.external?.prUrl===r.source.prUrl&&v.external?.prHead===r.candidate&&(v.status==="open"||closure&&v.status==="closed")});
};
const current=(s,p,i,r)=>{active(p,i);if(!r||i.pm?.id!==r.id||i.pm?.revision!==r.revision||i.pm?.candidate!==r.candidate||i.pm?.status!==r.status||!sameTarget(p,i)||r.source.externalId!==i.external.externalId||r.source.provider!==i.external.provider||r.source.prUrl!==(i.external.prUrl??"")||(r.source.provider==="github"&&r.candidate!==i.external.prHead)||!batchCurrent(s,p,r))fail("Candidate is stale or superseded",409);return r};
const findPM=(s,id)=>{const r=(s.pmReviews||[]).find(x=>x.id===id);if(!r)fail("PM Testing review not found",404);return r};
const result=(p,r,message)=>({projectId:p.id,summary:message,context:{entityId:r.id,title:r.title,status:r.status}});
export const isStructuredAction=t=>["pm.publish","pm.decide","question.create","question.respond"].includes(t);
export const isStructuredReport=t=>["pm.showcase","question.request","pm.merge_scope","pm.observe","question.observe"].includes(t);
function showcase(s,p,i,input,now,reporter){
 keys(input,["projectId","issueId","revision","candidate","title","description","changes","whatToTest","checks","limitations","appUrl","guideUrl","artifactIds","mergeAfterPM","evidenceUrl","batchIssues"]);
 active(p,i);const previous=i.pm?s.pmReviews?.find(r=>r.id===i.pm.id):null;
 if(i.pm&&!previous)fail("Prior review unavailable",409);
 const revision=input.revision;if(!Number.isSafeInteger(revision)||revision!==(previous?.revision??0)+1)fail("Review revision changed",409);
 if(previous&&!["changes_requested","superseded"].includes(previous.status)){
   if(previous.status==="approved"&&(previous.candidate===input.candidate||i.external.provider==="github"))fail("Prior candidate needs actionable feedback or verified source invalidation",409);
   previous.priorStatus=previous.status;previous.status="superseded";previous.supersededByHead=input.candidate;
 }
 const candidate=key(input.candidate,"exact candidate"),id=pmId(i,revision),provider=i.external.provider,isGit=provider==="github";
 if(!["github","local","site"].includes(provider))fail("No supported exact PM source adapter",409);
 if(isGit){
  if(!/^[a-f0-9]{40}$/.test(candidate)||candidate!==i.external.prHead||!i.external.prUrl||!i.external.checksUrl||!i.external.url)fail("Candidate must match designated verified PR and checks head",409);
  fresh(i.external.receipt.observedAt,now);
  if(previous&&previous.source.prUrl!==i.external.prUrl)fail("Revision must retain designated PR",409);
 }else if(i.external.prUrl||typeof i.external.externalId!=="string")fail("Local/Site source must use its actual identity",409);
 if(typeof input.mergeAfterPM!=="boolean"||!isGit&&input.mergeAfterPM)fail("Only explicit GitHub exact-head merge scope supported");
 let batchIssues;const b=p.queueControl?.activeBatch;
 if(b){if(!Array.isArray(input.batchIssues)||!equal(b.issueIds,input.batchIssues.map(x=>x.issueId)))fail("Exact combined scope must include every selected batch issue in order",409);
  batchIssues=input.batchIssues.map(x=>{keys(x,["issueId","acceptance","evidenceUrl"]);const v=issue(s,p,x.issueId);const prior=b.original.find(a=>a.issueId===v.id);if(v.status!=="open"||!sameTarget(p,v)||v.approval?.draftRevision!==prior?.draftRevision||v.external?.externalId!==prior?.providerIssueId||v.external?.prUrl!==i.external.prUrl||v.external?.prHead!==candidate||!v.external?.checksUrl)fail("Batch members must bind exact approved draft and shared PR checks head",409);fresh(v.external.receipt.observedAt,now);return {issueId:v.id,issueNumber:v.external.number,issueUrl:v.external.url,title:v.title,draftRevision:v.draftRevision,externalId:v.external.externalId,acceptance:text(x.acceptance,"per-issue acceptance",1500,true),evidenceUrl:link(x.evidenceUrl,"per-issue evidence")};});
 }else if(input.batchIssues!==undefined)fail("No selected batch",409);
 const checks=input.checks;if(!Array.isArray(checks)||checks.length<1||checks.length>12)fail("Provide verified checks");
 const checked=checks.map(c=>{keys(c,["label","status","required","evidenceUrl"]);if(!["passed","failed","pending","skipped","not_applicable"].includes(c.status)||typeof c.required!=="boolean")fail("Invalid check status");return {label:text(c.label,"check label",160,true),status:c.status,required:c.required,evidenceUrl:link(c.evidenceUrl,"check evidence",c.status!=="passed",!isGit)}});
 const limitations=list(input.limitations??[],"limitations",false);
 if(checked.some(c=>c.status!=="passed")&&!limitations.length)fail("State limitations for incomplete or skipped checks");
 const appUrl=link(input.appUrl,"actual app or Canary",true,!isGit),guideUrl=link(input.guideUrl,"Field Guide",true,!isGit),evidenceUrl=link(input.evidenceUrl,"candidate evidence",false,!isGit);
 const artifactIds=boundArtifacts(s,input.artifactIds??[],{projectId:p.id,kind:"pm_showcase",sourceId:i.id+":"+revision});
 if(!appUrl&&!artifactIds.length)fail("Usable Showcase requires actual app/Canary link or verified private evidence");
 if(!appUrl&&!artifactIds.some(a=>{const b=s.artifactBindings?.find(x=>x.id===a);return b?.width&&b?.height}))fail("Preview-only Showcase requires verified raster evidence");
 const r={id,projectId:p.id,issueId:i.id,revision,candidate,kind:"pm_testing",status:"pending",title:text(input.title,"Showcase title",160,true),description:text(input.description,"Showcase overview",3000),changes:list(input.changes,"changes"),whatToTest:list(input.whatToTest,"what to test"),checks:checked,limitations,appUrl,guideUrl,evidenceUrl,artifactIds,source:{provider,repositoryId:p.identity.externalId,externalId:i.external.externalId,issueNumber:i.external.number??null,issueUrl:i.external.url??"",prUrl:i.external.prUrl??"",checksUrl:i.external.checksUrl??"",target:structuredClone(i.target)},mergeAfterPM:input.mergeAfterPM,...batchIssues?{batchIssues}:{},previousId:previous?.id??null,createdAt:now,reporterId:reporter?.id??null,reporterLabel:reporter?.label??"Owner-attested"};
 s.pmReviews??=[];if(s.pmReviews.some(x=>x.id===id))fail("Duplicate PM revision",409);
 s.pmReviews.push(r);i.pmRequired=true;i.pm={id,revision,candidate,status:r.status,prUrl:r.source.prUrl,latestGrade:previous?.decision?.grade??i.pm?.latestGrade??""};i.updatedAt=now;
 return result(p,r,"PM Testing Showcase ready for exact owner decision");
}
function question(s,p,input,now,reporter){
 keys(input,["projectId","id","title","prompt","responseType","options"]);
 const id="question:"+key(input.id,"question ID"),responseType=input.responseType;
 if(!["choice","text"].includes(responseType))fail("Explicit response type required");
 let options=input.options??[];if(!Array.isArray(options)||options.length>8||responseType==="choice"&&options.length<2||responseType==="text"&&options.length)fail("Invalid question options");
 options=options.map(o=>{keys(o,["id","label","description"]);return {id:key(o.id,"option ID"),label:text(o.label,"option label",160,true),description:text(o.description,"option description",1500)}});
 if(new Set(options.map(x=>x.id)).size!==options.length)fail("Duplicate response option");
 s.questions??=[];if(s.questions.some(x=>x.id===id))fail("Question already exists",409);
 const r={id,projectId:p.id,kind:"question",status:"pending",title:text(input.title,"question title",160,true),prompt:text(input.prompt,"requested response",6000,true),responseType,options,createdAt:now,reporterId:reporter?.id??null,reporterLabel:reporter?.label??"Owner"};
 s.questions.push(r);return result(p,r,"Response requested (not an approval)");
}
export function structuredAction(s,type,x,now){
 if(type==="question.create"){const p=project(s,x);return question(s,p,x,now,null)}
 if(type==="question.respond"){
  keys(x,["projectId","id","optionId","response"]);const p=project(s,x),r=(s.questions||[]).find(q=>q.id===x.id&&q.projectId===p.id);
  if(!r||r.status!=="pending")fail("Question unavailable or already answered",409);
  const choice=text(x.optionId,"choice",160),response=text(x.response,"response",4000,r.responseType==="text");
  if(r.responseType==="choice"&&!r.options.some(o=>o.id===choice)||r.responseType==="text"&&choice)fail("Choose the requested response type");
  r.status="answered";r.response={optionId:choice,text:response,createdAt:now};return result(p,r,"Response recorded; no approval or execution authority");
 }
 const p=project(s,x),i=issue(s,p,x.issueId);
 if(type==="pm.publish")return showcase(s,p,i,x,now,null);
 keys(x,["projectId","issueId","id","revision","candidate","outcome","grade","notes","artifactIds"]);
 const r=current(s,p,i,findPM(s,x.id));if(r.status!=="pending"||x.revision!==r.revision||x.candidate!==r.candidate)fail("Exact pending PM candidate required",409);
 if(!["approved","changes_requested"].includes(x.outcome))fail("Explicit approve or request changes required");
 const g=grade(x.grade),notes=text(x.notes,"feedback notes",4000),artifactIds=boundArtifacts(s,x.artifactIds??[],{projectId:p.id,kind:"pm_feedback",sourceId:i.id+":"+r.revision});
 if(x.outcome==="changes_requested"&&!notes&&!artifactIds.length)fail("Provide actionable feedback or an attachment");
 r.status=x.outcome;r.decision={outcome:x.outcome,grade:g,notes,artifactIds,candidate:r.candidate,revision:r.revision,createdAt:now,authority:"authenticated-instance-owner",mergeAuthorized:x.outcome==="approved"&&r.mergeAfterPM,productionAuthorized:false};i.pm.status=r.status;i.pm.latestGrade=g;i.updatedAt=now;
 return result(p,r,r.status==="approved"?"Exact PM Testing approval recorded; no production authority":"Changes requested on same issue and PR; fresh PM revision required");
}
export function structuredReport(s,x,grant,now){
 fresh(x.observedAt,now);const p=project(s,x);
 if(!grant.projects.includes(p.id)||!grant.types.includes(x.type))fail("Report outside scope",403);
 const {type,reportId,observedAt,...input}=x;
 if(type==="question.request"){const a=question(s,p,input,now,grant);return {event:a,receipt:{questionId:a.context.entityId,approval:false}}}
 if(type==="question.observe"){keys(input,["projectId","id"]);const q=(s.questions||[]).find(x=>x.id===input.id&&x.projectId===p.id&&x.reporterId===grant.id);if(!q)fail("Question outside reporter scope",403);return {readOnly:true,receipt:{questionId:q.id,status:q.status,response:q.response??null,approval:false}}}
 const i=issue(s,p,input.issueId);
 if(type==="pm.showcase"){const a=showcase(s,p,i,input,now,grant);return {event:a,receipt:{reviewId:a.context.entityId,approval:false}}}
 if(type==="pm.observe"){keys(input,["projectId","issueId","id","revision","candidate"]);const r=findPM(s,input.id);if(r.projectId!==p.id||r.issueId!==i.id||r.reporterId!==grant.id||input.revision!==r.revision||input.candidate!==r.candidate)fail("Review outside reporter scope",403);return {readOnly:true,receipt:{reviewId:r.id,revision:r.revision,candidate:r.candidate,status:r.status,current:i.pm?.id===r.id&&i.pm.status===r.status&&r.status!=="superseded"&&sameTarget(p,i)&&(r.source.provider!=="github"||r.candidate===i.external?.prHead),feedback:r.decision?{outcome:r.decision.outcome,grade:r.decision.grade,notes:r.decision.notes,attachmentCount:r.decision.artifactIds.length}:null,executionPermit:false,productionAuthorized:false}}}
 keys(input,["projectId","issueId","id","revision","candidate","prUrl"]);
 const r=current(s,p,i,findPM(s,input.id));
 if(r.status!=="approved"||!r.decision?.mergeAuthorized||r.revision!==input.revision||r.candidate!==input.candidate||r.source.prUrl!==input.prUrl||r.source.provider!=="github")fail("No exact explicit PM merge scope",403);
 fresh(i.external.receipt.observedAt,now);
 if(r.checks.some(c=>c.required&&c.status!=="passed"))fail("Required check not passed; independent verification required",409);
 return {readOnly:true,receipt:{mergeScope:{projectId:p.id,issueId:i.id,reviewId:r.id,repositoryId:r.source.repositoryId,prUrl:r.source.prUrl,expectedHead:r.candidate,reviewRevision:r.revision,approvedAt:r.decision.createdAt,requiresIndependentProviderChecks:true,productionAuthorized:false,...r.batchIssues?{batchIssues:r.batchIssues}:{}},executionPermit:false}};
}
export function invalidatePMForSource(s,i,external){
 if(!i.pm)return;
 const r=(s.pmReviews||[]).find(r=>r.id===i.pm.id);if(!r)fail("PM lineage unavailable",409);
 if(r.source.provider==="github"&&external.prUrl!==r.source.prUrl)fail("Retain designated PR continuity",409);
 if(r.source.provider==="github"&&external.prHead!==r.candidate){
  if(r.status!=="superseded"){r.priorStatus=r.status;r.status="superseded";r.supersededByHead=external.prHead;i.pm.status="superseded"}
 }
}
export function requirePMClosure(s,p,i,external=i.external){
 if(!i.pmRequired)return;
 const b=p.queueControl?.activeBatch;if(b?.issueIds.includes(i.id)){const root=s.issues.find(v=>v.id===b.rootIssueId),r=s.pmReviews?.find(v=>v.id===root?.pm?.id),member=r?.batchIssues?.find(v=>v.issueId===i.id);if(!r||root.pm.status!=="approved"||r.status!=="approved"||!r.decision?.mergeAuthorized||!member||member.externalId!==external?.externalId||r.source.prUrl!==external.prUrl||r.candidate!==external.prHead||!batchCurrent(s,p,r,true)||r.checks.some(c=>c.required&&c.status!=="passed"))fail("Exact combined PM approval and source closure required",409);return;}
 const r=(s.pmReviews||[]).find(r=>r.id===i.pm?.id);
 if(!r||i.pm.status!=="approved"||r.status!=="approved"||r.decision?.outcome!=="approved"||r.source.externalId!==external?.externalId||r.source.provider!==external?.provider||!sameTarget(p,i)||r.source.provider==="github"&&(r.source.prUrl!==external.prUrl||r.candidate!==external.prHead||!r.decision.mergeAuthorized))fail("Exact PM Testing approval required before selected closure",409);
 if(r.source.provider==="github"&&r.checks.some(c=>c.required&&c.status!=="passed"))fail("Required PM checks not passed",409);
 if(r.source.provider!=="github"&&p.worker?.terminal?.evidenceUrl!==r.evidenceUrl)fail("Terminal candidate evidence changed after PM approval",409);
}
