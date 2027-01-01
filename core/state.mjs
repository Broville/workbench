import {isChatAction,chatAction} from "./workshop-chat.mjs";
import {eligibleOrphan} from "./workstreams.mjs";
import {isGuideAction,guideAction} from "./field-guide.mjs";
import {isAdapterAction,adapterAction} from "./reconciliation.mjs";
import {isStructuredAction,structuredAction,reconcileQuestions} from "./pm-review.mjs";
import {registerSource} from "./projects.mjs";
import {ensureWorkflowTeam} from "./workflow-contract.mjs";
import {boundArtifacts,isWorkshopAction,applyWorkshop} from "./workshop.mjs";
import {isPipelineAction,pipelineAction,refreshPipelineSummary,autoSelect} from "./pipeline.mjs";
import {configureCI} from "./ci-policy.mjs";
import {controlWorker,shelfProject} from "./lifecycle.mjs";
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
export function applyAction(current, action, {now=new Date().toISOString(),uuid=()=>crypto.randomUUID()}={}) {
  fields(action);
  if(!Number.isSafeInteger(action.revision)||action.revision!==current.revision)throw new APIError("Conflict",409,{revision:current.revision});
  const state=structuredClone(current);const p=fields(action.payload);
  let projectId=null,summary="",evidenceUrl="",context={};
  if(isGuideAction(action.type)||isAdapterAction(action.type)){
    const r=isGuideAction(action.type)?guideAction(state,action.type,p,now):adapterAction(state,action.type,p,now);if(r.duplicate)return current;state.events.push({id:uuid(),projectId:r.projectId,type:action.type,summary:r.summary,createdAt:now,evidenceUrl:"",...r.context});state.revision++;return state;
  }
  if(isStructuredAction(action.type)){
    const r=structuredAction(state,action.type,p,now);refreshPipelineSummary(state,state.projects.find(x=>x.id===r.projectId),now);reconcileQuestions(state,state.projects.find(x=>x.id===r.projectId),now);state.events.push({id:uuid(),projectId:r.projectId,type:action.type,summary:r.summary,createdAt:now,evidenceUrl:"",...r.context});state.revision++;return state;
  }
  if(isChatAction(action.type)){const r=chatAction(state,action.type,p,now);if(r.duplicate)return current;state.events.push({id:uuid(),projectId:r.projectId,type:action.type,summary:r.summary,createdAt:now,evidenceUrl:"",...r.context});state.revision++;return state;}
  if(isWorkshopAction(action.type)){
    const r=applyWorkshop(state,action.type,p,now);state.events.push({id:uuid(),projectId:r.projectId,type:action.type,summary:r.summary,createdAt:now,evidenceUrl:"",...r.context});state.revision++;return state;
  }
  if(isPipelineAction(action.type)){
    const result=pipelineAction(state,action.type,p,now,uuid);if(result.duplicate)return current;
    const project=state.projects.find(x=>x.id===p.projectId);refreshPipelineSummary(state,project,now);reconcileQuestions(state,project,now);
    state.events.push({id:uuid(),projectId:p.projectId,type:action.type,summary:result.summary,createdAt:now,evidenceUrl:"",...result.context});state.revision++;return state;
  }
  switch(action.type){
    case "ci.configure":{
      const x=find(state.projects,p.projectId,"Project");projectId=x.id;configureCI(x,p,now);summary="Updated CI runner policy: "+x.name;context={entityId:x.id,title:x.name,status:"reported"};break;
    }
    case "project.create":{
      const x={id:uuid(),name:text(p.name,"name",120,true),description:text(p.description,"description",2000),status:"active",objective:text(p.objective,"objective",1000),sourceUrl:url(p.sourceUrl,"sourceUrl")};
      registerSource(x,p,state.projects,now);ensureWorkflowTeam(x,now);x.queueControl={revision:0,autoImplementation:true,autoOrder:true,autoBatch:true,activeIssueId:null};state.projects.push(x);projectId=x.id;summary="Created project: "+x.name;context={entityId:x.id,title:x.name,status:"created"};break;
    }
    case "project.update":{
      const x=find(state.projects,p.id,"Project");projectId=x.id;
      x.name=text(p.name,"name",120,true);x.description=text(p.description,"description",2000);x.objective=text(p.objective,"objective",1000);x.sourceUrl=url(p.sourceUrl,"sourceUrl");
      registerSource(x,p,state.projects,now);if(p.identity&&x.workflowTeam?.legacyDemo===true)ensureWorkflowTeam(x,now);summary="Updated project: "+x.name;context={entityId:x.id,title:x.name,status:"reported"};break;
    }
    case "project.shelf":
    case "project.unshelf":{
      const x=find(state.projects,p.id,"Project");projectId=x.id;shelfProject(x,action.type==="project.shelf"?"shelf":"unshelf",now,uuid);if(x.queueControl&&action.type==="project.unshelf"){autoSelect(state,x,now);refreshPipelineSummary(state,x,now);}
      summary=x.shelfRequested?"Shelf requested: "+x.name:(x.status==="shelved"?"Shelved: ":"Unshelved or shelf request withdrawn: ")+x.name;
      context={entityId:x.id,title:x.name,status:"reported",worker:x.worker??null};break;
    }
    case "worker.control":{
      const x=find(state.projects,p.projectId,"Project");projectId=x.id;
      const control={...p,evidenceUrl:url(p.evidenceUrl,"evidenceUrl")};controlWorker(x,control,now,uuid);
      evidenceUrl=control.evidenceUrl;summary="Worker "+p.action+" requested: "+x.name;context={entityId:x.id,title:x.name,status:"reported",worker:x.worker};break;
    }
    case "workstream.create":
    case "workstream.update":throw new APIError("Workstreams are pipeline-managed; use Request Issue or exact worker controls",409);
    case "workstream.remove_orphan":{
      const x=find(state.workstreams,p.id,"Workstream");projectId=x.projectId;
      if(Object.keys(p).some(k=>!["id","projectId","title","updatedAt","confirmRemoval"].includes(k))||p.confirmRemoval!==true||p.projectId!==x.projectId||p.title!==x.title||p.updatedAt!==x.updatedAt||!eligibleOrphan(state,x))throw new APIError("Exact unbound owner-created orphan and confirmation required",409);
      x.orphanRemoval={authority:"authenticated-instance-owner",removedAt:now,originalUpdatedAt:x.updatedAt};
      summary="Removed orphaned manual workstream: "+x.title;context={entityId:x.id,title:x.title,status:"removed",nextStep:"Historical record retained",orphanRemoval:x.orphanRemoval};break;
    }
    case "review.create":{
      projectId=project(state,p.projectId);
      if(!Array.isArray(p.options)||p.options.length<2||p.options.length>12)throw new APIError("Provide 2–12 options");
      const set=new Set();const options=p.options.map((o)=>{
        fields(o);const id=text(o.id,"option id",80,true);if(set.has(id))throw new APIError("Duplicate option id");set.add(id);
        return {id,label:text(o.label,"option label",160,true),description:text(o.description,"option description",1000),mediaUrl:url(o.mediaUrl,"mediaUrl",true)};
      });
      const x={id:uuid(),projectId,title:text(p.title,"title",160,true),description:text(p.description,"description",2000),status:"pending",options,decision:null};
      state.reviews.push(x);summary="Review requested: "+x.title;context={entityId:x.id,title:x.title,status:"pending",nextStep:"Review options"};break;
    }
    case "review.decide":{
      const x=find(state.reviews,p.id,"Review");projectId=x.projectId;if(x.mode==="workshop")throw new APIError("Use exact workshop direction and ratings",409);
      if(x.status!=="pending")throw new APIError("Review was already decided",409,{revision:current.revision});
      const option=find(x.options,p.optionId,"Option");const grade=text(p.grade,"grade",3);
      if(!grades.has(grade))throw new APIError("Unsupported grade");
      x.decision={optionId:option.id,grade,notes:text(p.notes,"notes",3000),createdAt:now};x.status="decided";summary="Decision recorded: "+x.title+" → "+option.label;context={entityId:x.id,title:x.title,status:"decided"};break;
    }
    case "capture.create":{
      projectId=project(state,p.projectId,true);const channel=p.channel??"workbench";if(!["workbench","chat","voice"].includes(channel))throw new APIError("Invalid capture channel");
      const sourceId=p.sourceId??uuid();if(typeof sourceId!=="string"||!(/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,99}$/.test(sourceId)))throw new APIError("Invalid capture source ID");
      const scope={projectId:projectId??"unassigned",kind:"capture",sourceId},artifactIds=boundArtifacts(state,p.artifactIds||[],scope),body=text(p.text,"capture",4000,!artifactIds.length);
      const id="note:"+sourceId,prior=state.captures.find(c=>c.id===id);if(prior){if(prior.projectId!==projectId||prior.channel!==channel||prior.text!==body||JSON.stringify(prior.artifactIds)!==JSON.stringify(artifactIds))throw new APIError("Capture source already recorded with different content",409);return current;}
      const x={id,projectId,text:body,channel,sourceId,artifactIds,createdAt:now,updatedAt:now,noteRevision:0,noteStatus:"active"};state.captures.push(x);summary="Saved capture";context={entityId:id,title:"Capture",status:"recorded"};break;
    }
    case "capture.edit":
    case "capture.archive":
    case "capture.restore":
    case "capture.delete":{
      const x=find(state.captures,p.id,"Note"),status=x.noteStatus??"active",revision=x.noteRevision??0;
      const allowed=["id","noteRevision",...(action.type==="capture.edit"?["text"]:action.type==="capture.delete"?["confirmDelete"]:[])];
      if(Object.keys(p).some(k=>!allowed.includes(k))||!Number.isSafeInteger(p.noteRevision)||p.noteRevision!==revision||status==="deleted")throw new APIError("Note changed; reopen its current revision",409);
      projectId=x.projectId??null;
      if(action.type==="capture.edit"){
        if(status!=="active")throw new APIError("Restore the note before editing",409);
        x.text=text(p.text,"note",4000,!(x.artifactIds||[]).length);
      }else if(action.type==="capture.archive"){
        if(status!=="active")throw new APIError("Note is not active",409);
        x.noteStatus="archived";
      }else if(action.type==="capture.restore"){
        if(status!=="archived")throw new APIError("Note is not archived",409);
        x.noteStatus="active";
      }else{
        if(p.confirmDelete!==true)throw new APIError("Confirm deletion of this exact note",409);
        if((x.artifactIds||[]).length||(state.intakes||[]).some(i=>i.source?.channel==="capture"&&i.source.sourceId===x.id))throw new APIError("This note retains source evidence or attachments. Archive it instead.",409);
        x.text="";x.artifactIds=[];x.noteStatus="deleted";x.deletedAt=now;
      }
      x.noteRevision=revision+1;x.updatedAt=now;
      summary={ "capture.edit":"Edited note","capture.archive":"Archived note","capture.restore":"Restored note","capture.delete":"Deleted note (audit identity retained)" }[action.type];
      context={entityId:x.id,title:"Note",status:"recorded",noteRevision:x.noteRevision,noteStatus:x.noteStatus??"active"};break;
    }
    case "event.record":{
      projectId=project(state,p.projectId,true);summary=text(p.summary,"summary",1000,true);evidenceUrl=url(p.evidenceUrl,"evidenceUrl");break;
    }
    default:throw new APIError("Unsupported action");
  }
  reconcileQuestions(state,state.projects.find(x=>x.id===projectId),now);
  const type=action.type==="event.record"?"reported."+text(p.type,"type",80,true):action.type;
  state.events.push({id:uuid(),projectId,type,summary,createdAt:now,evidenceUrl,...context});
  state.revision++;
  return state;
}
export function demoState(){
  const state=emptyState(), now=new Date().toISOString();
  state.projects=[{id:"atlas",workflowTeam:{version:1,id:"team:atlas",legacyDemo:true},name:"Atlas",description:"Fictional demo: trail map editor",status:"active",objective:"Ship an accessible map style",sourceUrl:"https://example.com/project"},{id:"forge",workflowTeam:{version:1,id:"team:forge",legacyDemo:true},name:"Forge",description:"Fictional demo: build helper",status:"waiting",objective:"Validate export on another machine",sourceUrl:""}];
  state.workstreams=[{id:"map",projectId:"atlas",title:"Map rendering",status:"running",nextStep:"Check labels on small screens",updatedAt:now,evidenceUrl:""},{id:"export",projectId:"forge",title:"Export format",status:"waiting",nextStep:"Review sample output",updatedAt:now,evidenceUrl:""}];
  state.reviews=[{id:"style",projectId:"atlas",title:"Choose map styling",description:"Fictional sample: compare contrast and legibility, then record a preference.",status:"pending",options:[{id:"a",label:"A — Paper",description:"High contrast and warm background",mediaUrl:"/assets/paper.svg"},{id:"b",label:"B — Night",description:"Muted palette and luminous paths",mediaUrl:"/assets/night.svg"}],decision:null}];
  state.captures=[{id:"idea",projectId:null,text:"Try a shorter onboarding flow",createdAt:now}];
  state.events=[{id:"demo1",projectId:"atlas",type:"sample",summary:"Fictional review fixture loaded",createdAt:now,evidenceUrl:""}];return state;
}
