// Owner-only disposition for an approved request that never acquired an
// external issue. Absence is a fresh observation, never proof a write failed.
import {APIError} from './state.mjs';
const fail=m=>{throw new APIError(m,409)};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const fresh=(at,now)=>typeof at==='string'&&at.endsWith('Z')&&Number.isFinite(Date.parse(at))&&Math.abs(Date.parse(now)-Date.parse(at))<=60000;
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
export function supersessionScope(s,p,i){
 const q=p?.queueControl??{},a=i?.approval,w=p?.worker;
 return !!p&&p.identity?.provider==='github'&&p.status!=='shelved'&&!p.shelfRequested&&!!i&&i.projectId===p.id&&['approved','verification_pending'].includes(i.status)&&!i.external&&!i.adoption&&(!i.legacyMarker||/^<!-- workbench-request:[a-z0-9][a-z0-9._:-]{0,99} -->$/i.test(i.legacyMarker))&&!i.queued&&!i.queuePending&&!i.batchRootId&&!i.plannedBatchId&&!i.selection&&!i.selectedAt&&!i.pm&&!i.retirement&&!i.release&&!i.completionAttempt&&!i.deliveryPractice&&!i.workflowCoordination&&q.activeIssueId!==i.id&&!q.activeBatch?.issueIds?.includes(i.id)&&!(q.plannedBatches??[]).some(b=>b.issueIds.includes(i.id))&&q.retiringIssueId!==i.id&&w?.taskId!==i.id&&!(s.workstreams??[]).some(w=>w.projectId===p.id&&w.id==='issue:'+i.id&&w.workerRun)&&!(s.pmReviews??[]).some(r=>r.projectId===p.id&&r.issueId===i.id)&&a?.authority==='authenticated-instance-owner'&&a.draftRevision===i.draftRevision&&a.title===i.title&&a.body===i.body&&same(a.target,i.target)&&same(i.target,{identity:p.identity,sourceUrl:p.sourceUrl})&&!!(s.intakes??[]).find(r=>r.id===i.requestId&&r.projectId===p.id)&&(!i.attempt?i.status==='approved':i.status==='verification_pending'&&['unknown','failed'].includes(i.attempt.outcome));
}
const attemptId=i=>i.attempt?.id??null;
const approvedMarker=i=>i.legacyMarker??'<!-- workbench-request:'+i.id+' -->';
export function observeSupersession(s,p,i,payload,grant,now,uuid){
 if(!supersessionScope(s,p,i)||i.draftRevision!==payload.draftRevision||attemptId(i)!==payload.attemptId)fail('Exact approved unmaterialized request, settled unknown/failed attempt, and current source required');
 const r=payload.lookup;
 if(!exact(r,['provider','repositoryId','sourceUrl','marker','title','body','outcome','matches','coverage','observedAt','evidenceUrl'])||r.provider!=='github'||r.repositoryId!==p.identity.externalId||r.sourceUrl!==p.sourceUrl||r.marker!==approvedMarker(i)||r.title!==i.approval.title||r.body!==i.approval.body+'\n\n'+r.marker||r.outcome!=='not_found'||r.matches!==0||r.evidenceUrl!==p.sourceUrl.replace(/\/$/,'')+'/issues'||!fresh(r.observedAt,now)||Date.parse(r.observedAt)<Date.parse(i.attempt?.reservedAt??i.approval.approvedAt))fail('Fresh complete exact marker lookup with no observed match required; ambiguity cannot cancel');
 const c=r.coverage;if(!exact(c,['openIssuesComplete','closedIssuesComplete','exactMarkerChecked','issuesExamined'])||c.openIssuesComplete!==true||c.closedIssuesComplete!==true||c.exactMarkerChecked!==true||!Number.isSafeInteger(c.issuesExamined)||c.issuesExamined<0)fail('Complete open and closed exact marker lookup coverage required');
 if(i.supersessionLookup&&Date.parse(r.observedAt)<Date.parse(i.supersessionLookup.observedAt))fail('Stale exact marker lookup');
 const observed={id:uuid(),draftRevision:i.draftRevision,approvalAt:i.approval.approvedAt,attemptId:attemptId(i),attemptOutcome:i.attempt?.outcome??null,target:structuredClone(i.target),marker:r.marker,outcome:'not_found',matches:0,coverage:structuredClone(c),observedAt:r.observedAt,evidenceUrl:r.evidenceUrl,reporterId:grant.id,notProofOfFailure:true};i.supersessionLookup=observed;i.updatedAt=now;return observed;
}
export function supersessionEligible(s,p,i,now){
 const l=i?.supersessionLookup;
 return supersessionScope(s,p,i)&&!!l&&l.draftRevision===i.draftRevision&&l.approvalAt===i.approval.approvedAt&&l.attemptId===attemptId(i)&&l.attemptOutcome===(i.attempt?.outcome??null)&&same(l.target,i.target)&&l.marker===approvedMarker(i)&&l.outcome==='not_found'&&l.matches===0&&l.notProofOfFailure===true&&fresh(l.observedAt,now);
}
export function cancelUnmaterialized(s,p,i,x,now){
 if(i.status==='superseded'&&i.supersession){const v=i.supersession;if(x.confirmCancel===true&&x.draftRevision===v.draftRevision&&x.attemptId===v.attemptId&&x.lookupId===v.lookup.id&&x.reason===v.reason)return {duplicate:true};fail('Canceled request decision is immutable')}
 if(!supersessionEligible(s,p,i,now)||i.draftRevision!==x.draftRevision||attemptId(i)!==x.attemptId||i.supersessionLookup.id!==x.lookupId||x.confirmCancel!==true||typeof x.reason!=='string'||!x.reason.trim()||new TextEncoder().encode(x.reason).length>1200)fail('Affirm exact current unmaterialized request, fresh lookup, attempt and reason');
 const decision={version:1,authority:'authenticated-instance-owner',draftRevision:i.draftRevision,approvalAt:i.approval.approvedAt,attemptId:attemptId(i),lookup:structuredClone(i.supersessionLookup),reason:x.reason,createdAt:now,priorStatus:i.status};i.supersession=decision;delete i.supersessionLookup;i.status='superseded';i.updatedAt=now;return {decision};
}
