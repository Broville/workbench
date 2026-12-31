// One selected worker lineage; these are attributed internal execution lanes,
// never a second queue/worker lease, provider launch, PR, or approval authority.
import {APIError} from './state.mjs';
const fail=(m,status=409)=>{throw new APIError(m,status)};
const SHA=x=>typeof x==='string'&&/^[a-f0-9]{40}$/.test(x),DIGEST=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const exact=(o,fields)=>{if(!o||typeof o!=='object'||Array.isArray(o)||Object.keys(o).some(k=>!fields.includes(k)))fail('Unsupported constitution, specification or wave field',400)};
const text=(x,name,max=400)=>{if(typeof x!=='string'||!x.trim()||x.length>max||/[\u0000-\u001f\u007f]/.test(x))fail('Invalid '+name,400);return x.trim()};
const id=(x,name)=>{const v=text(x,name,100);if(!/^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/.test(v))fail('Invalid '+name,400);return v};
const path=(x,name)=>{x=text(x,name,200);if(x.startsWith('/')||x.startsWith('~')||x.includes('\\')||x.split('/').some(p=>!p||p==='.'||p==='..'||p==='.git')||!/^[-a-zA-Z0-9._/]+$/.test(x))fail('Invalid confined '+name,400);return x};
const url=x=>{let u;try{u=new URL(x)}catch{fail('Exact HTTPS evidence required',400)}if(u.protocol!=='https:'||u.username||u.password||u.href.length>1024)fail('Exact HTTPS evidence required',400);return u.href};
const arr=(x,name,min=0,max=40)=>{if(!Array.isArray(x)||x.length<min||x.length>max)fail('Invalid '+name,400);return x};
const distinct=(x,name)=>{if(new Set(x).size!==x.length)fail('Duplicate '+name,400);return x};
const refs=(x,allowed,name,min=0,max=40)=>{const values=distinct(arr(x,name,min,max).map(v=>id(v,name)),name);if(values.some(v=>!allowed.has(v)))fail('Unknown '+name);return values};
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const overlap=(a,b)=>a===b||a.startsWith(b+'/')||b.startsWith(a+'/');
const source=(c,t,name)=>{if(!SHA(c)||!SHA(t))fail('Exact '+name+' commit and tree required',400);return {sourceCommit:c,sourceTree:t}};
const observed=(input,now)=>({observedAt:new Date(input.observedAt).toISOString(),recordedAt:new Date(now).toISOString()});
const allowedCommon=['type','projectId','issueId','reportId','observedAt','runId','generation','phase','taskId','op','owner','worktree','branch','evidenceUrl'];
function constitution(scope,baseline,x){
 exact(x,['mode','sourceUrl','sourceCommit','sourceTree','documents','requirements','evidenceUrl']);
 if(!['existing','scoped','clarification_required'].includes(x.mode)||x.sourceUrl!==scope.target.sourceUrl||x.sourceCommit!==baseline.commit||x.sourceTree!==baseline.tree)fail('Constitution must pin exact baseline repository source and tree');
 // A real absent/ambiguous governing-document discovery is visible but not
 // an executable plan; the caller must resolve the missing scope first.
 if(x.mode==='clarification_required')fail('Constitution clarification required before implementation; no invented governing authority');
 const documents=arr(x.documents,'constitution documents',1,8).map(d=>{exact(d,['path','digest','evidenceUrl']);if(!DIGEST(d.digest))fail('Exact constitution document digest required',400);return {path:path(d.path,'constitution document path'),digest:d.digest,evidenceUrl:url(d.evidenceUrl)}});
 distinct(documents.map(d=>d.path),'constitution document path');
 const requirements=arr(x.requirements,'constitution requirements',1,24).map(r=>{exact(r,['id','documentPath','rule']);const documentPath=path(r.documentPath,'constitution requirement path');if(!documents.some(d=>d.path===documentPath))fail('Constitution requirement must reference a pinned actual document');return {id:id(r.id,'constitution requirement ID'),documentPath,rule:text(r.rule,'constitution requirement',500)}});
 distinct(requirements.map(r=>r.id),'constitution requirement ID');
 return {mode:x.mode,sourceUrl:x.sourceUrl,sourceCommit:x.sourceCommit,sourceTree:x.sourceTree,documents,requirements,evidenceUrl:url(x.evidenceUrl)};
}
function specification(members,c,x){
 exact(x,['requirements','constitutionIds']);
 const expected=members.flatMap(m=>m.acceptance.map(a=>({memberId:m.issueId,acceptanceId:a.id,criterion:a.criterion})));
 const requirements=arr(x.requirements,'exact specification requirements',expected.length,expected.length).map(r=>{exact(r,['memberId','acceptanceId','criterion']);return {memberId:id(r.memberId,'specification member'),acceptanceId:id(r.acceptanceId,'specification acceptance ID'),criterion:text(r.criterion,'specification acceptance criterion',500)}});
 if(!equal(requirements,expected))fail('Specification must cover every exact approved member acceptance in order without expansion');
 const known=new Set(c.requirements.map(r=>r.id)),constitutionIds=refs(x.constitutionIds,known,'specification constitution requirement',known.size,known.size);
 return {requirements,constitutionIds};
}
function conflict(a,b){
 const reason=[];if(a.owner===b.owner)reason.push('same assigned owner');
 if(a.uncertain||b.uncertain)reason.push('uncertain scope/resources require serialization');
 if(a.paths.some(x=>b.paths.some(y=>overlap(x,y))))reason.push('overlapping file ownership');
 if(a.modules.some(x=>b.modules.some(y=>overlap(x,y))))reason.push('overlapping module ownership');
 if(a.resources.some(x=>b.resources.includes(x)))reason.push('exclusive shared resource');
 return reason;
}
function waveOrder(tasks,order){
 const by=new Map(tasks.map(t=>[t.id,t])),done=new Set(),waves=[];
 while(done.size<tasks.length){const wave=order.filter(id=>!done.has(id)&&by.get(id).dependsOn.every(d=>done.has(d)));if(!wave.length)fail('Cyclic wave dependency');waves.push(wave);for(const id of wave)done.add(id);}
 const index=new Map(order.map((id,i)=>[id,i]));if(tasks.some(t=>t.dependsOn.some(d=>index.get(d)>=index.get(t.id))))fail('Integration order must follow every task dependency');
 return waves;
}
function planTasks(members,c,spec,x){
 exact(x,['tasks','integrationOrder']);
 const expected=members.flatMap(m=>m.tasks.map(t=>({member:m,task:t})));
 const raw=arr(x.tasks,'execution tasks',expected.length,expected.length);if(raw.length>40)fail('Execution plan exceeds bounded task count');
 const keys=new Set(),ids=new Set();
 const tasks=raw.map(t=>{exact(t,['id','memberId','planTaskId','owner','worktree','branch','paths','modules','resources','uncertain','dependsOn','constitutionIds','testIds','expectedBehavior']);const tid=id(t.id,'execution task ID'),item=expected.find(v=>v.member.issueId===t.memberId&&v.task.id===t.planTaskId),key=t.memberId+':'+t.planTaskId;if(!item||keys.has(key)||ids.has(tid))fail('Execution task must uniquely trace exact planned member/task');keys.add(key);ids.add(tid);
  const constitutionIds=refs(t.constitutionIds,new Set(spec.constitutionIds),'task constitution requirement',1,24),tests=item.member.tests.filter(test=>test.acceptanceIds.some(a=>item.task.acceptanceIds.includes(a))),testIds=refs(t.testIds,new Set(tests.map(x=>x.id)),'task test ID',1,12);
  if(item.task.acceptanceIds.some(a=>!tests.some(test=>testIds.includes(test.id)&&test.acceptanceIds.includes(a))))fail('Execution task lacks verification trace for an approved acceptance criterion');
  if(typeof t.uncertain!=='boolean')fail('Execution task must declare uncertain ownership/resources',400);
  const paths=distinct(arr(t.paths,'exclusive task file paths',0,20).map(v=>path(v,'task file path')),'file path'),modules=distinct(arr(t.modules,'exclusive task modules',0,15).map(v=>path(v,'task module')),'module'),resources=distinct(arr(t.resources,'exclusive task resources',0,15).map(v=>id(v,'task resource')),'resource');
  if(!paths.length&&!modules.length&&!t.uncertain)fail('Undeclared task write scope must be explicitly uncertain and serialized');
  return {id:tid,memberId:item.member.issueId,planTaskId:item.task.id,owner:id(t.owner,'task owner'),worktree:id(t.worktree,'isolated worktree'),branch:path(t.branch,'isolated task branch'),paths,modules,resources,uncertain:t.uncertain,dependsOn:arr(t.dependsOn,'task dependencies',0,40).map(v=>id(v,'task dependency')),constitutionIds,testIds,expectedBehavior:text(t.expectedBehavior,'expected task behavior',500),status:'queued'};
 });
 distinct(tasks.map(t=>t.worktree),'isolated worktree');distinct(tasks.map(t=>t.branch),'isolated task branch');
 const integrationOrder=refs(x.integrationOrder,ids,'integration order',tasks.length,tasks.length);
 for(const t of tasks){t.dependsOn=refs(t.dependsOn,ids,'execution task dependency',0,40);if(t.dependsOn.includes(t.id))fail('Cyclic self dependency');const item=expected.find(v=>v.member.issueId===t.memberId&&v.task.id===t.planTaskId);for(const d of item.task.dependsOn){const dependency=tasks.find(v=>v.memberId===t.memberId&&v.planTaskId===d);if(!dependency||!t.dependsOn.includes(dependency.id))fail('Execution dependency omits exact earlier planned task');}}
 // Explicit graph cycles fail before any deterministic fallback edges.
 waveOrder(tasks,integrationOrder);
 const conflicts=[];const by=new Map(tasks.map(t=>[t.id,t]));
 for(let i=0;i<integrationOrder.length;i++)for(let j=i+1;j<integrationOrder.length;j++){const a=by.get(integrationOrder[i]),b=by.get(integrationOrder[j]),reasons=conflict(a,b);if(!reasons.length)continue;if(!b.dependsOn.includes(a.id))b.dependsOn.push(a.id);conflicts.push({before:a.id,after:b.id,reasons});}
 const waves=waveOrder(tasks,integrationOrder);return {tasks,integrationOrder,waves,conflicts};
}
export function wavePlan(scope,run,input,now){
 const c=constitution(scope,run.baseline,input.constitution),spec=specification(run.members,c,input.specification),graph=planTasks(run.members,c,spec,input.waves);
 return {version:1,constitution:c,specification:spec,...graph,planRevision:1,integratedCommit:run.baseline.commit,integratedTree:run.baseline.tree,createdAt:now,planUpdates:[]};
}
export function sameWavePlan(a,b){
 if(!a&&!b)return true;if(!a||!b)return false;
 const immutable=e=>({constitution:e.constitution,specification:e.specification,tasks:e.tasks.map(({status,claim,checkpoint,verification,integration,history,lastObservedAt,...t})=>t),integrationOrder:e.integrationOrder});
 return equal(immutable(a),immutable(b));
}
function checkpoint(t,input,now,status){
 const q={id:id(input.checkpointId,'checkpoint ID'),...source(input.sourceCommit,input.sourceTree,'checkpoint source'),reason:text(input.reason,'checkpoint reason',500),evidenceUrl:url(input.evidenceUrl),...observed(input,now)};
 if(status==='failed'){if(!Number.isSafeInteger(input.exitCode)||input.exitCode<=0||input.exitCode>255||!DIGEST(input.logDigest))fail('Failed task requires actual nonzero exit and log digest');q.exitCode=input.exitCode;q.logDigest=input.logDigest;}
 t.checkpoint=q;t.status=status;return q;
}
function history(t,input,now,details){t.history??=[];if(t.history.length>=12)fail('Task checkpoint history requires bounded reconciliation; previous evidence retained');t.history.push({op:input.op,evidenceUrl:url(input.evidenceUrl),...observed(input,now),...details});}
function replan(e,t,input,now){
 exact(input,[...allowedCommon,'expectedPlanRevision','dependencyEdges','reason']);if(input.expectedPlanRevision!==e.planRevision)fail('Stale wave plan revision');if(!['checkpointed','failed'].includes(t.status))fail('Affected task must record a real checkpoint before dependency replan');
 const known=new Map(e.tasks.map(v=>[v.id,v])),reason=text(input.reason,'new conflict reason',500),edges=arr(input.dependencyEdges,'new dependency evidence',1,12).map(d=>{exact(d,['before','after','reason','evidenceUrl']);const before=known.get(d.before),after=known.get(d.after);if(!before||!after||before===after||!['queued','checkpointed','failed'].includes(after.status)||before.status==='integrated'&&after.status==='integrated'||after.dependsOn.includes(before.id))fail('New dependency must fence only an unintegrated checkpointed or queued affected task');if(d.after!==t.id&&d.before!==t.id)fail('Replan edge must bind the exact affected checkpointed task');return {before:before.id,after:after.id,reason:text(d.reason,'dependency reason',500),evidenceUrl:url(d.evidenceUrl)}});
 if(new Set(edges.map(d=>d.before+'|'+d.after)).size!==edges.length)fail('Duplicate discovered dependency');for(const d of edges)known.get(d.after).dependsOn.push(d.before);
 // Preserve completed integration prefix; remaining order can change only to
 // satisfy newly observed dependencies, never to rewrite the prior evidence.
 const completed=e.integrationOrder.filter(id=>known.get(id).status==='integrated'),pending=e.integrationOrder.filter(id=>!completed.includes(id)),done=new Set(completed),order=[...completed];while(order.length<e.tasks.length){const next=pending.find(id=>!done.has(id)&&known.get(id).dependsOn.every(dep=>done.has(dep)));if(!next)fail('Cyclic discovered dependency');done.add(next);order.push(next)}
 e.integrationOrder=order;e.waves=waveOrder(e.tasks,order);e.planRevision++;if(e.planUpdates.length>=8)fail('Bounded wave-plan recovery history; no previous evidence discarded');e.planUpdates.push({revision:e.planRevision,taskId:t.id,reason,edges,priorCheckpoint:t.checkpoint,order:[...order],evidenceUrl:url(input.evidenceUrl),...observed(input,now)});return {planRevision:e.planRevision};
}
export function waveTaskReport(run,input,now,forTest){
 const e=run.execution,t=e?.tasks.find(t=>t.id===input.taskId);if(!t||t.owner!==input.owner||t.worktree!==input.worktree||t.branch!==input.branch)fail('Task report outside exact planned task owner and isolated worktree scope',403);
 if(t.lastObservedAt&&Date.parse(input.observedAt)<=Date.parse(t.lastObservedAt))fail('Stale task observation');
 const map=new Map(e.tasks.map(v=>[v.id,v])),dependencies=()=>t.dependsOn.every(d=>map.get(d)?.status==='integrated');
 let detail;
 switch(input.op){
 case 'claim':{
  exact(input,[...allowedCommon,'sourceCommit','sourceTree']);if(t.status!=='queued')fail('Task claim requires queued state; use exact recovery for failed/checkpointed work');if(!dependencies())fail('Task dependency prerequisites must be verified and integrated before claim');if(input.sourceCommit!==e.integratedCommit||input.sourceTree!==e.integratedTree)fail('Task claim must use exact current integration source');
  // Runtime defense in addition to precomputed edges, including unknown dynamic resource conflicts.
  if(e.tasks.some(v=>v.id!==t.id&&v.status==='running'&&conflict(t,v).length))fail('Exclusive task resources conflict with retained executing task');
  t.claim={...source(input.sourceCommit,input.sourceTree,'claim source'),evidenceUrl:url(input.evidenceUrl),...observed(input,now)};t.status='running';detail=t.claim;break;
 }
 case 'checkpoint':case 'fail':{
  exact(input,[...allowedCommon,'sourceCommit','sourceTree','checkpointId','reason',...input.op==='fail'?['exitCode','logDigest']:[]]);if(t.status!=='running'&&!(input.op==='checkpoint'&&t.status==='verified'))fail('Task checkpoint requires actual retained running or verified integration-conflicted task');if(t.status==='verified'){if(input.sourceCommit!==t.verification.sourceCommit||input.sourceTree!==t.verification.sourceTree)fail('Integration conflict must checkpoint exact previously verified task source');const previous=structuredClone(t.verification);delete t.verification;detail={...checkpoint(t,input,now,'checkpointed'),priorVerification:previous};}else detail=checkpoint(t,input,now,input.op==='fail'?'failed':'checkpointed');break;
 }
 case 'recover':{
  exact(input,[...allowedCommon,'sourceCommit','sourceTree','checkpointId','reason']);if(!['failed','checkpointed'].includes(t.status)||t.checkpoint?.id!==input.checkpointId)fail('Recovery requires exact retained task checkpoint');if(!dependencies())fail('Recovery waits for newly required integrated dependency');if(input.sourceCommit!==e.integratedCommit||input.sourceTree!==e.integratedTree)fail('Recovery must use exact current integrated source');if(e.tasks.some(v=>v.id!==t.id&&v.status==='running'&&conflict(t,v).length))fail('Recovery still conflicts with outstanding independently running task');
  t.claim={...source(input.sourceCommit,input.sourceTree,'recovered source'),recoveredFrom:t.checkpoint.id,reason:text(input.reason,'recovery reason',500),evidenceUrl:url(input.evidenceUrl),...observed(input,now)};t.status='running';detail=t.claim;break;
 }
 case 'verified':{
  exact(input,[...allowedCommon,'sourceCommit','sourceTree','checkpointId','testIds']);if(t.status!=='running'||!dependencies())fail('Task verification requires current running owner and integrated prerequisites');const q=source(input.sourceCommit,input.sourceTree,'verified task source');const testIds=refs(input.testIds,new Set(t.testIds),'verified task test IDs',t.testIds.length,t.testIds.length);
  for(const testId of testIds){const rows=forTest(t.memberId,testId).filter(x=>x.taskId===t.id),b=rows.findLast(x=>x.stage==='baseline'),passed=rows.findLast(x=>x.stage==='candidate'&&x.sourceCommit===q.sourceCommit&&x.sourceTree===q.sourceTree);if(!b||!passed||passed.outcome!=='passed'||passed.exitCode!==0||passed.testDigest!==b.testDigest||Date.parse(passed.testedAt)>Date.parse(input.observedAt)||Date.parse(passed.testedAt)<Date.parse(t.claim.recordedAt))fail('Task requires actual same-digest failing-first/verification and exact passing scoped source evidence');}
  t.verification={...q,checkpointId:id(input.checkpointId,'verified task checkpoint'),testIds,evidenceUrl:url(input.evidenceUrl),...observed(input,now)};t.status='verified';detail=t.verification;break;
 }
 case 'integrate':{
  exact(input,[...allowedCommon,'sourceCommit','sourceTree','beforeCommit','beforeTree','integratedCommit','integratedTree']);if(t.status!=='verified'||!dependencies()||e.integrationOrder.find(id=>map.get(id).status!=='integrated')!==t.id)fail('Task integration must follow verified exact prerequisites and integration order');if(!SHA(input.integratedCommit)||!SHA(input.integratedTree)||input.sourceCommit!==t.verification.sourceCommit||input.sourceTree!==t.verification.sourceTree||input.beforeCommit!==e.integratedCommit||input.beforeTree!==e.integratedTree||input.integratedCommit===input.beforeCommit||input.integratedTree===input.beforeTree)fail('Exact task source and prior/current integrated commit/tree required');e.integratedCommit=input.integratedCommit;e.integratedTree=input.integratedTree;t.integration={sourceCommit:input.sourceCommit,sourceTree:input.sourceTree,beforeCommit:input.beforeCommit,beforeTree:input.beforeTree,integratedCommit:input.integratedCommit,integratedTree:input.integratedTree,evidenceUrl:url(input.evidenceUrl),...observed(input,now)};t.status='integrated';detail=t.integration;break;
 }
 case 'replan':detail=replan(e,t,input,now);break;
 default:fail('Unsupported execution task operation',400);
 }
 history(t,input,now,{status:t.status,...['replan','checkpoint','fail','recover'].includes(input.op)?{detail}: {}});t.lastObservedAt=input.observedAt;return {taskId:t.id,status:t.status,op:input.op,planRevision:e.planRevision,evidenceUrl:url(input.evidenceUrl)};
}
export function requireWaves(run,p,candidate,candidateTree){
 const e=run.execution;if(!e||e.version!==1||e.tasks.some(t=>t.status!=='integrated'||!t.verification||!t.integration)||e.integratedCommit!==candidate||e.integratedTree!==candidateTree)fail('Every exact wave task must be verified and integrated into the single PM candidate');
 if(e.tasks.some(t=>Date.parse(t.integration.observedAt)>Date.parse(p.worker.terminal.observedAt)))fail('Wave integration proof must precede actual terminal worker success');
 const map=new Map(e.tasks.map(t=>[t.id,t])),waves=waveOrder(e.tasks,e.integrationOrder);if(!equal(waves,e.waves))fail('Retained deterministic wave dependency graph changed');
 let commit=run.baseline.commit,tree=run.baseline.tree;for(const id of e.integrationOrder){const t=map.get(id);if(t.integration.beforeCommit!==commit||t.integration.beforeTree!==tree||t.integration.sourceCommit!==t.verification.sourceCommit||t.integration.sourceTree!==t.verification.sourceTree)fail('Integrated task evidence chain changed');commit=t.integration.integratedCommit;tree=t.integration.integratedTree;}if(commit!==candidate||tree!==candidateTree)fail('Single integrated candidate proof changed');// The full evolving task ledger remains in the durable issue run. PM seals a
 // compact exact snapshot of each plan binding and last verified integration.
 return structuredClone({version:e.version,constitution:e.constitution,specification:e.specification,waves:e.waves,integrationOrder:e.integrationOrder,conflicts:e.conflicts,planRevision:e.planRevision,planUpdates:e.planUpdates.map(x=>({revision:x.revision,taskId:x.taskId,reason:x.reason,edges:x.edges,evidenceUrl:x.evidenceUrl})),integratedCommit:e.integratedCommit,integratedTree:e.integratedTree,tasks:e.tasks.map(({history,lastObservedAt,checkpoint,...t})=>({...t,...checkpoint?{recoveryCheckpoint:{id:checkpoint.id,evidenceUrl:checkpoint.evidenceUrl}}:{}}))});
}
