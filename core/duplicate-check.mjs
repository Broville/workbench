// Provider observation is attributed evidence, not an issue creation or owner approval.
import {APIError} from './state.mjs';
const fail=m=>{throw new APIError(m,409)};
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const text=(v,max=600)=>typeof v==='string'&&v.trim().length>0&&v.length<=max;
const fresh=(v,now)=>typeof v==='string'&&/Z$/.test(v)&&Math.abs(Date.parse(v)-Date.parse(now))<=60000;
const readyOutcomes=['distinct','regression'];
export const requiresDuplicateCheck=(p,i)=>p.identity?.provider==='github'&&!i.adoption&&!i.legacyReconcileOnly;
export function markDuplicatePending(p,i){
 if(requiresDuplicateCheck(p,i)){i.status='duplicate_pending';i.duplicatePreflight={version:1};}
}
export function checkDuplicate(s,p,i,x,grant,now){
 if(!requiresDuplicateCheck(p,i)||i.attempt||i.external||i.draftRevision!==x.draftRevision||!fresh(x.observedAt,now)||!['draft','create'].includes(x.stage))fail('Exact current duplicate-check scope required');
 const draft=x.stage==='draft',r=x.record,repo=p.sourceUrl.replace(/\/$/,'');
 if(draft?i.approval||!['duplicate_pending','duplicate_match','draft','changes_requested'].includes(i.status):i.status!=='approved'||i.approval?.draftRevision!==i.draftRevision||Date.parse(x.observedAt)<Date.parse(i.approval.approvedAt))fail('Duplicate check requires provisional draft or exact approved creation scope');
 if(!exact(r,['repositoryId','sourceUrl','title','body','outcome','reason','coverage','candidates','evidenceUrl'])||r.repositoryId!==p.identity.externalId||r.sourceUrl!==p.sourceUrl||r.title!==i.title||r.body!==i.body||!['distinct','regression','match','ambiguous','unavailable'].includes(r.outcome)||!text(r.reason,1000)||r.evidenceUrl!==repo+'/issues')fail('Duplicate check must bind exact repository and draft scope');
 const c=r.coverage,fields=['openIssuesComplete','relatedClosedExamined','openPRLinksChecked','workbenchQueueChecked'];
 if(!exact(c,[...fields,'query','issuesExamined'])||fields.some(k=>typeof c[k]!=='boolean')||!text(c.query,800)||!Number.isInteger(c.issuesExamined)||c.issuesExamined<0)fail('Actual search coverage required');
 if(r.outcome!=='unavailable'&&r.outcome!=='ambiguous'&&fields.some(k=>!c[k]))fail('Incomplete provider or Workbench search cannot clear duplicate check');
 if(!Array.isArray(r.candidates)||r.candidates.length>20||r.candidates.length>c.issuesExamined||new Set(r.candidates.map(v=>v?.externalId)).size!==r.candidates.length||r.candidates.some(v=>!exact(v,['externalId','number','title','url','state','relation','bodyDigest','reason'])||!(/^[1-9][0-9]{0,19}$/.test(v.externalId))||!Number.isInteger(v.number)||v.number<1||v.url!==repo+'/issues/'+v.number||!text(v.title,256)||!['open','closed'].includes(v.state)||!['duplicate','related','regression','unrelated','uncertain'].includes(v.relation)||!/^[a-f0-9]{64}$/.test(v.bodyDigest)||!text(v.reason,400)))fail('Exact scoped observed candidates required');
 const duplicates=r.candidates.filter(v=>v.state==='open'&&v.relation==='duplicate'),uncertain=r.candidates.some(v=>v.relation==='uncertain');
 if(r.outcome==='match'&&duplicates.length!==1||readyOutcomes.includes(r.outcome)&&(duplicates.length||uncertain)||r.outcome==='regression'&&!r.candidates.some(v=>v.state==='closed'&&v.relation==='regression'))fail('Judgment conflicts with observed match, ambiguity or regression evidence');
 const prev=i.duplicatePreflight?.[x.stage];if(prev&&Date.parse(x.observedAt)<Date.parse(prev.observedAt))fail('Stale duplicate-check evidence');
 const match=duplicates[0],linked=match&&(s.issues||[]).find(v=>v.projectId===p.id&&v.id!==i.id&&v.external?.provider==='github'&&v.external.externalId===match.externalId&&v.external.state==='open');
 const record={stage:x.stage,draftRevision:i.draftRevision,target:structuredClone(i.target),outcome:r.outcome,reason:r.reason,coverage:structuredClone(c),candidates:structuredClone(r.candidates),evidenceUrl:r.evidenceUrl,observedAt:x.observedAt,reporterId:grant.id,...linked?{linkedIssueId:linked.id}:{}};
 i.duplicatePreflight={...i.duplicatePreflight,version:1,[x.stage]:record};i.updatedAt=now;
 if(draft)i.status=readyOutcomes.includes(r.outcome)?'draft':r.outcome==='match'?'duplicate_match':'duplicate_pending';
 return record;
}
export function requireDuplicateDraft(p,i){if(!requiresDuplicateCheck(p,i)||!i.duplicatePreflight)return;const d=i.duplicatePreflight.draft;if(d?.draftRevision!==i.draftRevision||!readyOutcomes.includes(d.outcome))fail('Actual repository duplicate check must clear the exact provisional draft before approval')}
export function requireDuplicateCreate(p,i,now){if(!requiresDuplicateCheck(p,i))return;const d=i.duplicatePreflight?.create;if(d?.draftRevision!==i.draftRevision||!readyOutcomes.includes(d.outcome)||d.target?.sourceUrl!==p.sourceUrl||d.target?.identity?.externalId!==p.identity.externalId||!fresh(d.observedAt,now)||Date.parse(d.observedAt)<Date.parse(i.approval.approvedAt))fail('Fresh exact source duplicate check required before the single provider creation attempt')}

export function requireUniqueLocalScope(s,p,i){const normalize=v=>String(v).trim().replace(/\s+/g," ").toLowerCase();const matches=(s.issues||[]).filter(v=>v.id!==i.id&&v.projectId===p.id&&v.target?.identity?.externalId===p.identity.externalId&&v.approval&&(["approved","open","verification_pending"].includes(v.status)||v.status==="superseded"&&v.supersession?.attemptId)&&normalize(v.approval.title)===normalize(i.approval.title)&&normalize(v.approval.body)===normalize(i.approval.body));if(matches.some(v=>v.external?.state==="open"||v.attempt||v.approval.approvedAt<i.approval.approvedAt||v.approval.approvedAt===i.approval.approvedAt&&v.id.localeCompare(i.id)<0))fail("Exact duplicate approved local scope already exists; reconcile existing tracking before creation") }
