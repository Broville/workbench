import {batchAvailability} from "./pipeline.mjs";
import {effectiveCIPolicy} from "./ci-policy.mjs";
import {applyAction,APIError} from './state.mjs';
import {actionKey} from '../web/action-keys.mjs';
import {approvalActionDigest} from '../web/action-reconcile.mjs';
const stable=x=>Array.isArray(x)?x.map(stable):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,stable(x[k])])):x;
async function digest(x){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(stable(x))))),v=>v.toString(16).padStart(2,'0')).join('')}
const src=p=>p?{id:p.id,identity:p.identity,sourceUrl:p.sourceUrl,shelved:p.status==='shelved',shelfRequested:p.shelfRequested??false}:null;
const worker=w=>w?{taskId:w.taskId,runId:w.runId,generation:w.generation,phase:w.phase,control:w.control,checkpoint:w.checkpoint,terminal:w.terminal}:null;
const issueTarget=i=>i?{id:i.id,projectId:i.projectId,target:i.target,draftRevision:i.draftRevision,title:i.title,body:i.body,ownerSummary:i.ownerSummary,status:i.status,approval:i.approval,feedback:i.feedback,adoption:i.adoption,pm:i.pm,retirement:i.retirement,manualRecovery:i.manualRecovery,external:i.external?{...i.external,receipt:{...i.external.receipt,observedAt:null}}:null,batchRootId:i.batchRootId,plannedBatchId:i.plannedBatchId}:null;
function records(s){
 const out={create:true,unassigned:true};
 for(const p of s.projects||[]){
  const id=p.id;out['project-source:'+id]=src(p);
  out['project-edit:'+id]={source:src(p),name:p.name,description:p.description,objective:p.objective,sourceReceipt:p.sourceReceipt};
  out['project-life:'+id]={source:src(p),worker:worker(p.worker),activeIssueId:p.queueControl?.activeIssueId};
  out['queue:'+id]={source:src(p),worker:worker(p.worker),revision:p.queueControl?.revision??0,activeBatch:p.queueControl?.activeBatch,plannedBatches:p.queueControl?.plannedBatches,batchAvailability:batchAvailability(s,p),batchTargets:(s.issues||[]).filter(i=>i.projectId===id&&(i.queued||i.id===p.queueControl?.activeIssueId)).map(issueTarget)};
  out['ci:'+id]={source:src(p),policy:effectiveCIPolicy(p)};
  out['guide:'+id]={source:src(p),guide:p.guide,guideLink:p.guideLink};
  out['adapter:'+id]={source:src(p),config:p.adapter?{kinds:p.adapter.kinds,intervalMinutes:p.adapter.intervalMinutes,deploymentEnvironments:p.adapter.deploymentEnvironments}:null};
 }
 for(const i of (s.issues||[]).filter(i=>i.status!=="purged")){out['issue:'+i.id]={target:issueTarget(i),source:src(s.projects.find(p=>p.id===i.projectId))};const p=s.projects.find(p=>p.id===i.projectId);out['retirement:'+i.id]={target:issueTarget(i),source:src(p),queue:p?.queueControl,worker:worker(p?.worker)};out["supersession:"+i.id]={target:issueTarget(i),source:src(p),queue:p?.queueControl,worker:worker(p?.worker),attempt:i.attempt,lookup:i.supersessionLookup,decision:i.supersession,selected:i.selection,workflow:i.workflowCoordination,practice:i.deliveryPractice,stream:(s.workstreams||[]).find(w=>w.id==="issue:"+i.id&&w.projectId===i.projectId)?.workerRun}}
 for(const r of s.pmReviews||[]){const p=s.projects.find(p=>p.id===r.projectId),i=s.issues?.find(i=>i.id===r.issueId);out['pm:'+r.id]={review:r,target:issueTarget(i),source:src(p),...r.candidateType==="evidence_only"?{worker:worker(p?.worker)}:{},batch:p?.queueControl?.activeBatch,members:r.batchIssues?.map(m=>issueTarget(s.issues?.find(i=>i.id===m.issueId)))}}
 for(const w of s.workshopSessions||[])out["workshop:"+w.id]={session:w,source:src(s.projects.find(p=>p.id===w.projectId))};
 for(const c of s.captures||[])out['capture:'+c.id]=c;
 for(const r of s.reviews||[])out['review:'+r.id]=r;
 for(const r of s.questions||[]){const p=s.projects.find(p=>p.id===r.projectId);out['question:'+r.id]=r.scope?{review:r,target:issueTarget(s.issues?.find(i=>i.id===r.scope.issueId)),source:src(p),worker:worker(p?.worker),batch:p?.queueControl?.activeBatch}:r;}
 for(const w of (s.workstreams||[]).filter(w=>!w.orphanRemoval))out['workstream:'+w.id]={id:w.id,projectId:w.projectId,title:w.title,status:w.status,updatedAt:w.updatedAt,nextStep:w.nextStep,evidenceUrl:w.evidenceUrl,worker:worker(w.workerRun)};
 return out;
}
export async function actionGuards(s){const x=records(s);return Object.fromEntries(await Promise.all(Object.entries(x).map(async([k,v])=>[k,await digest(v)])))}
export async function guardedAction(current,action,opts){
 if(/^(capture\.|workshop\.)/.test(action.type)||(["intake.request","intake.agree"].includes(action.type)&&["capture","workshop"].includes(action.payload?.channel)&&!(action.type==="intake.request"&&current.intakes?.some(i=>i.id===action.payload.channel+":"+action.payload.sourceId&&i.projectId===action.payload.projectId&&i.agreement?.status==="agreed"))))throw new APIError("Standalone Workshop and owner Notes are retired; use Request Issue",409);
 const {guardToken,actionId}=action;
 if(guardToken===undefined&&actionId===undefined)return applyAction(current,action,opts);
 if(typeof actionId!=='string'||!/^[a-f0-9-]{36}$/i.test(actionId)||typeof guardToken!=='string'||!/^[a-f0-9]{64}$/.test(guardToken)||!Number.isSafeInteger(action.revision)||action.revision>current.revision)throw new APIError('Invalid exact action precondition',409);
 const id='client:'+actionId.toLowerCase(),hash=await approvalActionDigest(action),prior=current.events?.find(e=>e.id===id);
 if(prior){if(prior.actionDigest!==hash)throw new APIError('Action identity reused with changed content',409);return current}
 const all=records(current),key=actionKey(action.type,action.payload,all);
 if(!key||all[key]===undefined||await digest(all[key])!==guardToken)throw new APIError('Target changed; review its current exact scope before confirming',409,{revision:current.revision});
 const next=applyAction(current,{revision:current.revision,type:action.type,payload:action.payload},opts);
 if(next!==current){const ev=next.events.at(-1);ev.id=id;ev.actionDigest=hash;ev.actionRevision=next.revision;}
 return next;
}
