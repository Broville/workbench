// Fixture setup for tests of unrelated queue/PM/adoption/release behavior.
// Use the actual pure duplicate-check reducer with fictional provider evidence.
// These fixtures intentionally omit the journal wrapper; duplicate-check.test
// exercises the public report path and denial semantics. No production import.
import {applyAction} from '../../core/state.mjs';
import {refreshPipelineSummary} from '../../core/pipeline.mjs';
import {checkDuplicate} from '../../core/duplicate-check.mjs';
export function qualifyFixture(s,now){
 for(const i of s.issues||[]){
  const p=s.projects.find(p=>p.id===i.projectId);
  const stage=i.status==='duplicate_pending'?'draft':i.status==='approved'&&!i.attempt&&!i.external&&!i.legacyReconcileOnly&&!i.adoption&&!i.duplicatePreflight?.create?'create':null;
  if(!stage||p?.identity?.provider!=='github')continue;
  checkDuplicate(s,p,i,{draftRevision:i.draftRevision,stage,observedAt:now,record:{repositoryId:p.identity.externalId,sourceUrl:p.sourceUrl,title:i.title,body:i.body,outcome:'distinct',reason:'Synthetic fixture: complete fictional provider search',coverage:{openIssuesComplete:true,relatedClosedExamined:true,openPRLinksChecked:true,workbenchQueueChecked:true,query:'Fictional fixture search',issuesExamined:0},candidates:[],evidenceUrl:p.sourceUrl.replace(/\/$/,'')+'/issues'}},{id:'fictional-duplicate-fixture'},now);
 }
 for(const p of s.projects||[])refreshPipelineSummary(s,p,now);
 return s;
}
export function fixtureAction(s,action,options={}){
 const now=options.now??new Date().toISOString();
 const before=action.type==='issue.approve'?qualifyFixture(structuredClone(s),now):s;
 const next=applyAction(before,action,{...options,now});
 return next===before?s:qualifyFixture(next,now);
}
export function duplicateFixtureReport(i,stage,now,id){
 return {type:'issue.duplicate_check',projectId:i.projectId,issueId:i.id,reportId:id,observedAt:now,draftRevision:i.draftRevision,stage,record:{repositoryId:i.target.identity.externalId,sourceUrl:i.target.sourceUrl,title:i.title,body:i.body,outcome:'distinct',reason:'Actual synthetic fixture scope comparison',coverage:{openIssuesComplete:true,relatedClosedExamined:true,openPRLinksChecked:true,workbenchQueueChecked:true,query:'Fictional fixture',issuesExamined:0},candidates:[],evidenceUrl:i.target.sourceUrl.replace(/\/$/,'')+'/issues'}};
}
