// Project-scoped collaboration; never starts or grants implementation/provider work.
import {APIError} from "./state.mjs";
import {boundArtifacts} from "./workshop.mjs";
import {pipelineAction} from "./pipeline.mjs";
const fail=(m,s=400)=>{throw new APIError(m,s)};
const validId=x=>typeof x==="string"&&/^[a-z0-9][a-z0-9._-]{0,72}$/i.test(x);
const txt=(x,n,max=4000)=>{if(typeof x!=="string"||!x.trim()||new TextEncoder().encode(x).length>max)fail("Invalid "+n);return x.trim()};
const only=(o,fields)=>{if(!o||typeof o!=="object"||Array.isArray(o)||Object.keys(o).some(k=>!fields.includes(k)))fail("Unsupported workshop conversation field")};
const proj=(s,p)=>s.projects.find(x=>x.id===p.projectId)||fail("Project unavailable",404);
const target=p=>({identity:p.identity,sourceUrl:p.sourceUrl});
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const id=x=>{if(!validId(x))fail("Invalid workshop identity");return x};
const row=(s,p)=>{const w=(s.workshopSessions||[]).find(x=>x.id===p.sessionId&&x.projectId===p.projectId);if(!w)fail("Workshop session not found",404);if(!same(w.target,target(proj(s,p))))fail("Workshop project source changed; transcript retained but no new activity",409);return w};
const messages=(s,w)=>(s.workshopMessages||[]).filter(m=>m.sessionId===w.id&&m.projectId===w.projectId).sort((a,b)=>a.sequence-b.sequence);
const current=(w,p)=>{if(w.revision!==p.expectedRevision)fail("Workshop revision changed",409)};
const touch=(w,now)=>{w.revision++;w.updatedAt=now};
const stamp=(w,now)=>({projectId:w.projectId,summary:"Workshop conversation recorded; no implementation or provider action",context:{entityId:w.id,title:w.title,status:"recorded",nextStep:""}});
const receipt=(w,extra={})=>({event:{summary:"Workshop conversation updated",context:stamp(w).context},receipt:{sessionId:w.id,workshopRevision:w.revision,executionPermit:false,createPermit:false,...extra}});
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const pendingOwners=(s,w)=>messages(s,w).filter(m=>m.role==="owner"&&m.sequence>(w.repliedThrough??0));
const active=(claim,now)=>claim&&Date.parse(claim.expiresAt)>Date.parse(now);
const modeOf=w=>w.mode??"inbox";
const publicLiveResponse=(r,now)=>r?{requestId:r.requestId,status:r.status==="streaming"&&!active(r,now)?"interrupted":r.status,ownerMessageId:r.ownerMessageId,startedAt:r.startedAt,...r.finishedAt?{finishedAt:r.finishedAt}:{},...r.messageId?{messageId:r.messageId}:{},...r.reason?{reason:r.reason}:r.status==="streaming"&&!active(r,now)?{reason:"Live response interrupted; retry explicitly."}:{}}:null;
const reportKeys=["type","projectId","reportId","observedAt","sessionId","expectedRevision"];
export const isChatAction=t=>["workshop.create","workshop.message","workshop.generate"].includes(t);
export const isChatReport=t=>["workshop.observe","workshop.claim","workshop.reply","workshop.generation_claim","workshop.generated"].includes(t);
function append(s,w,p,now,role,extras={}){
 const messageId=id(p.messageId),existing=(s.workshopMessages||[]).find(m=>m.id===w.id+":"+messageId);
 const body=txt(p.text,"message",4000),refs=boundArtifacts(s,p.artifactIds??[],{projectId:w.projectId,kind:"workshop_message",sourceId:w.id+":"+messageId});
 const entry={id:w.id+":"+messageId,projectId:w.projectId,sessionId:w.id,messageId,role,text:body,artifactIds:refs,...extras};
 if(existing){if(!equal(Object.fromEntries(Object.keys(entry).map(k=>[k,existing[k]])),entry))fail("Workshop message ID reused with changed content",409);return existing}
 if(w.sequence>=500)fail("Workshop message limit reached; retain this transcript and start another session",409);
 w.sequence++;const m={...entry,sequence:w.sequence,createdAt:now};(s.workshopMessages??=[]).push(m);touch(w,now);return m;
}
function decisions(s,w,sequence=w.sequence){return messages(s,w).filter(m=>m.sequence<=sequence&&m.role==="owner"&&m.agreed===true)}
function ungenerated(s,w){const prior=new Set((w.generated||[]).flatMap(x=>x.decisionIds));return decisions(s,w).filter(m=>!prior.has(m.id));}
// New generation workflows consume a full immutable attributed snapshot. Only
// previously unprocessed owner anchors are eligible to prevent duplicate drafts.
function naturalAnchors(s,w){const prior=new Set((w.generated||[]).flatMap(x=>x.decisionIds)),through=Math.max(0,...(w.generationHistory||[]).filter(g=>g.scope==='conversation').map(g=>g.snapshotSequence));return messages(s,w).filter(m=>m.role==='owner'&&m.sequence>through&&!prior.has(m.id));}

export function workshopSessionPublicRecord(w,now=new Date().toISOString()){const {liveResponse,liveHistory,...record}=w,reply=publicLiveResponse(liveResponse,now);return {...record,mode:modeOf(w),...reply?{liveResponse:reply}:{}};}
export function chatProjection(s,w,now=new Date().toISOString()){
 const p=s.projects.find(x=>x.id===w.projectId),live=p&&same(w.target,target(p)),pending=pendingOwners(s,w),worker=active(w.replyClaim,now);
 const {liveResponse,liveHistory,...record}=w,mode=modeOf(w),reply=publicLiveResponse(liveResponse,now);
 const responseStatus=!live?"Source Changed":mode==="live"?(reply?.status==="streaming"?"Live Responding":reply?.status==="failed"?"Live Response Failed":reply?.status==="interrupted"?"Live Response Interrupted":pending.length?"Awaiting Live Response":w.repliedThrough?"Live Replied":"No Messages Yet"):!pending.length?(w.repliedThrough?"Agent Replied":"No Messages Yet"):worker?"Agent Responding":"Awaiting Agent Response";
 return {...workshopSessionPublicRecord(w,now),available:Boolean(live),responseStatus,newDecisions:ungenerated(s,w).length,newDiscussion:naturalAnchors(s,w).length};
}
export function chatAction(s,type,p,now){
 const pr=proj(s,p);if(!pr.identity)fail("A registered project is required",409);
 if(type==="workshop.create"){
  only(p,["projectId","sessionId","title","mode"]);const mode=p.mode??"inbox";if(!["live","inbox"].includes(mode))fail("Invalid Workshop conversation mode");const sid=id(p.sessionId),title=txt(p.title,"session title",160),previous=(s.workshopSessions||[]).find(w=>w.id===sid);
  if(previous){if(previous.projectId!==pr.id||!same(previous.target,target(pr))||previous.title!==title||modeOf(previous)!==mode)fail("Workshop ID reused",409);return {duplicate:true}}
  const w={id:sid,projectId:pr.id,target:structuredClone(target(pr)),title,mode,revision:1,sequence:0,repliedThrough:0,createdAt:now,updatedAt:now,generated:[],generationHistory:[]};(s.workshopSessions??=[]).push(w);return stamp(w,now)
 }
 const w=row(s,p);
 if(type==="workshop.message"){
  only(p,["projectId","sessionId","expectedRevision","messageId","text","artifactIds","agreed","revisesIssueId"]);
  if(p.agreed!==undefined&&typeof p.agreed!=="boolean")fail("Invalid legacy decision annotation");
  if(p.revisesIssueId!==undefined&&(p.agreed===false||!w.generated.some(x=>x.issueId===p.revisesIssueId)))fail("Revision must reference a prior generated issue");
  const extra={...p.agreed!==undefined?{agreed:p.agreed}:{},...p.revisesIssueId?{revisesIssueId:p.revisesIssueId}:{}},old=messages(s,w).find(m=>m.messageId===p.messageId);
  if(!old){current(w,p);if(modeOf(w)==="live"&&w.liveResponse?.status==="streaming"&&active(w.liveResponse,now))fail("A Live response is streaming; interrupt it before another owner message",409);}append(s,w,p,now,"owner",extra);
  return old?{duplicate:true}:stamp(w,now)
 }
 only(p,["projectId","sessionId","expectedRevision","generationId","scope"]);const gid=id(p.generationId);if(p.scope!==undefined&&p.scope!=="conversation")fail("Unsupported Workshop generation scope");
 if(w.generation?.id===gid||w.generationHistory.some(g=>g.id===gid))return {duplicate:true};
 if(w.generation&&["pending","claimed"].includes(w.generation.status))return {duplicate:true};
 current(w,p);const natural=p.scope==="conversation"||messages(s,w).some(m=>m.role==="owner"&&m.agreed===undefined),newDecisions=natural?naturalAnchors(s,w):ungenerated(s,w);if(!newDecisions.length)fail(natural?"No new conversation snapshot to consider for a draft":"No new explicitly agreed workshop decisions to draft",409);
 if(w.generationHistory.length>=120)fail("Workshop generation history limit reached; retain this transcript and start another session",409);
 w.generation={id:gid,status:"pending",snapshotSequence:w.sequence,decisionIds:newDecisions.map(m=>m.id),...natural?{scope:"conversation",sourceMessageIds:messages(s,w).map(m=>m.id)}:{},requestedAt:now,authority:"authenticated-instance-owner"};touch(w,now);return stamp(w,now);
}
function claimFor(w,claim,p,grant,now){if(!claim||claim.id!==p.claimId||claim.reporterId!==grant.id||!active(claim,now))fail("Exact active workshop claim required",409)}
function makeClaim(p,grant,now){return {id:id(p.claimId),reporterId:grant.id,claimedAt:now,expiresAt:new Date(Date.parse(now)+300000).toISOString()}}
export function chatReport(s,p,grant,now,uuid){
 const w=row(s,p),pr=proj(s,p);
 if(p.type==="workshop.observe"){
  only(p,[...reportKeys]);return {readOnly:true,receipt:{...receipt(w).receipt,session:chatProjection(s,w,now),messages:messages(s,w)}};
 }
 if(p.type==="workshop.claim"){
  if(modeOf(w)!=="inbox")fail("Live Workshop cannot be claimed by an Inbox agent",409);
  only(p,[...reportKeys,"claimId"]);current(w,p);if(!pendingOwners(s,w).length||active(w.replyClaim,now))fail("No unclaimed owner messages",409);
  w.replyClaim={...makeClaim(p,grant,now),throughSequence:w.sequence};touch(w,now);return receipt(w,{claim:w.replyClaim})
 }
 if(p.type==="workshop.reply"){
  if(modeOf(w)!=="inbox")fail("Live Workshop cannot receive an Inbox agent reply",409);
  only(p,[...reportKeys,"claimId","messageId","text","artifactIds","reviewId"]);
  current(w,p);claimFor(w,w.replyClaim,p,grant,now);
  if(p.reviewId!==undefined){const r=s.reviews.find(r=>r.id===p.reviewId&&r.projectId===pr.id&&r.mode==="workshop");if(!r)fail("Visual workshop reference outside exact project",403)}
  const m=append(s,w,p,now,"agent",{reporterId:grant.id,reporterLabel:grant.label,...p.reviewId?{reviewId:p.reviewId}:{}});
  w.repliedThrough=w.replyClaim.throughSequence;delete w.replyClaim;return receipt(w,{messageId:m.id})
 }
 if(p.type==="workshop.generation_claim"){
  only(p,[...reportKeys,"generationId","claimId"]);current(w,p);const g=w.generation;if(!g||g.id!==p.generationId||!["pending","claimed"].includes(g.status)||active(g.claim,now))fail("No exact pending generation to claim",409);
  g.claim=makeClaim(p,grant,now);g.status="claimed";touch(w,now);return receipt(w,{generation:g})
 }
 only(p,[...reportKeys,"generationId","claimId","snapshotSequence","proposals","clarification"]);
 current(w,p);const g=w.generation;if(!g||g.id!==p.generationId||g.snapshotSequence!==p.snapshotSequence)fail("Exact immutable generation snapshot required",409);
 claimFor(w,g.claim,p,grant,now);const proposals=p.proposals;
 if(!Array.isArray(proposals)||proposals.length>8)fail("Provide up to eight distinct draft proposals");
 const already=new Set(w.generated.flatMap(x=>x.decisionIds)),used=new Set(),newLinks=[],natural=g.scope==="conversation",snapshot=messages(s,w).filter(m=>m.sequence<=g.snapshotSequence);if(natural&&!equal(snapshot.map(m=>m.id),g.sourceMessageIds))fail("Immutable conversation snapshot identity changed",409);
 for(let index=0;index<proposals.length;index++){
  const d=proposals[index];only(d,["title","body","decisionIds","revisesIssueId","expectedDraftRevision","ownerSummary",...natural?["sourceMessageIds","decisionEvidence"]:[]]);
  if(!Array.isArray(d.decisionIds)||!d.decisionIds.length||new Set(d.decisionIds).size!==d.decisionIds.length||d.decisionIds.some(k=>already.has(k)||used.has(k)||!g.decisionIds.includes(k)))fail(natural?"Draft must reference only new owner decision anchors in the exact snapshot":"Draft must reference only new explicitly agreed decisions in the exact snapshot",409);
  const selected=(natural?snapshot.filter(m=>m.role==="owner"):decisions(s,w,g.snapshotSequence)).filter(m=>d.decisionIds.includes(m.id));if(selected.length!==d.decisionIds.length)fail("Agreed owner decision identity unavailable",409);
  let selectedSources=selected,decisionEvidence;
  if(natural){
   if(!Array.isArray(d.sourceMessageIds)||!d.sourceMessageIds.length||d.sourceMessageIds.length>100||new Set(d.sourceMessageIds).size!==d.sourceMessageIds.length||d.sourceMessageIds.some(k=>!g.sourceMessageIds.includes(k))||d.decisionIds.some(k=>!d.sourceMessageIds.includes(k)))fail("Proposal sources must be in the exact attributed conversation snapshot",409);
   selectedSources=snapshot.filter(m=>d.sourceMessageIds.includes(m.id));if(!equal(selectedSources.map(m=>m.id),d.sourceMessageIds)||!selectedSources.some(m=>m.role==="owner")||!selectedSources.some(m=>m.role==="agent"&&m.reporterId&&m.reporterLabel))fail("Proposal needs ordered attributed owner and agent source messages",409);
   decisionEvidence=txt(d.decisionEvidence,"agent interpretation of actual agreement",1200);
  }
  selected.forEach(m=>used.add(m.id));const title=txt(d.title,"draft title",160),body=txt(d.body,"draft body",9000);
  if(!/^#{1,6}\s+acceptance criteria\s*$/im.test(body)||!/^\s*[-*]\s*\[ \]/m.test(body))fail("Draft needs testable acceptance criteria");
  // Preserve exact transcript association and prior draft identity in the full review scope.
  const previous=d.revisesIssueId;
  if(selected.some(m=>natural?m.revisesIssueId!==undefined&&m.revisesIssueId!==previous:(m.revisesIssueId??null)!==(previous??null)))fail("Draft revision must match the owner's linked agreed decision",409);
  const trace=natural?"\n\n## Workshop Agent Interpretation (Pending Owner Review)\n"+decisionEvidence+"\n\n## Workshop Decision References\n"+selectedSources.map(m=>"- "+m.id+" · "+(m.role==="owner"?"Owner":m.reporterLabel)).join("\n")+(previous?"\n- Prior Issue: "+previous:""):"\n\n## Workshop Decision References\n"+selected.map(m=>"- "+m.id+(m.artifactIds.length?" · Private attachments: "+m.artifactIds.join(", "):"")).join("\n")+(previous?"\n- Prior Issue: "+previous:"");
  let issue;
  if(previous){
   if(!w.generated.some(l=>l.issueId===previous))fail("Prior issue not generated by this workshop",409);
   const prior=(s.issues||[]).find(i=>i.id===previous&&i.projectId===pr.id);
   if(!prior||prior.draftRevision!==d.expectedDraftRevision)fail("Prior issue revision changed",409);
   if(["draft","changes_requested","duplicate_pending"].includes(prior.status)&&!prior.approval&&!prior.external){
    const old={title:prior.title,body:prior.body,draftRevision:prior.draftRevision};
    const r=pipelineAction(s,"issue.revise",{projectId:pr.id,issueId:prior.id,draftRevision:prior.draftRevision,title,body:body+trace,...d.ownerSummary?{ownerSummary:d.ownerSummary}:{}},now,uuid);issue=prior;
    (s.events??=[]).push({id:uuid(),projectId:pr.id,type:"workshop.draft_revision",summary:r.summary,createdAt:now,evidenceUrl:"",...r.context,prior:old});
   }
  }
  if(!issue){
   const sid="wg-"+uuid();const input={projectId:pr.id,channel:"workbench",sourceId:sid,text:"Owner requested generation from Workshop "+w.title,scopes:[{title,body:body+trace,...d.ownerSummary?{ownerSummary:d.ownerSummary}:{}}]};
   pipelineAction(s,"intake.request",input,now,uuid);const req=(s.intakes||[]).find(x=>x.id==="workbench:"+sid);
   issue=(s.issues||[]).find(i=>i.requestId===req?.id&&i.projectId===pr.id);if(!issue)fail("Draft generation failed",409);
   req.workshop={sessionId:w.id,generationId:g.id,decisionIds:d.decisionIds,snapshotSequence:g.snapshotSequence,...natural?{sourceMessageIds:d.sourceMessageIds,decisionEvidence}:{} };
   // Intake came from explicit Generate Issues, not an agent's unilateral authorization.
  }
  const link={issueId:issue.id,draftRevision:issue.draftRevision,decisionIds:d.decisionIds,generationId:g.id,...natural?{sourceMessageIds:d.sourceMessageIds,decisionEvidence,snapshotSequence:g.snapshotSequence}:{} ,...previous?{priorIssueId:previous}:{}};
  issue.workshop={sessionId:w.id,...link};newLinks.push(link)
 }
 if((natural?!proposals.length:used.size!==g.decisionIds.length)&&!p.clarification)fail("Unresolved discussion requires explicit clarification, not assumed scope",409);
 const clarification=p.clarification?txt(p.clarification,"clarification",2000):"";
 w.generated.push(...newLinks);w.generationHistory.push({...g,status:clarification?"needs_clarification":"completed",completedAt:now,links:newLinks,clarification});delete w.generation;touch(w,now);
 return receipt(w,{generated:newLinks,clarification,approval:false});
}

// Internal server-only mutations. These are intentionally absent from isChatAction
// and isChatReport: no external action/report may manufacture a provider reply.
const liveReceipt=(s,w,now)=>({sessionId:w.id,sessionRevision:w.revision,response:publicLiveResponse(w.liveResponse,now)});
function liveEvent(s,w,now,type){(s.events??=[]).push({id:crypto.randomUUID(),projectId:w.projectId,type:"workshop.live_"+type,summary:"Live Workshop "+type+" observation; no project execution authority",createdAt:now,evidenceUrl:"",entityId:w.id,title:w.title,status:"recorded"});s.revision++;}
function liveRow(s,p){const w=row(s,p);if(modeOf(w)!=="live")fail("Live provider is only available for a Live Workshop; use Inbox for agent replies",409);return w;}
function historyLive(w,now){const old=w.liveResponse;if(!old)return;w.liveHistory??=[];if(w.liveHistory.length>=120)fail("Live response history limit reached; retain history and start a new Workshop",409);const {claimToken,...receipt}=old;if(new TextEncoder().encode(JSON.stringify([...w.liveHistory,receipt])).length>24*1024)fail("Live response history exceeds the bounded record; retain history and start a new Workshop",409);w.liveHistory.push(receipt);}
function oldResponse(w,requestId){return w.liveResponse?.requestId===requestId?w.liveResponse:(w.liveHistory||[]).find(r=>r.requestId===requestId)}
function contextFor(s,w,owner){const all=messages(s,w).filter(m=>m.sequence<=owner.sequence).slice(-32);let bytes=0;const list=[];for(const m of all.reverse()){const n=new TextEncoder().encode(m.text).length;if(bytes+n>24*1024)break;bytes+=n;list.unshift({role:m.role==="owner"?"user":"assistant",content:m.text});}return list;}
export function beginLiveWorkshop(current,p,now,model){
 only(p,["projectId","sessionId","expectedRevision","requestId","messageId"]);const state=structuredClone(current),w=liveRow(state,p),requestId=id(p.requestId),messageId=id(p.messageId),previous=oldResponse(w,requestId);
 if(previous){if(previous.ownerMessageId!==messageId)fail("Live request ID reused for different message",409);const r=publicLiveResponse(previous,now);if(r.status==="streaming")fail("This exact Live response is already streaming",409);return {state:current,receipt:{sessionId:w.id,sessionRevision:w.revision,response:r},duplicate:true};}
 currentRevision(w,p);const owner=messages(state,w).find(m=>m.messageId===messageId&&m.role==="owner");if(!owner||owner.sequence<=(w.repliedThrough??0)||!pendingOwners(state,w).some(m=>m.id===owner.id))fail("Exact unreplied owner message required",409);
 if(messages(state,w).some(m=>m.sequence>owner.sequence&&m.role==="owner"))fail("Use the latest unreplied owner message for Live",409);
 if(w.liveResponse?.status==="streaming"&&active(w.liveResponse,now))fail("A Live response is already streaming for this Workshop",409);
 if(w.sequence>=500)fail("Workshop message limit reached; retain this transcript and start another session",409);
 if(w.liveResponse?.status==="streaming"){w.liveResponse.status="interrupted";w.liveResponse.reason="Previous Live response expired; explicitly retry.";w.liveResponse.finishedAt=now;delete w.liveResponse.claimToken;}
 historyLive(w,now);const claim={requestId,ownerMessageId:messageId,throughSequence:owner.sequence,claimToken:crypto.randomUUID(),replyId:"live-"+crypto.randomUUID(),provider:"ollama",model,status:"streaming",startedAt:now,expiresAt:new Date(Date.parse(now)+120000).toISOString()};w.liveResponse=claim;touch(w,now);liveEvent(state,w,now,"started");return {state,claim:structuredClone(claim),messages:contextFor(state,w,owner),receipt:liveReceipt(state,w,now),duplicate:false};
}
// Named separately to avoid shadowing the input state binding.
function currentRevision(w,p){current(w,p)}
export function finishLiveWorkshop(current,p,claim,now,{status,text,reason,actualModel}){
 const state=structuredClone(current),w=liveRow(state,p),r=w.liveResponse;
 if(!r||r.requestId!==claim.requestId||r.ownerMessageId!==claim.ownerMessageId||r.claimToken!==claim.claimToken||r.status!=="streaming")return {state:current,receipt:{sessionId:w.id,sessionRevision:w.revision,response:publicLiveResponse(oldResponse(w,claim.requestId),now)},duplicate:true};
 if(!active(r,now)){status="interrupted";reason="Live response expired before exact completion.";}
 if(status==="completed"){
  const owner=messages(state,w).find(m=>m.messageId===r.ownerMessageId&&m.sequence===r.throughSequence&&m.role==="owner");if(!owner||owner.sequence<=(w.repliedThrough??0)||r.model!==claim.model||!(actualModel===r.model||!r.model.includes(':')&&actualModel===r.model+':latest'))fail("Live completion no longer matches exact owner prompt",409);
  let m=append(state,w,{messageId:r.replyId,text,artifactIds:[]},now,"agent",{reporterId:"provider:ollama",reporterLabel:"Ollama · "+actualModel});m.text=text;r.responseModel=actualModel;w.repliedThrough=r.throughSequence;r.messageId=m.id;
 }else if(["failed","interrupted"].includes(status)){r.reason=typeof reason==="string"?reason.slice(0,300):"Live response unavailable.";touch(w,now);}
 else fail("Unsupported internal Live result",409);
 r.status=status;r.finishedAt=now;delete r.claimToken;liveEvent(state,w,now,status);return {state,receipt:liveReceipt(state,w,now),duplicate:false};
}
export function cancelLiveWorkshop(current,p,now){
 only(p,["projectId","sessionId","requestId"]);const state=structuredClone(current),w=liveRow(state,p),requestId=id(p.requestId),r=w.liveResponse;
 if(!r||r.requestId!==requestId){const prior=oldResponse(w,requestId);if(prior)return {state:current,receipt:{sessionId:w.id,sessionRevision:w.revision,response:publicLiveResponse(prior,now)},duplicate:true};fail("Exact Live response not found",404);}
 if(r.status!=="streaming")return {state:current,receipt:liveReceipt(state,w,now),duplicate:true};const claim=structuredClone(r);return {...finishLiveWorkshop(current,p,claim,now,{status:"interrupted",reason:"Owner interrupted Live response; no partial assistant message retained."}),claimToken:claim.claimToken};
}
