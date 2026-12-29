import {isGuideAction,guideAction} from "./field-guide.mjs";
import {isAdapterAction,adapterAction} from "./reconciliation.mjs";
import {isStructuredAction,structuredAction} from "./pm-review.mjs";
import {registerSource} from "./projects.mjs";
import {isWorkshopAction,applyWorkshop} from "./workshop.mjs";
import {isPipelineAction,pipelineAction,refreshPipelineSummary,autoSelect} from "./pipeline.mjs";
import {controlWorker,shelfProject} from "./lifecycle.mjs";
const statuses = new Set(["queued","running","waiting","blocked","verified","paused"]);
const grades = new Set(["","A++","A+","A","A-","B+","B","B-","C+","C","C-","D","F"]);
export class APIError extends Error {
  constructor(message,status=400,details={}) { super(message); this.status=status; this.details=details; }
}
export function emptyState() { return {schemaVersion:1,revision:0,projects:[],workstreams:[],reviews:[],captures:[],events:[]}; }
const text = (v,name,max=1000,required=false) => {
  if (v === undefined || v === null) v = "";
  if(typeof v !== "string" || v.length > max || (required && !v.trim())) throw new APIError("Invalid " + name);
  return v.trim();
};
const url = (v,name,media=false) => {
  const s=text(v,name,2048);
  if(!s) return "";
  if(media && /^\/assets\/[a-z0-9_./-]+$/i.test(s) && !s.includes("..")) return s;
  let u; try {u=new URL(s);} catch {throw new APIError("Invalid " + name);}
  if(u.protocol !== "https:" || u.username || u.password) throw new APIError(name+" must use HTTPS");
  return u.href;
};
const find = (list,id,name) => {const x=list.find(x=>x.id===id); if(!x) throw new APIError(name+" not found",404); return x;};
const project = (state,id,optional=false) => {if(optional&&(id===null||id===undefined||id==="")) return null; return find(state.projects,id,"Project").id;};
const fields=(o)=>{if(!o||typeof o!=="object"||Array.isArray(o))throw new APIError("Invalid payload");return o;};
// Accept a Pages reader URL only for the explicitly configured installation.
// Both version and opaque object ETag are required; never fetch or forward credentials.
export function pinnedReviewUrl(value,origin){
  const raw=text(value,"review link",2048);if(!raw)return "";
  let u,base;try{u=new URL(raw);base=new URL(origin);}catch{throw new APIError("Configure a Pages origin and supply a pinned reader link");}
  const params=u.searchParams,version=params.get("version"),etag=params.get("etag");
  if(base.protocol!=="https:"||base.username||base.password||base.pathname!=="/"||base.search||base.hash||
    u.origin!==base.origin||u.username||u.password||u.hash||!/^\/view\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(u.pathname)||u.pathname.length>106||
    [...params.keys()].length!==2||params.getAll("version").length!==1||params.getAll("etag").length!==1||
    !version||!Number.isFinite(Date.parse(version))||new Date(version).toISOString()!==version||
    !etag||!/^[-a-z0-9]{1,128}$/i.test(etag))throw new APIError("Use a Pages reader link pinned to an exact version and ETag");
  return u.origin+u.pathname+"?"+new URLSearchParams({version,etag});
}
export function recordDecisionReceipt(review,p,{now,actor,source="owner"}){
  if(review.mode==="workshop"||review.status!=="decided"||!review.decision)throw new APIError("Record a preference first",409);
  if(p.optionId!==review.decision.optionId||p.decidedAt!==review.decision.createdAt)throw new APIError("Receipt does not match the recorded decision",409);
  if(!["acknowledged","handled"].includes(p.stage))throw new APIError("Invalid receipt stage");
  const receipts=review.receipts||{};
  if(receipts[p.stage])throw new APIError("Receipt already recorded",409);
  if(p.stage==="handled"&&!receipts.acknowledged)throw new APIError("Acknowledgment must be recorded first",409);
  const note=text(p.note,"receipt note",1000,true),evidenceUrl=url(p.evidenceUrl,"evidenceUrl");
  if(source==="reporter"&&p.stage==="handled"&&!evidenceUrl)throw new APIError("Handled reports require evidence");
  if(source==="reporter"&&receipts.acknowledged&&(receipts.acknowledged.source!=="reporter"||receipts.acknowledged.actor!==actor))throw new APIError("Receipt outside scope",403);
  review.receipts={...receipts,[p.stage]:{at:now,actor,source,note,evidenceUrl}};
}
export function applyAction(current, action, {now=new Date().toISOString(),uuid=()=>crypto.randomUUID(),pagesOrigin}={}) {
  fields(action);
  if(!Number.isSafeInteger(action.revision)||action.revision!==current.revision)throw new APIError("Conflict",409,{revision:current.revision});
  const state=structuredClone(current);const p=fields(action.payload);
  let projectId=null,summary="",evidenceUrl="",context={};
  if(isGuideAction(action.type)||isAdapterAction(action.type)){
    const r=isGuideAction(action.type)?guideAction(state,action.type,p,now):adapterAction(state,action.type,p,now);state.events.push({id:uuid(),projectId:r.projectId,type:action.type,summary:r.summary,createdAt:now,evidenceUrl:"",...r.context});state.revision++;return state;
  }
  if(isStructuredAction(action.type)){
    const r=structuredAction(state,action.type,p,now);refreshPipelineSummary(state,state.projects.find(x=>x.id===r.projectId));state.events.push({id:uuid(),projectId:r.projectId,type:action.type,summary:r.summary,createdAt:now,evidenceUrl:"",...r.context});state.revision++;return state;
  }
  if(isWorkshopAction(action.type)){
    const r=applyWorkshop(state,action.type,p,now);state.events.push({id:uuid(),projectId:r.projectId,type:action.type,summary:r.summary,createdAt:now,evidenceUrl:"",...r.context});state.revision++;return state;
  }
  if(isPipelineAction(action.type)){
    const result=pipelineAction(state,action.type,p,now,uuid);if(result.duplicate)return current;
    const project=state.projects.find(x=>x.id===p.projectId);refreshPipelineSummary(state,project);
    state.events.push({id:uuid(),projectId:p.projectId,type:action.type,summary:result.summary,createdAt:now,evidenceUrl:"",...result.context});state.revision++;return state;
  }
  switch(action.type){
    case "project.create":{
      const x={id:uuid(),name:text(p.name,"name",120,true),description:text(p.description,"description",2000),status:"active",objective:text(p.objective,"objective",1000),sourceUrl:url(p.sourceUrl,"sourceUrl")};
      registerSource(x,p,state.projects,now);state.projects.push(x);projectId=x.id;summary="Created project: "+x.name;context={entityId:x.id,title:x.name,status:"created"};break;
    }
    case "project.update":{
      const x=find(state.projects,p.id,"Project");projectId=x.id;
      x.name=text(p.name,"name",120,true);x.description=text(p.description,"description",2000);x.objective=text(p.objective,"objective",1000);x.sourceUrl=url(p.sourceUrl,"sourceUrl");
      registerSource(x,p,state.projects,now);summary="Updated project: "+x.name;context={entityId:x.id,title:x.name,status:"reported"};break;
    }
    case "project.shelf":
    case "project.unshelf":{
      const x=find(state.projects,p.id,"Project");projectId=x.id;shelfProject(x,action.type==="project.shelf"?"shelf":"unshelf",now,uuid);if(x.queueControl&&action.type==="project.unshelf"){autoSelect(state,x,now);refreshPipelineSummary(state,x);}
      summary=x.shelfRequested?"Shelf requested: "+x.name:(x.status==="shelved"?"Shelved: ":"Unshelved or shelf request withdrawn: ")+x.name;
      context={entityId:x.id,title:x.name,status:"reported",worker:x.worker??null};break;
    }
    case "worker.control":{
      const x=find(state.projects,p.projectId,"Project");projectId=x.id;
      const control={...p,evidenceUrl:url(p.evidenceUrl,"evidenceUrl")};controlWorker(x,control,now,uuid);
      evidenceUrl=control.evidenceUrl;summary="Worker "+p.action+" requested: "+x.name;context={entityId:x.id,title:x.name,status:"reported",worker:x.worker};break;
    }
    case "project.nextAction":{
      const x=find(state.projects,p.id,"Project");projectId=x.id;
      x.nextAction=text(p.nextAction,"next action",1000);x.nextActionAt=now;
      summary=x.nextAction?"Next action: "+x.nextAction:"Cleared next action";
      context={entityId:x.id,title:x.name,status:"reported",nextStep:x.nextAction};break;
    }
    case "workstream.create":{
      projectId=project(state,p.projectId);const x={id:uuid(),projectId,title:text(p.title,"title",160,true),status:"queued",nextStep:text(p.nextStep,"nextStep"),updatedAt:now,evidenceUrl:""};
      state.workstreams.push(x);summary="Queued: "+x.title;context={entityId:x.id,title:x.title,status:x.status,nextStep:x.nextStep};break;
    }
    case "workstream.update":{
      const x=find(state.workstreams,p.id,"Workstream");projectId=x.projectId;
      if(x.workerRun?.retained)throw new APIError("Use exact worker controls while task ownership is retained",409);
      if(!statuses.has(p.status))throw new APIError("Invalid status");
      x.status=p.status;x.nextStep=text(p.nextStep,"nextStep");x.evidenceUrl=url(p.evidenceUrl,"evidenceUrl");x.updatedAt=now; x.reportSource="owner-report";
      evidenceUrl=x.evidenceUrl;summary=x.title+": "+x.status;context={entityId:x.id,title:x.title,status:x.status,nextStep:x.nextStep};break;
    }
    case "review.create":{
      projectId=project(state,p.projectId);
      if(!Array.isArray(p.options)||p.options.length<2||p.options.length>12)throw new APIError("Provide 2–12 options");
      const set=new Set();const options=p.options.map((o)=>{
        fields(o);const id=text(o.id,"option id",80,true);if(set.has(id))throw new APIError("Duplicate option id");set.add(id);
        return {id,label:text(o.label,"option label",160,true),description:text(o.description,"option description",1000),mediaUrl:url(o.mediaUrl,"mediaUrl",true)};
      });
      const x={id:uuid(),projectId,title:text(p.title,"title",160,true),description:text(p.description,"description",2000),status:"pending",options,decision:null,reviewUrl:pinnedReviewUrl(p.reviewUrl,pagesOrigin)};
      state.reviews.push(x);summary="Review requested: "+x.title;context={entityId:x.id,title:x.title,status:"pending",nextStep:"Review options"};break;
    }
    case "review.decide":{
      const x=find(state.reviews,p.id,"Review");projectId=x.projectId;if(x.mode==="workshop")throw new APIError("Use exact workshop direction and ratings",409);
      if(x.status!=="pending")throw new APIError("Review was already decided",409,{revision:current.revision});
      const option=find(x.options,p.optionId,"Option");const grade=text(p.grade,"grade",3);
      if(!grades.has(grade))throw new APIError("Unsupported grade");
      x.decision={optionId:option.id,grade,notes:text(p.notes,"notes",3000),createdAt:now};x.status="decided";summary="Decision recorded: "+x.title+" → "+option.label;context={entityId:x.id,title:x.title,status:"decided"};break;
    }
    case "review.pin":{
      const x=find(state.reviews,p.id,"Review");projectId=x.projectId;
      if(x.mode==="workshop"||x.status!=="pending")throw new APIError("Only pending preference reviews can be pinned",409);
      x.reviewUrl=pinnedReviewUrl(p.reviewUrl,pagesOrigin);
      summary=x.reviewUrl?"Pinned exact review version":"Removed review version link";
      context={entityId:x.id,title:x.title,status:"pending"};break;
    }
    case "review.receipt":{
      const x=find(state.reviews,p.id,"Review");projectId=x.projectId;
      recordDecisionReceipt(x,p,{now,actor:"Owner"});
      summary="Owner attested "+p.stage+": "+x.title;
      evidenceUrl=x.receipts[p.stage].evidenceUrl;
      context={entityId:x.id,title:x.title,status:p.stage};break;
    }
    case "capture.create":{
      projectId=project(state,p.projectId,true);const x={id:uuid(),projectId,text:text(p.text,"capture",4000,true),createdAt:now};state.captures.push(x);summary="Captured an idea";break;
    }
    case "event.record":{
      projectId=project(state,p.projectId,true);summary=text(p.summary,"summary",1000,true);evidenceUrl=url(p.evidenceUrl,"evidenceUrl");break;
    }
    default:throw new APIError("Unsupported action");
  }
  const type=action.type==="event.record"?"reported."+text(p.type,"type",80,true):action.type;
  state.events.push({id:uuid(),projectId,type,summary,createdAt:now,evidenceUrl,...context});
  state.revision++;
  return state;
}
export function demoState(){
  const state=emptyState(), now=new Date().toISOString();
  state.projects=[{id:"atlas",name:"Atlas",description:"Fictional demo: trail map editor",status:"active",objective:"Ship an accessible map style",sourceUrl:"https://example.com/project"},{id:"forge",name:"Forge",description:"Fictional demo: build helper",status:"waiting",objective:"Validate export on another machine",sourceUrl:""}];
  state.workstreams=[{id:"map",projectId:"atlas",title:"Map rendering",status:"running",nextStep:"Check labels on small screens",updatedAt:now,evidenceUrl:""},{id:"export",projectId:"forge",title:"Export format",status:"waiting",nextStep:"Review sample output",updatedAt:now,evidenceUrl:""}];
  state.reviews=[{id:"style",projectId:"atlas",title:"Choose map styling",description:"Fictional sample: compare contrast and legibility, then record a preference.",status:"pending",options:[{id:"a",label:"A — Paper",description:"High contrast and warm background",mediaUrl:"/assets/paper.svg"},{id:"b",label:"B — Night",description:"Muted palette and luminous paths",mediaUrl:"/assets/night.svg"}],decision:null}];
  state.captures=[{id:"idea",projectId:null,text:"Try a shorter onboarding flow",createdAt:now}];
  state.events=[{id:"demo1",projectId:"atlas",type:"sample",summary:"Fictional review fixture loaded",createdAt:now,evidenceUrl:""}];return state;
}
