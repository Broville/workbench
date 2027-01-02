// Exact agent work context. Historical source text/evidence is never rewritten.
import {APIError} from './state.mjs';
import {leaseFresh} from './lifecycle.mjs';
const fail=(s,status=409)=>{throw new APIError(s,status)};
const id=x=>typeof x==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,159}$/.test(x);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const member=x=>exact(x,['issueId','externalId'])&&id(x.issueId)&&typeof x.externalId==='string'&&/^[1-9][0-9]{0,19}$/.test(x.externalId);
export function validNoteScope(x){return x?.kind==='issue'&&exact(x,['kind','issueId','externalId'])&&member({issueId:x.issueId,externalId:x.externalId})||x?.kind==='batch'&&exact(x,['kind','batchId','members'])&&id(x.batchId)&&Array.isArray(x.members)&&x.members.length>=2&&x.members.length<=5&&x.members.every(member)&&new Set(x.members.map(m=>m.issueId)).size===x.members.length&&new Set(x.members.map(m=>m.externalId)).size===x.members.length;}
const members=s=>s.kind==='issue'?[{issueId:s.issueId,externalId:s.externalId}]:s.members;
const linked=(state,project,m)=>state.issues?.find(i=>i.id===m.issueId&&i.projectId===project.id&&i.external?.provider==='github'&&i.external.repositoryId===project.identity?.externalId&&i.external.externalId===m.externalId&&i.target?.sourceUrl===project.sourceUrl&&i.target?.identity?.externalId===project.identity?.externalId&&i.approval?.draftRevision===i.draftRevision);
export function requireAgentNoteScope(state,project,scope,principal,now,{historical=false}={}){
 if(!validNoteScope(scope))fail('Exact issue or batch note scope is required',400);
 if(project.identity?.provider!=='github')fail('Agent notes require an exact GitHub issue');
 const ids=members(scope),issues=ids.map(m=>linked(state,project,m));if(issues.some(i=>!i))fail('Note issue or batch identity is not verified in this project');
 const normalized=scope.kind==='issue'?{kind:'issue',issueId:scope.issueId,externalId:scope.externalId}:{kind:'batch',batchId:scope.batchId,members:scope.members.map(m=>({issueId:m.issueId,externalId:m.externalId}))};
 if(historical)return normalized;
 const q=project.queueControl,w=project.worker;if(project.status==='shelved'||project.shelfRequested||!w||w.reporterId!==principal||w.taskId!==q?.activeIssueId||w.phase!=='running'||!leaseFresh(w,now))fail('Current exact agent worker lease is required');
 if(issues.some(i=>i.status!=='open'||i.external.state!=='open'||i.retirement))fail('Issue is not active for notes');
 if(scope.kind==='issue'){if(![q.activeIssueId,...(q.activeBatch?.issueIds??[])].includes(scope.issueId))fail('Issue is outside exact active worker scope');}
 else{const batch=q.activeBatch;if(!batch||batch.id!==scope.batchId||batch.rootIssueId!==w.taskId||JSON.stringify(batch.issueIds)!==JSON.stringify(ids.map(m=>m.issueId)))fail('Batch note requires exact selected batch members');}
 return normalized;
}
export function sameNoteScope(a,b){return validNoteScope(a)&&validNoteScope(b)&&a.kind===b.kind&&(a.kind==='issue'?a.issueId===b.issueId&&a.externalId===b.externalId:a.batchId===b.batchId&&a.members.length===b.members.length&&a.members.every((m,n)=>m.issueId===b.members[n].issueId&&m.externalId===b.members[n].externalId));}
export function archiveClosedAgentNotes(state,project,now){
 if(!project)return;
 for(const note of state.captures??[]){if(note.projectId!==project.id||(note.noteStatus??'active')!=='active'||!validNoteScope(note.scope))continue;
  if(members(note.scope).every(m=>{const i=linked(state,project,m);return i?.status==='closed'&&i.external.state==='closed'&&i.external.stateReason==='completed';})){
    note.noteStatus='archived';note.noteArchivedAt=now;note.noteArchiveReason='verified-provider-closure';note.noteRevision=(note.noteRevision??0)+1;note.updatedAt=now;
  }
 }
}
