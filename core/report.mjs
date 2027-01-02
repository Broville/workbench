import {selectedReadiness} from "./issue-dependencies.mjs";
import {archiveClosedAgentNotes} from "./agent-notes.mjs";
import {skillVersionReport} from "./skill-version.mjs";
import {authorizeCoordinatedOperation,retainCoordinationProof} from "./coordinated-delivery.mjs";
import {archiveDigest,verifyPriorRunArchives} from "./prior-run-archive.mjs";
import {isChatReport,chatReport} from "./workshop-chat.mjs";
import {applyWorkshop} from "./workshop.mjs";
import {isGuideReport,guideReport} from "./field-guide.mjs";
import {isAdapterReport,adapterReport} from "./reconciliation.mjs";
import {isStructuredReport,structuredReport,reconcileQuestions} from "./pm-review.mjs";
import {APIError} from "./state.mjs";
import {isPipelineReport,pipelineReport,refreshPipelineSummary,reconsiderDependencies} from "./pipeline.mjs";
import {applyWorkerReport,workerReceipt} from "./lifecycle.mjs";

const statuses=new Set(["queued","running","waiting","blocked","verified","paused"]);
const plain=(v,name,max=1000,required=true)=>{
 if(v===undefined||v===null){if(!required)return "";throw new APIError("Invalid "+name);}
 if(typeof v!=="string"||v.length>max||required&&!v.trim())throw new APIError("Invalid "+name);
 return v.trim();
};
const obj=v=>{if(!v||typeof v!=="object"||Array.isArray(v))throw new APIError("Invalid report");return v;};
const keys=(o,allowed)=>{if(Object.keys(o).some(k=>!allowed.includes(k)))throw new APIError("Unsupported report field");};
const id=(v,name)=>{const s=plain(v,name,100);if(!/^[a-z0-9][a-z0-9._:-]{0,99}$/i.test(s))throw new APIError("Invalid "+name);return s;};
const evidence=(v)=>{
 const s=plain(v,"evidenceUrl",2048,false);if(!s)return "";
 let u;try{u=new URL(s)}catch{throw new APIError("Invalid evidenceUrl")}
 if(u.protocol!=="https:"||u.username||u.password)throw new APIError("Invalid evidenceUrl");
 return u.href;
};
const normalizeWhen=(v,now)=>{
 const s=plain(v,"observedAt",40);const t=Date.parse(s),n=Date.parse(now);
 if(!/Z$/.test(s)||!Number.isFinite(t)||t>n+120000||t<n-7*86400000)throw new APIError("observedAt must be UTC, recent, and not in the future");
 return new Date(t).toISOString();
};
async function hash(value){
 const a=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(value)));
 return Array.from(new Uint8Array(a),b=>b.toString(16).padStart(2,"0")).join("");
}
function normalize(payload,grant,now){
 const p=obj(payload);const type=p.type;
 const common=["type","reportId","projectId","observedAt","summary","evidenceUrl"];
 const extra=type==="progress"?["workstreamId","workstreamKey","title","status","nextStep"]:type==="review.request"?["title","description","options"]:type==="worker.lifecycle"?["workstreamId","workstreamKey","op","taskId","runId","generation","seq","checkpointId","controlId","holdReason","resumeCondition","ownerInputRequired"]:[];
 if(!["progress","event","review.request","worker.lifecycle"].includes(type))throw new APIError("Unsupported report type");
 keys(p,[...common,...extra]);
 const projectId=id(p.projectId,"projectId");
 if(!grant.projects.includes(projectId)||!grant.types.includes(type))throw new APIError("Report outside scope",403);
 const x={type,reportId:id(p.reportId,"reportId"),projectId,observedAt:normalizeWhen(p.observedAt,now),summary:plain(p.summary,"summary",1000),evidenceUrl:evidence(p.evidenceUrl)};
 if(type==="progress"){
  if(Boolean(p.workstreamId)===Boolean(p.workstreamKey))throw new APIError("Provide exactly one workstreamId or workstreamKey");
  if(p.workstreamId){x.workstreamId=id(p.workstreamId,"workstreamId");if(!grant.workstreams.includes(x.workstreamId))throw new APIError("Report outside scope",403);}
  else{x.workstreamKey=id(p.workstreamKey,"workstreamKey");x.title=plain(p.title,"title",160);}
  if(!statuses.has(p.status))throw new APIError("Invalid status");
  x.status=p.status;x.nextStep=plain(p.nextStep,"nextStep",1000,false);
  if(x.status==="verified"&&!x.evidenceUrl)throw new APIError("Verified reports require evidence");
 }
 if(type==="worker.lifecycle"){
  if(Boolean(p.workstreamId)===Boolean(p.workstreamKey))throw new APIError("Provide exactly one assigned workstreamId or key");
  if(p.workstreamId){x.workstreamId=id(p.workstreamId,"workstreamId");if(!grant.workstreams.includes(x.workstreamId))throw new APIError("Report outside scope",403);}
  else x.workstreamKey=id(p.workstreamKey,"workstreamKey");
  if(!["start","heartbeat","checkpoint","hold","hold_ready","hold_resume","pause_ack","resume_ack","recover_ack","cancel_ack","success","failure","observe"].includes(p.op))throw new APIError("Invalid worker operation");
  if(!Number.isSafeInteger(p.generation)||p.generation<1||!Number.isSafeInteger(p.seq)||p.seq<0)throw new APIError("Invalid worker generation or sequence");
  x.op=p.op;x.taskId=id(p.taskId,"taskId");x.runId=id(p.runId,"runId");x.generation=p.generation;x.seq=p.seq;
  if(p.checkpointId!==undefined)x.checkpointId=id(p.checkpointId,"checkpointId");
  if(p.controlId!==undefined)x.controlId=id(p.controlId,"controlId");
  if(p.op==="hold"){x.holdReason=plain(p.holdReason,"holdReason",300);x.resumeCondition=plain(p.resumeCondition,"resumeCondition",300);if(p.ownerInputRequired!==undefined){if(typeof p.ownerInputRequired!=="boolean")throw new APIError("Invalid owner input requirement");x.ownerInputRequired=p.ownerInputRequired;}}
 }
 if(type==="review.request"){
  x.title=plain(p.title,"title",160);x.description=plain(p.description,"description",2000,false);
  if(!Array.isArray(p.options)||p.options.length<2||p.options.length>12)throw new APIError("Provide 2–12 review options");
  const seen=new Set();
  x.options=p.options.map(option=>{
    const o=obj(option);keys(o,["id","label","description","mediaUrl"]);const k=id(o.id,"option id");
    if(seen.has(k))throw new APIError("Duplicate option id");seen.add(k);
    // Private artifact ingress is a separate future capability; no remote tracking pixels.
    const mediaUrl=plain(o.mediaUrl,"mediaUrl",2048,false);
    if(mediaUrl&&!/^\/assets\/[a-z0-9_/-]+\.(png|jpe?g|webp|gif|svg|mp4)$/i.test(mediaUrl))throw new APIError("Agent media must reference an existing same-origin asset");
    return {id:k,label:plain(o.label,"label",160),description:plain(o.description,"description",1000,false),mediaUrl};
  });
 }
 return x;
}
export async function applyReport(current,payload,grant,{now=new Date().toISOString(),uuid=()=>crypto.randomUUID(),maintenanceRecovery=null,coordinationReader,retainedHistoryFixture=false}={}){
 if(isChatReport(payload?.type)&&!retainedHistoryFixture)throw new APIError("Standalone Workshop reports retired; historical records retained",410);
 if(!grant||!Array.isArray(grant.projects)||!Array.isArray(grant.types)||!Array.isArray(grant.workstreams))throw new APIError("Reporter not configured",403);
 const reporterId=id(grant.id,"reporter id"),reporterLabel=plain(grant.label,"reporter label",80);
 if(payload?.type==="skill.version")return skillVersionReport(current,obj(payload),grant,{now,uuid,reporterId,reporterLabel});
 if(payload?.type==="review.workshop"){
  const p=obj(payload);keys(p,["type","projectId","reportId","observedAt","sourceId","title","description","options","artifactIds","previousReviewId","previousDraftRevision","evidenceUrl"]);
  const projectId=id(p.projectId,"projectId"),reportId=id(p.reportId,"reportId"),sourceId=id(p.sourceId,"sourceId");if(!grant.projects.includes(projectId)||!grant.types.includes(p.type))throw new APIError("Report outside scope",403);
  normalizeWhen(p.observedAt,now);const proof=evidence(p.evidenceUrl),workshopPayload={projectId,draftId:sourceId,draftRevision:0,title:p.title,description:p.description,options:p.options,artifactIds:p.artifactIds??[],previousReviewId:p.previousReviewId??null};
  const business=await hash([workshopPayload,p.previousDraftRevision??null,proof]),digest=await hash(p),existing=(current.reportReceipts||[]).find(r=>r.reporterId===reporterId&&r.reportId===reportId),rid="workshop:"+sourceId,prior=current.reviews.find(r=>r.id===rid);
  if(existing&&existing.digest!==digest)throw new APIError("Report ID reused with different content",409);
  if(prior){if(prior.projectId!==projectId||prior.agentSubmission?.reporterId!==reporterId||prior.agentSubmission?.business!==business)throw new APIError("Workshop source reused with changed scope",409);return {state:current,receipt:{accepted:true,duplicate:true,reportId,reviewId:rid,revision:prior.draftRevision,visualIds:prior.options.map(o=>o.id),approval:false}}}
  if(existing)throw new APIError("Retained workshop receipt has no exact source record",409);
  if(!Array.isArray(p.options)||p.options.length<2||p.options.length>5)throw new APIError("Provide two to five verified private raster options");
  if(p.previousReviewId){const old=current.reviews.find(r=>r.id===p.previousReviewId);if(!old||old.mode!=="workshop"||old.projectId!==projectId||old.draftRevision!==p.previousDraftRevision||old.nextReviewId||(old.status!=="decided"&&!(old.status==="pending"&&old.agentSubmission?.reporterId===reporterId)))throw new APIError("Previous workshop is not the exact revisable source",409);}else if(p.previousDraftRevision!==undefined)throw new APIError("Previous workshop identity required");
  const state=structuredClone(current);applyWorkshop(state,"review.workshop_save",workshopPayload,now);applyWorkshop(state,"review.workshop_publish",{id:rid,draftRevision:1},now);
  const r=state.reviews.find(x=>x.id===rid);r.agentSubmission={reporterId,reporterLabel,business,evidenceUrl:proof};r.reporterId=reporterId;r.reporterLabel=reporterLabel;
  const eventId=uuid();state.events.push({id:eventId,projectId,type:"agent.review.workshop",summary:reporterLabel+" submitted private visual alternatives",createdAt:now,evidenceUrl:proof,observedAt:p.observedAt,reporterId,reporterLabel,entityId:rid,title:r.title,status:r.status});
  state.reportReceipts=[...(state.reportReceipts||[]),{reportId,reporterId,digest,eventId,createdAt:now}];state.revision++;
  return {state,receipt:{accepted:true,duplicate:false,reportId,reviewId:rid,revision:r.draftRevision,visualIds:r.options.map(o=>o.id),approval:false}};
 }
 if(isChatReport(payload?.type)||isPipelineReport(payload?.type)||isStructuredReport(payload?.type)||isGuideReport(payload?.type)||isAdapterReport(payload?.type)){
  const p=obj(payload),reportId=id(p.reportId,"reportId"),projectId=id(p.projectId,"projectId");
  if(!grant.projects.includes(projectId)||!grant.types.includes(p.type))throw new APIError("Report outside scope",403);
  const digest=await hash(p),prior=(current.reportReceipts||[]).find(r=>r.reporterId===reporterId&&r.reportId===reportId);
  if(prior){if(prior.digest!==digest)throw new APIError("Report ID reused with different content",409);return {state:current,receipt:{accepted:true,duplicate:true,reportId,createPermit:false,...p.type==="issue.adapter"&&["retire_scope","retire_lookup"].includes(p.op)?{retirementPermit:false}:{}}}}
  if(isChatReport(p.type)||isGuideReport(p.type)||isAdapterReport(p.type))normalizeWhen(p.observedAt,now);
  let archiveContext=null,planArchive=null,priorPlanArchive=null,priorPlanPayload=null,premergeArchive=null;
  const planRoot=(current.issues||[]).find(i=>i.id===p.issueId&&i.projectId===projectId);
  if(p.type==='release.record'&&p.phase==='defer_premerge'&&planRoot?.release){
   const record=structuredClone(planRoot.release);premergeArchive={identity:{eventId:uuid(),digest:await hash(record),reporterId,reviewId:record.reviewId,revision:record.revision,candidate:record.candidate},record,priorCoordinationRelease:structuredClone(planRoot.workflowCoordination?.release??null)};
  }
  if(planRoot?.deliveryPractice?.priorRunArchive!==undefined)await verifyPriorRunArchives(planRoot,current.events||[]);
  if(p.type==="delivery.practice"&&p.phase==="plan"&&planRoot?.deliveryPractice?.runs?.length){
   priorPlanPayload={runs:structuredClone(planRoot.deliveryPractice.runs),previous:structuredClone(planRoot.deliveryPractice.priorRunArchive??null)};
   priorPlanArchive={eventId:uuid(),digest:await archiveDigest(priorPlanPayload),reporterId};
  }
  if(p.type==="delivery.guide"&&p.phase==="candidate"&&p.status==="verified"){
   const root=(current.issues||[]).find(i=>i.id===p.issueId&&i.projectId===projectId),practice=root?.deliveryPractice;
   if(practice?.requalification&&!practice.originalPlanArchive&&practice.runs?.length)planArchive={eventId:uuid(),digest:await hash(practice.runs),reporterId};
  }
  if(p.type==="delivery.practice"&&p.phase==="requalify"){
   const root=(current.issues||[]).find(i=>i.id===p.issueId&&i.projectId===projectId),priorRecovery=root?.deliveryPractice?.requalification;
   if(priorRecovery){
    const previous=priorRecovery.compatibility?.previousQualification;
    const verifiedArchive=async ref=>{
     if(!ref)return null;
     const event=(current.events||[]).find(e=>e.id===ref.eventId),a=event?.maintenanceArchive;
     return event?.type==="agent.delivery.practice"&&event.projectId===projectId&&event.entityId===root.id&&event.reporterId===reporterId&&a?.version===1&&JSON.stringify(a.identity)===JSON.stringify(ref)&&a.record?.scope?.worker?.generation===ref.generation&&a.record?.compatibility?.candidate===ref.candidate&&a.record?.compatibility?.candidateTree===ref.candidateTree&&await hash(a.record)===ref.digest?a.record:null;
    };
    const previousRecord=previous&&p.priorArchiveEventId===previous.eventId?await verifiedArchive(previous):null;
    const previousVerified=previous===undefined&&p.priorArchiveEventId===undefined||!!previousRecord;
    const historicRef=priorRecovery.compatibility?.historicReviewLineage?.archive;
    const historicRecord=historicRef?await verifiedArchive(historicRef):previousRecord;
    archiveContext={eventId:uuid(),digest:await hash(priorRecovery),previousVerified,previousRecord,historicRecord};
   }
  }
  const coordination=await authorizeCoordinatedOperation(current,p,{now,reader:coordinationReader,grant});
  const state=structuredClone(current);retainCoordinationProof(state,p,coordination);const a=isChatReport(p.type)?chatReport(state,{...p,projectId,reportId},grant,now,uuid):isGuideReport(p.type)?await guideReport(state,{...p,projectId,reportId},now,grant):isAdapterReport(p.type)?adapterReport(state,{...p,projectId,reportId},now):isStructuredReport(p.type)?structuredReport(state,{...p,projectId,reportId},grant,now,{maintenanceRecovery:coordination?.compatibilityAuthority??maintenanceRecovery,archiveContext,priorPlanArchive,premergeArchive,coordination}):pipelineReport(state,{...p,projectId,reportId},grant,now,uuid,{maintenanceRecovery,coordination});
  if(a.readOnly)return {state:current,readOnly:true,receipt:{accepted:true,duplicate:false,reportId,...a.receipt,...coordination?{coordinationProof:coordination}:{}}};
  if(p.type==="issue.adapter"&&p.op==="lookup"&&p.receipt?.state==="closed"&&p.receipt.stateReason==="completed"&&state.issues?.some(i=>i.id===p.issueId&&i.projectId===projectId&&i.status==="closed")){archiveClosedAgentNotes(state,state.projects.find(x=>x.id===projectId),now);reconsiderDependencies(state,projectId,p.issueId,now,uuid)}
  if((!isChatReport(p.type)||p.type==="workshop.generated")&&!isGuideReport(p.type)&&!isAdapterReport(p.type))refreshPipelineSummary(state,state.projects.find(x=>x.id===projectId),now);
  if(!isChatReport(p.type)||p.type==="workshop.generated")reconcileQuestions(state,state.projects.find(x=>x.id===projectId),now);
  // The same exact accepted candidate Guide event seals the original raw
  // terminal plan once. Never copy that large plan into future root rows.
  // The report receipt, root pointer, and append-only event commit together.
  if(planArchive){
   const root=state.issues.find(i=>i.id===p.issueId&&i.projectId===projectId),practice=root.deliveryPractice;
   a.event.context.originalPlanArchive={version:1,identity:planArchive,runs:structuredClone(practice.runs)};
   root.deliveryPractice={...practice,runs:[],originalPlanArchive:planArchive};
  }
  if(premergeArchive){
   const root=state.issues.find(i=>i.id===p.issueId&&i.projectId===projectId),archive=a.event.context.premergeReleaseArchive;
   const evidenceDigest=await hash({reconciliation:archive.reconciliation,providerProof:archive.providerProof,priorCoordinationRelease:archive.priorCoordinationRelease});
   archive.identity.evidenceDigest=evidenceDigest;root.premergeReleaseArchives.at(-1).evidenceDigest=evidenceDigest;a.receipt.archive=structuredClone(archive.identity);
  }
  if(priorPlanArchive)a.event.context.priorRunArchive={version:1,identity:priorPlanArchive,...priorPlanPayload};
  const eventId=premergeArchive?.identity.eventId??archiveContext?.eventId??planArchive?.eventId??priorPlanArchive?.eventId??uuid();state.events.push({id:eventId,projectId,type:"agent."+p.type,summary:reporterLabel+" reported: "+a.event.summary,createdAt:now,evidenceUrl:"",observedAt:p.observedAt,reporterId,reporterLabel,...a.event.context});
  state.reportReceipts=[...(state.reportReceipts||[]),{reportId,reporterId,digest,eventId,createdAt:now}];state.revision++;
  return {state,receipt:{accepted:true,duplicate:false,reportId,...a.receipt}};
 }
 const p=normalize(payload,grant,now);
 const digest=await hash(p);
 const existing=(current.reportReceipts||[]).find(x=>x.reporterId===reporterId&&x.reportId===p.reportId);
 if(existing){
  if(existing.digest!==digest)throw new APIError("Report ID reused with different content",409);
  return {state:current,receipt:{accepted:true,duplicate:true,reportId:p.reportId,...existing.worker?{worker:existing.worker}:{}}};
 }
 if(!current.projects.some(x=>x.id===p.projectId))throw new APIError("Report outside scope",403);
 const coordination=await authorizeCoordinatedOperation(current,p,{now,reader:coordinationReader,grant});
 const state=structuredClone(current);retainCoordinationProof(state,p,coordination);
 const eventId=uuid();let context={},worker;
 if(p.type==="progress"){
  const streamId=p.workstreamId||"agent:"+reporterId+":"+p.projectId+":"+p.workstreamKey;
  let stream=state.workstreams.find(x=>x.id===streamId);
  if(!stream){
   if(p.workstreamId)throw new APIError("Report outside scope",403);
   stream={id:streamId,projectId:p.projectId,title:p.title,status:"queued",nextStep:"",updatedAt:p.observedAt,evidenceUrl:""};
   state.workstreams.push(stream);
  }else{
   if(stream.orphanRemoval||stream.projectId!==p.projectId||(!p.workstreamId&&stream.reporterId!==reporterId))throw new APIError("Report outside scope",403);
   if(stream.workerRun?.retained)throw new APIError("Use exact worker lifecycle reports while ownership is retained",409);
   if(stream.status==="paused"&&p.status!=="paused")throw new APIError("Paused work requires owner resumption",409);
   if(Date.parse(stream.updatedAt)>Date.parse(p.observedAt))throw new APIError("Report is older than current workstream",409);
  }
  if(p.title&&!p.workstreamId)stream.title=p.title;
  stream.status=p.status;stream.nextStep=p.nextStep;stream.updatedAt=p.observedAt;stream.evidenceUrl=p.evidenceUrl;
  stream.reporterId=reporterId;stream.reporterLabel=reporterLabel;stream.reportSource="agent-report";
  context={entityId:stream.id,title:stream.title,status:stream.status,nextStep:stream.nextStep};
 }
 if(p.type==="worker.lifecycle"){
  const project=state.projects.find(x=>x.id===p.projectId),streamId=p.workstreamId||"agent:"+reporterId+":"+p.projectId+":"+p.workstreamKey;
  const stream=state.workstreams.find(x=>x.id===streamId);
  if(!stream||stream.orphanRemoval||stream.projectId!==project.id||(!p.workstreamId&&stream.reporterId!==reporterId))throw new APIError("Report outside scope",403);
  if(p.op==="start"){const readiness=selectedReadiness(state,project);if(!readiness.ready)throw new APIError(readiness.reason,409)}
  const applied=applyWorkerReport(project,stream,p,{id:reporterId,label:reporterLabel,deliveryPolicyVersion:grant.types.includes("delivery.practice")&&grant.types.includes("delivery.guide")?1:null,deliveryWaveVersion:grant.types.includes("delivery.practice")&&grant.types.includes("delivery.guide")?1:null},now);worker=applied.worker;
  if(applied.readOnly)return {state:current,readOnly:true,receipt:{accepted:true,duplicate:false,reportId:p.reportId,worker}};
  context=applied.context;
  if(p.op==="hold_ready")for(const q of state.questions||[])if(q.projectId===project.id&&q.status==="pending"&&q.scope?.runId===project.worker.runId&&q.scope?.generation===project.worker.generation&&q.scope?.checkpointId===p.checkpointId&&q.reporterId===reporterId){
   q.status="obsolete";q.resolution={reason:"Previously missing hold condition was satisfied before owner response",evidenceUrl:p.evidenceUrl,createdAt:now,authority:"scoped-reporter-observation"};
  }
  refreshPipelineSummary(state,project,now);reconcileQuestions(state,project,now);
 }
 if(p.type==="review.request"){
  context={entityId:"review:"+eventId,title:p.title,status:"pending",nextStep:"Review options"};
  state.reviews.push({id:"review:"+eventId,projectId:p.projectId,title:p.title,description:p.description,status:"pending",options:p.options,decision:null,reporterId,reporterLabel});
 }
 state.events.push({id:eventId,projectId:p.projectId,type:"agent."+p.type,summary:reporterLabel+" reported: "+p.summary,createdAt:now,evidenceUrl:p.evidenceUrl,observedAt:p.observedAt,reporterId,reporterLabel,...context});
 state.reportReceipts=[...(state.reportReceipts||[]),{reportId:p.reportId,reporterId,digest,eventId,createdAt:now,...worker?{worker}:{}}];state.revision++;
 return {state,receipt:{accepted:true,duplicate:false,reportId:p.reportId,...worker?{worker}:{}}};
}
