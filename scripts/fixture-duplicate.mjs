// Actual scoped reducer + journal for fictional browser fixtures; never calls a provider.
import {applyReport} from '../core/report.mjs';
import {reportSelectors} from '../server/store.mjs';
import {duplicateFixtureReport} from '../tests/fixtures/duplicate-qualified.mjs';
export async function qualifyFixtureIssue(store,issueId,stage){
 const i=(await store.readSnapshot()).issues.find(x=>x.id===issueId);
 if(!i||i.target?.identity?.provider!=='github')return;
 const now=new Date().toISOString(),r=duplicateFixtureReport(i,stage,now,'fictional:'+issueId+':'+stage),g={id:'fixture-browser-duplicate',label:'Fictional Browser Duplicate Reporter',projects:[i.projectId],types:['issue.duplicate_check'],workstreams:[]};
 const before=await store.readMutation(reportSelectors(r,g)),out=await applyReport(before,r,g,{now});
 if(out.state!==before&&!await store.commit(before,out.state))throw Error('Fictional duplicate fixture conflict');
}
