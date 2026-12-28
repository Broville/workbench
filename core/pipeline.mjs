import {invalidatePMForSource,requirePMClosure} from "./pm-review.mjs";
import {APIError} from "./state.mjs";
import {boundArtifacts} from "./workshop.mjs";
import {ownsRun} from "./lifecycle.mjs";
const fail=(message,status=400)=>{throw new APIError(message,status)};
const need=(v,n,max=2000)=>{if(typeof v!=="string"||!v.trim()||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v)||new TextEncoder().encode(v).length>max)fail("Invalid "+n);return v};
const key=(v,n)=>{v=need(v,n,100);if(!/^[a-z0-9][a-z0-9._:-]{0,99}$/i.test(v))fail("Invalid "+n);return v};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const exact=(v,n)=>{if(!Number.isSafeInteger(v)||v<0)fail("Invalid "+n);return v};
const allowed=(o,keys)=>{if(!o||typeof o!=="object"||Array.isArray(o)||Object.keys(o).some(k=>!keys.includes(k)))fail("Unsupported pipeline field")};
const https=(s,n)=>{s=need(s,n,2048);let u;try{u=new URL(s)}catch{fail("Invalid "+n)}if(u.protocol!=="https:"||u.username||u.password)fail(n+" must use HTTPS");return u.href};
const target=p=>({identity:structuredClone(p.identity),sourceUrl:p.sourceUrl});
const scopeCurrent=(p,i)=>same(target(p),i.target);
const root=(s,p)=>{let x=s.projects.find(x=>x.id===p.projectId);if(!x)fail("Project not found",404);return x};
const issue=(s,p)=>{let x=(s.issues||[]).find(x=>x.id===p.issueId&&x.projectId===p.projectId);if(!x)fail("Issue not found",404);return x};
const draftExact=(i,p)=>{if(i.draftRevision!==p.draftRevision)fail("Draft revision changed",409)};
const queue=p=>p.queueControl??=( {revision:0,autoImplementation:false,autoOrder:false,activeIssueId:null} );
const bump=p=>{queue(p).revision++;delete queue(p).recommendation};
export const ordered=(s,p)=>(s.issues||[]).filter(i=>i.projectId===p.id&&i.status==="open"&&i.queued).sort((a,b)=>a.position-b.position||a.id.localeCompare(b.id));
const exactQueue=(p,v)=>{if(queue(p).revision!==v)fail("Queue revision changed",409)};
const compatible=(p,i)=>i.status==="open"&&i.queued&&scopeCurrent(p,i);
function fillPending(s,p){for(const i of (s.issues||[]).filter(i=>i.projectId===p.id&&i.queuePending&&scopeCurrent(p,i)&&i.status==="open").sort((a,b)=>a.createdAt.localeCompare(b.createdAt)||a.id.localeCompare(b.id))){if(!enqueue(s,p,i))break}}
function select(s,p,i,now,reason){
 if(p.status==="shelved"||p.shelfRequested||queue(p).activeIssueId||ownsRun(p.worker))fail("Project cannot select another root",409);
 if(!compatible(p,i))fail("Issue not eligible for selection",409);
 i.queued=false;i.selectedAt=now;const workstreamId="issue:"+i.id;i.selection={reason,observedAt:now,taskId:i.id,workstreamId};
 s.workstreams??=[];s.workstreams.push({id:workstreamId,projectId:p.id,title:i.title,status:"queued",nextStep:"Selected issue; awaiting actual worker start",updatedAt:now,evidenceUrl:i.external?.url??""});
 queue(p).activeIssueId=i.id;queue(p).activeWorkstreamId=workstreamId;bump(p);fillPending(s,p);
}
export function autoSelect(s,p,now){
 const q=queue(p);
 if(!q.autoImplementation||q.activeIssueId||p.status==="shelved"||p.shelfRequested||ownsRun(p.worker))return;
 const eligible=ordered(s,p).find(i=>compatible(p,i));if(eligible)select(s,p,eligible,now,"automatic");
}
function enqueue(s,p,i){
 if(i.status!=="open"||!scopeCurrent(p,i)||queue(p).activeIssueId===i.id)fail("Only an eligible open issue can enter queue",409);
 if(i.queued)return false;
 const rows=ordered(s,p);if(rows.length>=40){i.queuePending=true;return false;}
 delete i.queuePending;i.queued=true;i.position=(rows.at(-1)?.position??0)+1;bump(p);return true;
}
function reorder(s,p,ids){
 const rows=ordered(s,p),existing=rows.map(i=>i.id);
 if(!Array.isArray(ids)||ids.length!==existing.length||new Set(ids).size!==ids.length||ids.some(id=>!existing.includes(id)))fail("Order must contain every current queued issue exactly once",409);
 if(same(ids,existing))return false;
 ids.forEach((id,n)=>{rows.find(i=>i.id===id).position=n+1});bump(p);return true;
}
function draft(title,body){if(/<!--\s*workbench-request:/i.test(String(title)+String(body)))fail("Draft must not contain provider receipt markers");return {title:need(title,"draft title",160),body:need(body,"draft body",12000)}}
function initialDraft(raw){return draft(raw.trim().split(/\r?\n/)[0].replace(/^[-#*\s]+/,"").slice(0,160)||"New issue","## Requested Scope\n"+raw+"\n\n## Acceptance\n- Verify the requested behavior and preserve existing unrelated behavior.\n- Provide evidence before PM Testing.")}
function proposalList(raw,scopes){
 if(scopes!==undefined){if(!Array.isArray(scopes)||scopes.length<1||scopes.length>8)fail("Provide 1–8 distinct draft scopes");return scopes.map(x=>{allowed(x,["title","body"]);return draft(x.title,x.body)})}
 const lines=raw.trim().split(/\r?\n/).filter(x=>x.trim());
 if(lines.length>=2&&lines.length<=8&&lines.every(x=>/^\s*[-*]\s+/.test(x)))return lines.map(x=>initialDraft(x.replace(/^\s*[-*]\s+/,"")));
 return [initialDraft(raw)];
}
function makeIssue(s,p,request,d,now,uuid){
 const i={id:uuid(),projectId:p.id,requestId:request.id,target:target(p),draftRevision:1,title:d.title,body:d.body,status:"draft",queued:false,pmRequired:true,createdAt:now,updatedAt:now};s.issues.push(i);return i;
}
const record=(p,i,summary,extra={})=>({projectId:p.id,summary,context:{entityId:i?.id??p.id,title:i?.title??p.name,status:i?.status??"reported",...extra}});
function requireIdentity(p){if(!p.identity)fail("Register a stable provider identity first",409)}
export function isPipelineAction(type){return typeof type==="string"&&["intake.request","intake.split","issue.revise","issue.feedback","issue.approve","queue.settings","queue.add","queue.remove","queue.order","queue.start","queue.auto","issue.local_close"].includes(type)}
export function pipelineAction(s,type,payload,now,uuid){
 const p=root(s,payload);requireIdentity(p);s.intakes??=[];s.issues??=[];
 const x=payload;
 if(type==="intake.request"){
  allowed(x,["projectId","channel","sourceId","text","artifactIds","scopes","legacyMarker"]);
  const channel=x.channel;if(!["chat","voice","workbench","capture"].includes(channel))fail("Invalid owner source channel");
  const id=channel+":"+key(x.sourceId,"source receipt ID"),raw=need(x.text,"request text",11000);
  if(channel==="capture"){const c=s.captures.find(c=>c.id===x.sourceId);if(!c||c.text!==raw||(c.projectId&&c.projectId!==p.id))fail("Capture source receipt does not match retained note",409)}
  const refs=boundArtifacts(s,x.artifactIds??[],{projectId:p.id,kind:"request",sourceId:id},{legacy:true});
  const proposals=proposalList(raw,x.scopes);if(new TextEncoder().encode(JSON.stringify(proposals)).length>16000)fail("Draft scope set too large");
  const legacyMarker=x.legacyMarker??null;
  if(legacyMarker!==null&&(typeof legacyMarker!=="string"||!/^<!-- workbench-request:[a-zA-Z0-9][a-zA-Z0-9._:-]{0,99} -->$/.test(legacyMarker)||proposals.length!==1||["local","site"].includes(p.identity.provider)))fail("Legacy reconciliation requires one exact provider marker and scope");
  const input={projectId:p.id,channel,sourceId:x.sourceId,text:raw,artifactIds:refs,proposals,...legacyMarker?{legacyMarker}:{}};
  const previous=s.intakes.find(r=>r.id===id);
  if(previous){if(!same(previous.input,input))fail("Source receipt reused with changed scope or content",409);return {duplicate:true}}
  const r={id,projectId:p.id,source:{channel,sourceId:x.sourceId,authority:"authenticated-instance-owner",receivedAt:now},input,createdAt:now};
  if(legacyMarker&&s.issues.some(i=>i.projectId===p.id&&marker(i)===legacyMarker))fail("Legacy issue marker already bound",409);
  s.intakes.push(r);for(const d of proposals){const i=makeIssue(s,p,r,d,now,uuid);if(legacyMarker){i.legacyMarker=legacyMarker;i.legacyReconcileOnly=true;}}
  queue(p);return record(p,null,"Owner request captured; "+proposals.length+" draft(s) awaiting Issue Draft Approval",{entityId:r.id,status:"pending"});
 }
 if(type==="queue.settings"){
  allowed(x,["projectId","queueRevision","autoImplementation","autoOrder"]);exactQueue(p,x.queueRevision);
  if(typeof x.autoImplementation!=="boolean"||typeof x.autoOrder!=="boolean")fail("Both independent automation flags required");
  let q=queue(p);if(q.autoImplementation===x.autoImplementation&&q.autoOrder===x.autoOrder)return {duplicate:true};
  q.autoImplementation=x.autoImplementation;q.autoOrder=x.autoOrder;bump(p);autoSelect(s,p,now);return record(p,null,"Queue automation settings updated");
 }
 if(type==="queue.order"){
  allowed(x,["projectId","queueRevision","issueIds"]);exactQueue(p,x.queueRevision);if(!reorder(s,p,x.issueIds))return {duplicate:true};return record(p,null,"Owner changed queue order");
 }
 if(type==="queue.auto"){
  allowed(x,["projectId","queueRevision"]);exactQueue(p,x.queueRevision);const before=queue(p).revision;autoSelect(s,p,now);return before===queue(p).revision?{duplicate:true}:record(p,null,"Eligible queue root automatically selected");
 }
 const i=issue(s,x);
 if(type==="issue.local_close"){
  allowed(x,["projectId","issueId","queueRevision"]);exactQueue(p,x.queueRevision);
  if(!["local","site"].includes(p.identity.provider)||i.status!=="open"||!scopeCurrent(p,i)||queue(p).activeIssueId!==i.id||ownsRun(p.worker)||p.worker?.taskId!==i.id||p.worker?.phase!=="succeeded")fail("Local closure requires exact selected root and terminal success receipt",409);
  requirePMClosure(s,p,i);i.status="closed";i.closedAt=now;i.external.state="closed";i.external.receipt={observedAt:now,source:"local-terminal-receipt",marker:i.id,evidenceUrl:p.worker.terminal.evidenceUrl};i.updatedAt=now;
  queue(p).activeIssueId=null;delete queue(p).activeWorkstreamId;bump(p);autoSelect(s,p,now);return record(p,i,"Verified local root closed");
 }
 if(type==="intake.split"){
  allowed(x,["projectId","issueId","draftRevision","scopes"]);draftExact(i,x);
  if(!["draft","changes_requested"].includes(i.status)||!scopeCurrent(p,i)||i.legacyReconcileOnly)fail("Only an unapproved non-legacy current draft can split",409);
  const r=s.intakes.find(a=>a.id===i.requestId);if(!r)fail("Source receipt missing",409);
  const proposals=proposalList(r.input.text,x.scopes);if(proposals.length<2)fail("Split needs at least two scopes");
  i.status="superseded";i.updatedAt=now;for(const d of proposals)makeIssue(s,p,r,d,now,uuid);
  return record(p,i,"Draft split into "+proposals.length+" separately reviewable scopes");
 }
 if(type==="issue.revise"||type==="issue.feedback"||type==="issue.approve"){
  allowed(x,type==="issue.feedback"?["projectId","issueId","draftRevision","feedback","artifactIds"]:type==="issue.revise"?["projectId","issueId","draftRevision","title","body","artifactIds"]:["projectId","issueId","draftRevision","title","body"]);
  draftExact(i,x);if(!scopeCurrent(p,i))fail("Project source changed; new request required",409);
  if(!["draft","changes_requested"].includes(i.status))fail("Draft already decided or superseded",409);
  if(type==="issue.feedback"){const prior={feedback:i.feedback??null,artifactIds:i.feedbackArtifacts??[]};i.feedback=need(x.feedback,"actionable feedback",4000);i.feedbackArtifacts=boundArtifacts(s,x.artifactIds??[],{projectId:p.id,kind:"issue_feedback",sourceId:i.id+":"+i.draftRevision});i.status="changes_requested";i.updatedAt=now;return record(p,i,"Draft changes requested",{nextStep:i.feedback,prior,artifactIds:i.feedbackArtifacts})}
  const d=draft(x.title,x.body);
  if(type==="issue.revise"){const prior={title:i.title,body:i.body,draftRevision:i.draftRevision,feedback:i.feedback??null,feedbackArtifacts:i.feedbackArtifacts??[],draftArtifacts:i.draftArtifacts??[]};i.draftArtifacts=boundArtifacts(s,x.artifactIds??[],{projectId:p.id,kind:"issue_draft",sourceId:i.id+":"+i.draftRevision});i.title=d.title;i.body=d.body;i.status="draft";i.draftRevision++;i.updatedAt=now;delete i.feedback;delete i.feedbackArtifacts;return record(p,i,"Draft revised; fresh approval required",{prior})}
  if(i.status!=="draft"||i.title!==d.title||i.body!==d.body)fail("Approval must match exact presented draft",409);
  i.approval={draftRevision:i.draftRevision,approvedAt:now,authority:"authenticated-instance-owner",title:i.title,body:i.body,target:i.target};
  i.updatedAt=now;
  if(p.identity.provider==="local"||p.identity.provider==="site"){
   i.external={provider:p.identity.provider,externalId:i.id,state:"open",receipt:{observedAt:now,source:"local-materialization",marker:i.id}};
   i.status="open";enqueue(s,p,i);autoSelect(s,p,now);
  }else{i.status="approved";queue(p)}
  return record(p,i,"Issue Draft Approval recorded; "+(i.status==="open"?"local issue materialized":"awaiting exact provider adapter"));
 }
 if(["queue.add","queue.remove","queue.start"].includes(type)){
  allowed(x,["projectId","issueId","queueRevision"]);exactQueue(p,x.queueRevision);
  if(type==="queue.add"){if(i.queued)return {duplicate:true};if(!enqueue(s,p,i))fail("Queue full; unqueue an item first",409);autoSelect(s,p,now)}
  if(type==="queue.remove"){if(queue(p).activeIssueId===i.id)fail("Selected root cannot be unqueued; verified closure required",409);if(!i.queued)return {duplicate:true};i.queued=false;bump(p);fillPending(s,p)}
  if(type==="queue.start")select(s,p,i,now,"manual");
  return record(p,i,type==="queue.start"?"Root selected; awaiting actual worker start":type==="queue.add"?"Issue queued":"Issue unqueued");
 }
 fail("Unsupported pipeline action");
}
function fresh(at,now){if(typeof at!=="string"||!at.endsWith("Z")||!Number.isFinite(Date.parse(at))||Math.abs(Date.parse(at)-Date.parse(now))>60000)fail("Fresh verified source observation required",409)}
const marker=i=>i.legacyMarker??"<!-- workbench-request:"+i.id+" -->";
function approvedBody(i){return i.approval.body+"\n\n"+marker(i)}
function externalIdentity(p,i,r,now){
 allowed(r,["provider","repositoryId","externalId","number","url","state","title","body","marker","observedAt","evidenceUrl","prUrl","checksUrl","prNumber","prHead","prIssueId","checksHead","matches"]);
 fresh(r.observedAt,now);
 if(r.provider!==p.identity.provider||r.repositoryId!==p.identity.externalId||r.marker!==marker(i)||r.title!==i.approval.title||r.body!==approvedBody(i)||r.matches!==1)fail("Provider receipt must match exactly one approved marker, target and body",409);
 const externalId=key(r.externalId,"provider issue ID");
 const url=https(r.url,"issue URL"),evidenceUrl=https(r.evidenceUrl,"receipt evidence URL");
 if(!["open","closed"].includes(r.state))fail("Invalid provider issue state");
 if(r.provider==="github"){
  if(!/^[1-9][0-9]{0,19}$/.test(externalId)||!Number.isSafeInteger(r.number)||r.number<1||url!==p.sourceUrl.replace(/\/$/,"")+"/issues/"+r.number)fail("Incorrect GitHub issue identity",409);
 }else if(r.number!==undefined)fail("Only GitHub receipts in this adapter contract use issue numbers");
 const links={};for(const k of ["prUrl","checksUrl"])if(r[k]){links[k]=https(r[k],k);if(r.provider==="github"&&!links[k].startsWith(p.sourceUrl.replace(/\/$/,"")+"/"))fail("Incorrect GitHub evidence target",409)}
 if(r.provider==="github"&&(r.prUrl||r.checksUrl)){
  const base=p.sourceUrl.replace(/\/$/,"");if(!Number.isSafeInteger(r.prNumber)||r.prNumber<1||r.prIssueId!==externalId||!(/^[0-9a-f]{40}$/.test(r.prHead||""))||links.prUrl!==base+"/pull/"+r.prNumber)fail("PR evidence must identify exact linked root and head",409);
  if(r.checksUrl&&(r.checksHead!==r.prHead||!(links.checksUrl===base+"/pull/"+r.prNumber+"/checks"||links.checksUrl.startsWith(base+"/actions/runs/")||links.checksUrl===base+"/commit/"+r.prHead+"/checks")))fail("Checks must match exact linked PR head",409);
  links.prHead=r.prHead;
 }
 return {provider:r.provider,repositoryId:r.repositoryId,externalId, ...(r.number?{number:r.number}:{}),url,state:r.state,...links,receipt:{observedAt:r.observedAt,evidenceUrl,marker:r.marker,source:"scoped-provider-adapter"}};
}
export function isPipelineReport(type){return ["issue.adapter","issue.order","issue.draft"].includes(type)}
export function pipelineReport(s,payload,grant,now,uuid){
 const p=root(s,payload);requireIdentity(p);s.issues??=[];s.intakes??=[];
 if(!grant.projects.includes(p.id)||!grant.types.includes(payload.type))fail("Report outside scope",403);
 if(payload.type==="issue.order"){
  allowed(payload,["type","projectId","reportId","observedAt","queueRevision","issueIds","reason","recommendOnly"]);fresh(payload.observedAt,now);
  if(payload.recommendOnly!==undefined&&typeof payload.recommendOnly!=="boolean")fail("Invalid recommendation mode");
  if(!queue(p).autoOrder&&!payload.recommendOnly)fail("Auto-Order is disabled",403);exactQueue(p,payload.queueRevision);
  const reason=need(payload.reason,"order recommendation reason",1000);
  if(payload.recommendOnly){const ids=ordered(s,p).map(i=>i.id);if(!Array.isArray(payload.issueIds)||payload.issueIds.length!==ids.length||new Set(payload.issueIds).size!==ids.length||payload.issueIds.some(id=>!ids.includes(id)))fail("Recommendation must contain exact eligible queue",409);
   queue(p).recommendation={issueIds:payload.issueIds,reason,queueRevision:queue(p).revision,observedAt:payload.observedAt,reporterId:grant.id};return {event:record(p,null,"Agent order recommendation recorded: "+reason,{recommendedIssueIds:payload.issueIds}),receipt:{recommended:true}};
  }
  reorder(s,p,payload.issueIds);autoSelect(s,p,now);return {event:record(p,null,"Agent order recommendation applied: "+reason,{recommendedIssueIds:payload.issueIds}),receipt:{ordered:true}};
 }
 const i=issue(s,payload);
 if(!scopeCurrent(p,i))fail("Project source changed; reconciliation required",409);
 if(payload.type==="issue.draft"){
  allowed(payload,["type","projectId","reportId","observedAt","issueId","draftRevision","title","body"]);fresh(payload.observedAt,now);
  draftExact(i,payload);if(!["draft","changes_requested"].includes(i.status))fail("Cannot revise approved scope",409);
  const d=draft(payload.title,payload.body),prior={title:i.title,body:i.body,draftRevision:i.draftRevision,feedback:i.feedback??null,feedbackArtifacts:i.feedbackArtifacts??[],draftArtifacts:i.draftArtifacts??[]};
  i.title=d.title;i.body=d.body;i.status="draft";i.draftRevision++;i.updatedAt=now;delete i.feedback;
  return {event:record(p,i,"Agent draft revision ready for owner approval",{prior}),receipt:{draftRevision:i.draftRevision}};
 }
 allowed(payload,["type","projectId","issueId","reportId","observedAt","op","draftRevision","attemptId","receipt"]);fresh(payload.observedAt,now);
 if(!i.approval||i.approval.draftRevision!==payload.draftRevision)fail("No exact PM approved draft",403);
 if(["local","site"].includes(p.identity.provider))fail("Local issue uses local receipt only",409);
 if(payload.op==="observe"){
  return {readOnly:true,receipt:{issueId:i.id,status:i.status,draftRevision:i.draftRevision,target:i.target,title:i.approval.title,body:approvedBody(i),marker:marker(i),attemptId:i.attempt?.id??null,createPermit:false}};
 }
 if(payload.op==="reserve"){
  if(i.legacyReconcileOnly)fail("Legacy receipt-only root cannot reserve a creation attempt",409);
  if(i.status!=="approved"||i.attempt)fail("Creation already reserved; lookup only, never retry POST",409);
  i.attempt={id:uuid(),reporterId:grant.id,reservedAt:now};i.status="verification_pending";i.updatedAt=now;
  return {event:record(p,i,"Exactly one provider creation attempt reserved; awaiting verified receipt"),receipt:{createPermit:true,attemptId:i.attempt.id,target:i.target,title:i.approval.title,body:approvedBody(i),marker:marker(i)}};
 }
 if(payload.op==="unknown"||payload.op==="failed"){
  if(!i.attempt||i.attempt.id!==payload.attemptId||i.attempt.reporterId!==grant.id||i.status!=="verification_pending")fail("Unknown attempt",409);
  i.attempt.outcome=payload.op;i.updatedAt=now;return {event:record(p,i,"Provider creation outcome "+payload.op+"; lookup only"),receipt:{verificationPending:true}};
 }
 if(!["created","lookup"].includes(payload.op))fail("Invalid adapter operation");
 if(payload.op==="created"&&(!i.attempt||i.attempt.id!==payload.attemptId||i.attempt.reporterId!==grant.id||i.status!=="verification_pending"))fail("No matching reserved creation attempt",409);
 if(payload.op==="lookup"&&(!["approved","verification_pending","open","closed"].includes(i.status)))fail("Issue cannot be reconciled",409);
 const external=externalIdentity(p,i,payload.receipt,now);
 if(s.issues.some(other=>other.id!==i.id&&other.external?.provider===external.provider&&other.external?.externalId===external.externalId&&(external.provider==="github"||other.target.identity.externalId===i.target.identity.externalId)))fail("Duplicate provider issue identity",409);
 if(i.external&&i.external.externalId!==external.externalId)fail("Provider identity cannot change",409);
 if(i.external?.receipt?.observedAt&&Date.parse(external.receipt.observedAt)<Date.parse(i.external.receipt.observedAt))fail("Stale provider receipt",409);
 if(i.status==="closed"&&external.state==="open")fail("Closed root cannot reopen through replay; new explicit request required",409);
 invalidatePMForSource(s,i,external);
 const first=!i.external;i.external=external;i.updatedAt=now;if(i.attempt)i.attempt.outcome="verified";
 i.status=external.state;
 if(external.state==="closed"){
  if(queue(p).activeIssueId===i.id){
   if(ownsRun(p.worker)||p.worker?.taskId!==i.id||p.worker?.phase!=="succeeded")fail("Selected root requires terminal worker success before closure release",409);
   requirePMClosure(s,p,i,external);queue(p).activeIssueId=null;delete queue(p).activeWorkstreamId;bump(p);
  }
  if(i.queued){i.queued=false;bump(p)}delete i.queuePending;fillPending(s,p);
  i.closedAt=external.receipt.observedAt;autoSelect(s,p,now);
 }else if(first){enqueue(s,p,i);autoSelect(s,p,now)}
 return {event:record(p,i,"Verified provider issue "+external.state+"; canonical identity retained"),receipt:{issueId:i.id,status:i.status,externalId:external.externalId}};
}

export function refreshPipelineSummary(s,p){if(!p.queueControl)return;const issues=(s.issues||[]).filter(i=>i.projectId===p.id);p.queueControl.pendingDrafts=issues.filter(i=>i.status==="draft").length;p.queueControl.approvedDrafts=issues.filter(i=>i.status==="approved").length;p.queueControl.changesRequested=issues.filter(i=>i.status==="changes_requested").length;p.queueControl.verificationPending=issues.some(i=>i.status==="verification_pending");p.queueControl.queuedCount=issues.filter(i=>i.status==="open"&&i.queued).length;const selected=issues.find(i=>i.id===p.queueControl.activeIssueId);if(selected?.pm)p.queueControl.selectedPMStatus=selected.pm.status;else delete p.queueControl.selectedPMStatus;}
