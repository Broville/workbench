// Auto grouping is scoped evidence, not a second scheduler or provider authority.
import {APIError} from './state.mjs';
const fail=m=>{throw new APIError(m,409)};
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const text=(v,max=600)=>typeof v==='string'&&v.trim().length>0&&v.length<=max;
const sha=s=>/^[a-f0-9]{40}$/.test(s??'');
const unique=a=>Array.isArray(a)&&new Set(a).size===a.length;
const pathSafe=v=>text(v,300)&&!v.startsWith('/')&&!v.includes('\\')&&!v.split('/').some(k=>!k||k==='.'||k==='..')&&!/[\u0000-\u001f*?]/.test(v);
const ancestor=(a,b)=>a===b||a.startsWith(b+'/')||b.startsWith(a+'/');
const fresh=(v,now)=>typeof v==='string'&&/Z$/.test(v)&&Math.abs(Date.parse(v)-Date.parse(now))<=60000;
export const autoBatchEnabled=q=>q?.autoBatch!==false;
export function autoBatchProof(p,rows,eligible,input,now){
 const q=p.queueControl??{};
 if(!autoBatchEnabled(q))fail('Auto-Batch is disabled');
 if(q.revision!==input.queueRevision)fail('Queue revision changed');
 const {source,members,excluded,reason,releasePath,integratedTests}=input,repo=p.sourceUrl?.replace(/\/$/,'');
 if(p.identity?.provider!=='github'||!exact(source,['repositoryId','commit','tree','evidenceUrl'])||source.repositoryId!==p.identity.externalId||!sha(source.commit)||!sha(source.tree)||source.evidenceUrl!==repo+'/commit/'+source.commit)fail('Actual exact current repository source evidence required');
 if(!text(reason,1200)||!text(releasePath,600)||!unique(integratedTests)||!integratedTests.length||integratedTests.length>12||integratedTests.some(t=>!text(t,300)))fail('Relatedness, compatible release and integrated test plan required');
 if(!Array.isArray(members)||members.length<2||members.length>5||!unique(members.map(m=>m?.issueId)))fail('Select 2–5 exact approved eligible queued members');
 const ids=members.map(m=>m.issueId),positions=rows.map(i=>i.id);
 const start=positions.indexOf(ids[0]);if(start<0||ids.some((id,n)=>positions[start+n]!==id||!eligible.includes(id)))fail('Members must be contiguous approved eligible queued work; preserve explicit queue order');
 if(!Array.isArray(excluded)||!unique(excluded.map(x=>x?.issueId))||excluded.length!==rows.length-members.length||excluded.some(x=>!exact(x,['issueId','reason'])||ids.includes(x.issueId)||!positions.includes(x.issueId)||!text(x.reason,400)))fail('Account for every excluded queued candidate with a reason');
 const closure=new Map();
 for(const [n,m] of members.entries()){
  const i=rows[start+n];
  if(!exact(m,['issueId','draftRevision','providerIssueId','paths','resources','dependsOn','acceptance','evidenceUrl'])||i.draftRevision!==m.draftRevision||i.external.externalId!==m.providerIssueId||m.evidenceUrl!==i.external.url||!fresh(i.external.receipt?.observedAt,now)||i.external.receipt.source!=='scoped-provider-adapter'||!text(i.external.receipt.evidenceUrl,1024)||!Number.isFinite(Date.parse(i.approval.approvedAt))||Date.parse(i.external.receipt.observedAt)<Date.parse(i.approval.approvedAt)||!text(m.acceptance,1200))fail('Exact approved revision and fresh provider member observation required');
  if(!unique(m.paths)||!m.paths.length||m.paths.length>80||m.paths.some(v=>!pathSafe(v))||!unique(m.resources)||m.resources.length>20||m.resources.some(v=>!text(v,100))||!unique(m.dependsOn)||m.dependsOn.some(id=>ids.indexOf(id)<0||ids.indexOf(id)>=n))fail('Known file/resource ownership and acyclic preceding dependencies required; unknown or cyclic work stays standalone');
  const dependencies=new Set(m.dependsOn.flatMap(id=>[id,...closure.get(id)]));closure.set(m.issueId,dependencies);
  for(const before of members.slice(0,n)){
   const conflict=m.paths.some(a=>before.paths.some(b=>ancestor(a,b)))||m.resources.some(r=>before.resources.includes(r));
   if(conflict&&!dependencies.has(before.issueId))fail('Overlapping paths or exclusive resources require an explicit serialized dependency');
  }
 }
 return {source:structuredClone(source),members:structuredClone(members),excluded:structuredClone(excluded),reason,releasePath,integratedTests:[...integratedTests],observedAt:input.observedAt,queueRevision:input.queueRevision};
}
