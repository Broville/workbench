// Exact prerequisite identities, never inferred from title, reported progress,
// a merge, or an unqualified provider close. Records are read internally;
// foreign issue bodies and approval evidence are not returned by scoped routes.
import {APIError} from './state.mjs';
const fail=m=>{throw new APIError(m,409)};
const token=v=>typeof v==='string'&&/^[a-z0-9][a-z0-9._:-]{0,99}$/i.test(v);
const refKeys=['projectId','issueId','draftRevision','repositoryId','externalId'];
const valid=r=>r&&typeof r==='object'&&!Array.isArray(r)&&Object.keys(r).length===refKeys.length&&refKeys.every(k=>Object.hasOwn(r,k))&&[r.projectId,r.issueId,r.repositoryId,r.externalId].every(token)&&Number.isSafeInteger(r.draftRevision)&&r.draftRevision>0;
export function exactPrerequisite(s,r){
 if(!valid(r))return null;
 const i=(s.issues||[]).find(i=>i.id===r.issueId&&i.projectId===r.projectId),p=(s.projects||[]).find(p=>p.id===r.projectId);
 if(!i||!p||i.draftRevision!==r.draftRevision||i.approval?.draftRevision!==r.draftRevision||i.approval?.authority!=='authenticated-instance-owner'||i.approval.title!==i.title||i.approval.body!==i.body||JSON.stringify(i.approval.target)!==JSON.stringify(i.target)||i.external?.externalId!==r.externalId||i.external?.repositoryId!==r.repositoryId||p.identity?.externalId!==r.repositoryId||i.target?.sourceUrl!==p.sourceUrl||i.target?.identity?.externalId!==r.repositoryId)return null;
 return i;
}
const complete=i=>i.status==='closed'&&i.external?.state==='closed'&&i.external?.stateReason==='completed'&&!!i.external?.receipt?.observedAt&&!!i.external?.receipt?.evidenceUrl;
export function dependencyReadiness(s,i){
 const refs=i.dependencies??[];if(!Array.isArray(refs)||refs.length>20)return {ready:false,reason:'Invalid prerequisite records; reconcile exact identity'};
 for(const r of refs){const prior=exactPrerequisite(s,r);if(!prior)return {ready:false,reason:'Unknown or changed exact prerequisite '+(r?.issueId??'identity')};if(!complete(prior))return {ready:false,reason:'Waiting for verified completion of '+r.projectId+' / '+r.issueId}}
 return {ready:true};
}
export function validateDependencies(s,i,refs){
 if(!Array.isArray(refs)||refs.length>20||refs.some(r=>!valid(r))||new Set(refs.map(r=>r.projectId+':'+r.issueId)).size!==refs.length)fail('Exact bounded unique prerequisite identities required');
 const seen=new Set(),visiting=new Set([i.projectId+':'+i.id]);let n=0;
 const visit=r=>{const k=r.projectId+':'+r.issueId;if(visiting.has(k))fail('Cyclic or self prerequisite');if(seen.has(k))return;if(++n>100)fail('Prerequisite graph exceeds bounded verification');const j=exactPrerequisite(s,r);if(!j)fail('Unknown or changed exact prerequisite identity');visiting.add(k);for(const nested of j.dependencies??[])visit(nested);visiting.delete(k);seen.add(k)};
 refs.forEach(visit);return structuredClone(refs);
}
export function selectedReadiness(s,p){const ids=p.queueControl?.activeBatch?.issueIds??[p.queueControl?.activeIssueId];for(const id of ids){const i=(s.issues||[]).find(i=>i.id===id&&i.projectId===p.id);if(i){const r=dependencyReadiness(s,i);if(!r.ready)return r}}return {ready:true}}
