import {isGuideReport,guideReport} from "./field-guide.mjs";
import {isAdapterReport,adapterReport} from "./reconciliation.mjs";
import {isStructuredReport,structuredReport} from "./pm-review.mjs";
import {APIError,recordDecisionReceipt} from "./state.mjs";
import {isPipelineReport,pipelineReport,refreshPipelineSummary} from "./pipeline.mjs";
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
 const extra=type==="progress"?["workstreamId","workstreamKey","title","status","nextStep"]:type==="review.request"?["title","description","options"]:type==="decision.receipt"?["reviewId","optionId","decidedAt","stage"]:type==="worker.lifecycle"?["workstreamId","workstreamKey","op","taskId","runId","generation","seq","checkpointId","controlId","holdReason","resumeCondition"]:[];
 if(!["progress","event","review.request","worker.lifecycle","decision.receipt"].includes(type))throw new APIError("Unsupported report type");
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
  if(p.op==="hold"){x.holdReason=plain(p.holdReason,"holdReason",300);x.resumeCondition=plain(p.resumeCondition,"resumeCondition",300);}
 }
 if(type==="decision.receipt"){
  x.reviewId=plain(p.reviewId,"reviewId",240);x.optionId=plain(p.optionId,"optionId",80);
  x.decidedAt=plain(p.decidedAt,"decidedAt",40);x.stage=plain(p.stage,"stage",20);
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
export async function applyReport(current,payload,grant,{now=new Date().toISOString(),uuid=()=>crypto.randomUUID()}={}){
 if(!grant||!Array.isArray(grant.projects)||!Array.isArray(grant.types)||!Array.isArray(grant.workstreams))throw new APIError("Reporter not configured",403);
 const reporterId=id(grant.id,"reporter id"),reporterLabel=plain(grant.label,"reporter label",80);
 if(isPipelineReport(payload?.type)||isStructuredReport(payload?.type)||isGuideReport(payload?.type)||isAdapterReport(payload?.type)){
  const p=obj(payload),reportId=id(p.reportId,"reportId"),projectId=id(p.projectId,"projectId");
  if(!grant.projects.includes(projectId)||!grant.types.includes(p.type))throw new APIError("Report outside scope",403);
  const digest=await hash(p),prior=(current.reportReceipts||[]).find(r=>r.reporterId===reporterId&&r.reportId===reportId);
  if(prior){if(prior.digest!==digest)throw new APIError("Report ID reused with different content",409);return {state:current,receipt:{accepted:true,duplicate:true,reportId,createPermit:false}}}
  if(isGuideReport(p.type)||isAdapterReport(p.type))normalizeWhen(p.observedAt,now);
  const state=structuredClone(current),a=isGuideReport(p.type)?await guideReport(state,{...p,projectId,reportId},now):isAdapterReport(p.type)?adapterReport(state,{...p,projectId,reportId},now):isStructuredReport(p.type)?structuredReport(state,{...p,projectId,reportId},grant,now):pipelineReport(state,{...p,projectId,reportId},grant,now,uuid);
  if(a.readOnly)return {state:current,readOnly:true,receipt:{accepted:true,duplicate:false,reportId,...a.receipt}};
  if(!isGuideReport(p.type)&&!isAdapterReport(p.type))refreshPipelineSummary(state,state.projects.find(x=>x.id===projectId));
  const eventId=uuid();state.events.push({id:eventId,projectId,type:"agent."+p.type,summary:reporterLabel+" reported: "+a.event.summary,createdAt:now,evidenceUrl:"",observedAt:p.observedAt,reporterId,reporterLabel,...a.event.context});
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
 const state=structuredClone(current);
 const eventId=uuid();let context={},worker;
 if(p.type==="progress"){
  const streamId=p.workstreamId||"agent:"+reporterId+":"+p.projectId+":"+p.workstreamKey;
  let stream=state.workstreams.find(x=>x.id===streamId);
  if(!stream){
   if(p.workstreamId)throw new APIError("Report outside scope",403);
   stream={id:streamId,projectId:p.projectId,title:p.title,status:"queued",nextStep:"",updatedAt:p.observedAt,evidenceUrl:""};
   state.workstreams.push(stream);
  }else{
   if(stream.projectId!==p.projectId||(!p.workstreamId&&stream.reporterId!==reporterId))throw new APIError("Report outside scope",403);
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
  if(!stream||stream.projectId!==project.id||(!p.workstreamId&&stream.reporterId!==reporterId))throw new APIError("Report outside scope",403);
  const applied=applyWorkerReport(project,stream,p,{id:reporterId,label:reporterLabel},now);worker=applied.worker;
  if(applied.readOnly)return {state:current,readOnly:true,receipt:{accepted:true,duplicate:false,reportId:p.reportId,worker}};
  context=applied.context;
 }
 if(p.type==="decision.receipt"){
  const review=state.reviews.find(r=>r.id===p.reviewId&&r.projectId===p.projectId&&r.reporterId===reporterId);
  if(!review)throw new APIError("Receipt outside scope",403);
  recordDecisionReceipt(review,{...p,note:p.summary},{now,source:"reporter",actor:reporterId});
  context={entityId:review.id,title:review.title,status:p.stage};
 }
 if(p.type==="review.request"){
  context={entityId:"review:"+eventId,title:p.title,status:"pending",nextStep:"Review options"};
  state.reviews.push({id:"review:"+eventId,projectId:p.projectId,title:p.title,description:p.description,status:"pending",options:p.options,decision:null,reporterId,reporterLabel});
 }
 state.events.push({id:eventId,projectId:p.projectId,type:"agent."+p.type,summary:reporterLabel+" reported: "+p.summary,createdAt:now,evidenceUrl:p.evidenceUrl,observedAt:p.observedAt,reporterId,reporterLabel,...context});
 state.reportReceipts=[...(state.reportReceipts||[]),{reportId:p.reportId,reporterId,digest,eventId,createdAt:now,...worker?{worker}:{}}];state.revision++;
 return {state,receipt:{accepted:true,duplicate:false,reportId:p.reportId,...worker?{worker}:{}}};
}
