import {archivedPriorRuns} from "./prior-run-archive.mjs";
// Scoped, attributed delivery evidence; recording does not execute commands,
// make a provider write, or introduce an owner approval gate. Actual evidence
// URLs and digests are agent observations, not independently verified bytes.
import {APIError} from "./state.mjs";
import {wavePlan,waveTaskReport,requireWaves,sameWavePlan} from "./batch-waves.mjs";

const VERSION=1,MAX_RUN_BYTES=16*1024,MAX_RETAINED_BYTES=30*1024,MAX_WAVE_RUN_BYTES=44*1024,MAX_WAVE_RETAINED_BYTES=52*1024;
const fail=(message,status=409)=>{throw new APIError(message,status)};
const byteLength=x=>new TextEncoder().encode(JSON.stringify(x)).length;
const stable=x=>Array.isArray(x)?x.map(stable):x&&typeof x==="object"?Object.fromEntries(Object.keys(x).sort().map(k=>[k,stable(x[k])])):x;
const equal=(a,b)=>JSON.stringify(stable(a))===JSON.stringify(stable(b));
const object=(x,fields,message="Unsupported delivery evidence field")=>{if(!x||typeof x!=="object"||Array.isArray(x)||Object.keys(x).some(k=>!fields.includes(k)))fail(message,400)};
const string=(x,name,max)=>{if(typeof x!=="string"||!x.trim()||x.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(x))fail("Invalid "+name,400);return x.trim()};
const identifier=(x,name)=>{x=string(x,name,100);if(!/^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/.test(x))fail("Invalid "+name,400);return x};
const sha=x=>typeof x==="string"&&/^[a-f0-9]{40}$/.test(x);
const digest=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const time=x=>typeof x==="string"&&x.endsWith("Z")&&Number.isFinite(Date.parse(x));
const iso=x=>new Date(x).toISOString();
const arr=(x,name,min,max)=>{if(!Array.isArray(x)||x.length<min||x.length>max)fail("Invalid "+name,400);return x};
const unique=x=>new Set(x).size===x.length;
const list=(x,name)=>arr(x,name,0,8).map(v=>string(v,name,320));
const refs=(x,allowed,name,min=1)=>{const v=arr(x,name,min,12).map(a=>identifier(a,name));if(!unique(v)||v.some(a=>!allowed.has(a)))fail("Unknown or duplicate "+name,400);return v};
const url=x=>{x=string(x,"evidence URL",1024);let u;try{u=new URL(x)}catch{fail("Invalid evidence URL",400)}if(u.protocol!=="https:"||u.username||u.password)fail("Delivery evidence must be HTTPS without credentials",400);return u.href};
const workerBinding=w=>({taskId:w.taskId,workstreamId:w.workstreamId,runId:w.runId,generation:w.generation,reporterId:w.reporterId});
const COMMON=["type","projectId","issueId","reportId","observedAt","runId","generation","phase"];
const scopeTarget=p=>({identity:p.identity,sourceUrl:p.sourceUrl});
const levels=new Set(["unit","integration","browser","native","contract","docs","smoke"]);
const stages=new Set(["baseline","candidate"]);
const exceptions=new Set(["harness_change","baseline_unavailable","not_applicable"]);

function selectedScope(s,p,root){
 const q=p.queueControl,b=q?.activeBatch,w=p.worker,expected=b?.issueIds??[root.id];
 if(q?.activeIssueId!==root.id||q.activeWorkstreamId!=="issue:"+root.id||root.projectId!==p.id||root.batchRootId||p.status==="shelved"||p.shelfRequested||q.retiringIssueId||!w||w.taskId!==root.id||w.workstreamId!==q.activeWorkstreamId||!Number.isSafeInteger(w.generation)||w.generation<1||!w.reporterId||!w.runId)
  fail("Exact selected delivery root and worker required");
 if(!Array.isArray(expected)||!expected.length||expected.length>20||!unique(expected)||expected[0]!==root.id||b&&(b.rootIssueId!==root.id||!Array.isArray(b.original)||!equal(b.original.map(x=>x.issueId),expected)))fail("Exact ordered selected batch scope required");
 const members=expected.map((id,n)=>{
  const i=s.issues?.find(x=>x.id===id&&x.projectId===p.id),a=i?.approval;
  if(!i||i.status!=="open"||i.retirement||!a||a.authority!=="authenticated-instance-owner"||a.draftRevision!==i.draftRevision||a.title!==i.title||a.body!==i.body||!equal(a.ownerSummary??null,i.ownerSummary??null)||!equal(a.target,i.target)||!equal(i.target,scopeTarget(p))||!time(a.approvedAt)||!i.external||i.external.state!=="open"||i.external.provider!==p.identity?.provider||i.external.repositoryId!==p.identity?.externalId||typeof i.external.externalId!=="string"||!i.external.externalId||
     n>0&&i.batchRootId!==root.id||b&&(b.original[n].draftRevision!==i.draftRevision||b.original[n].providerIssueId!==i.external.externalId))
   fail("Delivery member scope or approved revision changed");
  return {issue:i,binding:{issueId:i.id,draftRevision:i.draftRevision,externalId:i.external.externalId,approvedAt:a.approvedAt,title:a.title}};
 });
 if(members[0].issue!==root)fail("Delivery root is not the exact selected state record");
 return {worker:workerBinding(w),target:scopeTarget(p),members};
}
const binding=(scope)=>({worker:scope.worker,target:scope.target,members:scope.members.map(x=>x.binding)});
const runMatches=(run,scope)=>equal(run.scope,binding(scope));
function requireReporter(p,root,input,grant,now){
 const w=p.worker;
 if(input.type!=="delivery.practice"||input.projectId!==p.id||input.issueId!==root.id||!grant?.projects?.includes(p.id)||!grant.types?.includes("delivery.practice")||w?.reporterId!==grant.id||input.runId!==w?.runId||input.generation!==w?.generation)fail("Delivery evidence outside exact worker scope",403);
 identifier(input.reportId,"report ID");
 if(w.deliveryPolicyVersion!=null&&w.deliveryPolicyVersion!==VERSION)fail("Unsupported worker delivery policy version");
 if(w.deliveryWaveVersion!=null&&w.deliveryWaveVersion!==1)fail("Unsupported worker wave policy version");
 const late=input.phase==="test"&&w.phase==="succeeded"&&w.terminal?.outcome==="succeeded"&&Number.isSafeInteger(w.lastSeq)&&w.terminal.seq===w.lastSeq&&time(w.terminal.observedAt)&&time(w.terminal.recordedAt);
 if(!late&&(w.phase!=="running"||!time(w.leaseExpiresAt)||!time(w.lastHeartbeatAt)||Date.parse(w.lastHeartbeatAt)>Date.parse(now)||Date.parse(w.leaseExpiresAt)<=Date.parse(now)))fail("Delivery evidence requires a fresh executing worker lease");
 if(!time(w.startedAt)||!time(input.observedAt)||!time(now)||Math.abs(Date.parse(input.observedAt)-Date.parse(now))>60_000||Date.parse(input.observedAt)<Date.parse(w.startedAt))fail("Delivery observation time must be fresh and after worker start");
 if(late&&(!time(input.testedAt)||Date.parse(input.testedAt)>Date.parse(w.terminal.observedAt)||Date.parse(input.testedAt)>Date.parse(w.terminal.recordedAt)))fail("Late test evidence must have been executed within the exact successful worker lineage");
 return late;
}
// Explicit Markdown acceptance bullets are authoritative; all must have a
// separate literal trace. Legacy free-form approved scopes still use the
// provided literal criteria (no invented extraction or hidden requirements).
function explicitCriteria(body){
 const lines=body.split(/\r?\n/),start=lines.findIndex(l=>/^#{1,6}\s+Acceptance(?: Criteria)?\s*$/i.test(l.trim()));
 if(start<0)return [];
 const result=[];
 for(const line of lines.slice(start+1)){
  if(/^#{1,6}\s/.test(line.trim()))break;
  const m=line.match(/^[-*+]\s+(?:\[[ xX]\]\s+)?(.+)$/)||line.match(/^\d+[.)]\s+(.+)$/);
  if(m?.[1]?.trim())result.push(m[1].trim());
 }
 return result;
}
function completeExplicitCriteria(body,acceptance){
 const bullets=explicitCriteria(body),used=new Set();
 for(const bullet of bullets){
  const match=acceptance.find(a=>!used.has(a.id)&&(a.criterion===bullet||(a.criterion.length>=Math.min(80,bullet.length)&&bullet.includes(a.criterion))));
  if(!match)fail("Implementation plan omits a distinct explicit approved acceptance criterion");
  used.add(match.id);
 }
}
function planMember(m,exact){
 object(m,["issueId","draftRevision","externalId","scope","assumptions","risks","dependencies","acceptance","tasks","tests"]);
 if(m.issueId!==exact.binding.issueId||m.draftRevision!==exact.binding.draftRevision||m.externalId!==exact.binding.externalId)fail("Plan member scope or approved revision changed");
 const acceptance=arr(m.acceptance,"acceptance criteria",1,12).map(a=>{
  object(a,["id","criterion"]);const criterion=string(a.criterion,"approved acceptance criterion",500);
  if(!exact.issue.approval.body.includes(criterion))fail("Acceptance criterion must trace literally to the exact approved draft");
  return {id:identifier(a.id,"acceptance ID"),criterion};
 });
 const known=new Set(acceptance.map(a=>a.id));if(known.size!==acceptance.length)fail("Duplicate acceptance identity",400);completeExplicitCriteria(exact.issue.approval.body,acceptance);
 const taskIds=new Set(),tasks=arr(m.tasks,"ordered implementation tasks",1,12).map(t=>{
  object(t,["id","description","acceptanceIds","dependsOn"]);const id=identifier(t.id,"task ID");
  if(taskIds.has(id))fail("Duplicate task identity",400);
  const dependsOn=refs(t.dependsOn,taskIds,"earlier task dependency",0);taskIds.add(id);
  return {id,description:string(t.description,"task description",400),acceptanceIds:refs(t.acceptanceIds,known,"task acceptance ID"),dependsOn};
 });
 if(acceptance.some(a=>!tasks.some(t=>t.acceptanceIds.includes(a.id))))fail("Every approved criterion needs an ordered implementation task");
 const tests=arr(m.tests,"planned verification tests",1,12).map(t=>{
  object(t,["id","command","level","mode","acceptanceIds"]);if(!levels.has(t.level)||!["regression","verification"].includes(t.mode))fail("Invalid test level or mode",400);
  return {id:identifier(t.id,"test ID"),command:string(t.command,"executable project test command",400),level:t.level,mode:t.mode,acceptanceIds:refs(t.acceptanceIds,known,"test acceptance ID")};
 });
 if(!unique(tests.map(t=>t.id))||acceptance.some(a=>!tests.some(t=>t.acceptanceIds.includes(a.id))))fail("Every approved criterion needs a unique planned verification test");
 return {...exact.binding,scope:string(m.scope,"approved implementation scope",500),assumptions:list(m.assumptions,"assumption"),risks:list(m.risks,"risk"),dependencies:list(m.dependencies,"dependency"),acceptance,tasks,tests};
}
function planRecord(scope,input,now,waveVersion){
 object(input,[...COMMON,"baseline","members",...waveVersion===1?["constitution","specification","waves"]:[]]);
 if(waveVersion===1&&(!input.constitution||!input.specification||!input.waves))fail("Prospective constitution, specification and exact dependency-aware waves are required");
 object(input.baseline,["commit","tree","evidenceUrl"]);
 if(!sha(input.baseline.commit)||!sha(input.baseline.tree))fail("Plan requires exact baseline source commit and tree",400);
 const all=arr(input.members,"exact ordered plan members",scope.members.length,scope.members.length);
 const members=all.map((m,n)=>planMember(m,scope.members[n]));
 const run={scope:binding(scope),baseline:{commit:input.baseline.commit,tree:input.baseline.tree,evidenceUrl:url(input.baseline.evidenceUrl)},members,observedAt:iso(input.observedAt),recordedAt:iso(now),proofs:[]};
 if(waveVersion===1)run.execution=wavePlan(scope,run,input,now);return run;
}
function resultFields(input){
 if(exceptions.has(input.outcome)){
  if(input.stage!=="baseline"||input.exitCode!==undefined||input.logDigest!==undefined)fail("An honest baseline exception must not invent an exit code or test log digest");
  return {};
 }
 if(!["passed","failed"].includes(input.outcome)||!Number.isSafeInteger(input.exitCode)||input.exitCode<0||input.exitCode>255||input.outcome==="passed"&&input.exitCode!==0||input.outcome==="failed"&&input.exitCode===0||!digest(input.logDigest))fail("Actual passing or failing result requires the corresponding exit status and test log digest");
 return {exitCode:input.exitCode,logDigest:input.logDigest};
}
function forTest(store,run,memberId,testId,seen=new Set()){
 if(seen.has(run))fail("Invalid inherited delivery plan lineage");seen.add(run);
 const parent=run.inheritedFrom?findRun(store,run.inheritedFrom.worker):null;
 if(run.inheritedFrom&&!parent)fail("Retained inherited implementation plan is unavailable");
 const inherited=parent?forTest(store,parent,memberId,testId,seen).filter(x=>x.stage==="baseline").map(x=>({...x,inheritedFromWorker:x.inheritedFromWorker??parent.scope.worker})):[];
 return [...inherited,...run.proofs.filter(x=>x.memberId===memberId&&x.testId===testId)];
}
const lastBaseline=(rows)=>rows.findLast(x=>x.stage==="baseline");
function testRecord(store,run,input,now,late,waveAttribution=null){
 object(input,[...COMMON,"memberId","testId","testDigest","command","stage","outcome","sourceCommit","sourceTree","testedAt","evidenceUrl","detail","exitCode","logDigest",...run.execution?["taskId"]:[]]);
 const member=run.members.find(m=>m.issueId===input.memberId),test=member?.tests.find(t=>t.id===input.testId);
 if(!test||input.command!==test.command)fail("Test command and identity must match the exact implementation plan");
 if(!digest(input.testDigest)||!sha(input.sourceCommit)||!sha(input.sourceTree)||!stages.has(input.stage))fail("Invalid exact test digest, source or stage",400);
 if(!time(input.testedAt)||Date.parse(input.testedAt)<Date.parse(run.recordedAt)||Date.parse(input.testedAt)>Date.parse(input.observedAt))fail("Test time must follow recorded plan and precede the evidence observation");
 const allPrior=forTest(store,run,member.issueId,test.id),prior=waveAttribution?.taskId?allPrior.filter(x=>x.taskId===waveAttribution.taskId):allPrior,baseline=lastBaseline(prior);
 if(prior.length&&Date.parse(input.testedAt)<Date.parse(prior.at(-1).testedAt))fail("Test observations cannot replace newer evidence");
 const fields=resultFields(input);
 if(input.stage==="baseline"){
  if(input.sourceCommit!==run.baseline.commit||input.sourceTree!==run.baseline.tree)fail("Baseline report must use the exact planned baseline commit and tree");
  if(input.outcome==="passed")fail("A passing baseline cannot be reported as a failing-first test");
  if(input.outcome==="not_applicable"&&test.mode!=="verification")fail("Not-applicable baseline is only valid for planned verification rather than behavioral regression");
  if(input.outcome==="failed"&&test.mode!=="regression")fail("Failing-first proof belongs to a planned behavioral regression");
  if(input.outcome==="harness_change"&&(!baseline||baseline.outcome!=="failed"||baseline.testDigest===input.testDigest))fail("Harness change needs a different test digest and prior actual baseline failure proof");
  if(baseline&&baseline.testDigest===input.testDigest&&baseline.outcome==="failed"&&exceptions.has(input.outcome))fail("Do not replace actual baseline failure with an exception");
 }else{
  if(!baseline||baseline.testDigest!==input.testDigest)fail("Candidate must use the exact latest baseline test identity and digest");
  if(Date.parse(input.testedAt)<Date.parse(baseline.testedAt)||(!baseline.lateRecorded&&!baseline.inheritedFromWorker&&Date.parse(input.testedAt)<Date.parse(baseline.recordedAt)))fail("Candidate test time must follow the baseline execution and usual recorded observation");
  if(baseline.outcome==="failed"&&(input.sourceCommit===baseline.sourceCommit||input.sourceTree===baseline.sourceTree))fail("A genuine failing-first regression cannot pass on unchanged baseline source");
 }
 const proof={memberId:member.issueId,testId:test.id,testDigest:input.testDigest,stage:input.stage,outcome:input.outcome,sourceCommit:input.sourceCommit,sourceTree:input.sourceTree,testedAt:iso(input.testedAt),evidenceUrl:url(input.evidenceUrl),detail:string(input.detail,"actual test result or exception reason",500),...fields,...waveAttribution??{},...late?{lateRecorded:true}:{},observedAt:iso(input.observedAt),recordedAt:iso(now)};
 // Same exact event replay is handled by the outer scoped report ID; a different
 // ID must not fill the retained evidence with repeated unchanged observations.
 if(prior.some(p=>equal({...p,recordedAt:null,observedAt:null},{...proof,recordedAt:null,observedAt:null})))fail("Duplicate focused test evidence");
 return proof;
}
function checkSize(store,run){
 if(byteLength(run)>(run.execution?MAX_WAVE_RUN_BYTES:MAX_RUN_BYTES)||byteLength(store)>(run.execution?MAX_WAVE_RETAINED_BYTES:MAX_RETAINED_BYTES))fail("Delivery evidence exceeds the bounded record budget. Use concise per-member evidence and linked logs; reconcile without discarding prior evidence.");
}
// A qualified root keeps one independently immutable original-plan archive
// and the current maintenance delta. Storage verifies the archive digest on
// every scoped read; the reducer additionally binds its exact root/reporter.
function originalRuns(s,root,ref){
 const event=(s.events||[]).find(e=>e.id===ref?.eventId),a=event?.originalPlanArchive;
 if(!ref||!digest(ref.digest)||!event||event.type!=="agent.delivery.guide"||event.projectId!==root.projectId||event.entityId!==root.id||event.reporterId!==ref.reporterId||a?.version!==1||!equal(a.identity,ref)||!Array.isArray(a.runs)||!a.runs.length)fail("Exact immutable original plan archive unavailable");
 return a.runs;
}
const storeFor=(s,root)=>{
 const x=root.deliveryPractice;
 if(x===undefined)return {version:VERSION,runs:[]};
 if(x.version!==VERSION||!Array.isArray(x.runs))fail("Unsupported retained delivery evidence record");
 const store=structuredClone(x);
 const archived=[...x.originalPlanArchive?originalRuns(s,root,x.originalPlanArchive):[],...archivedPriorRuns(root,s.events||[])].sort((a,b)=>a.scope.worker.generation-b.scope.worker.generation);
 if(archived.some((r,n)=>n>0&&archived[n-1].scope.worker.generation>=r.scope.worker.generation)||archived.length&&store.runs.length&&archived.at(-1).scope.worker.generation>=store.runs[0].scope.worker.generation)fail("Retained plan generation lineage changed");
 store.runs=[...structuredClone(archived),...store.runs];
 return store;
};
function retainStore(s,root,store){
 const archived=[...store.originalPlanArchive?originalRuns(s,root,store.originalPlanArchive):[],...archivedPriorRuns(root,s.events||[])].sort((a,b)=>a.scope.worker.generation-b.scope.worker.generation);
 if(!archived.length)return store;
 if(!equal(store.runs.slice(0,archived.length),archived))fail("Immutable original plan lineage changed");
 return {...store,runs:store.runs.slice(archived.length)};
}
function findRun(store,worker){return store.runs.find(x=>equal(x.scope?.worker,worker))}
function currentRun(store,worker){
 const normal=findRun(store,worker),recovery=store.requalification;
 if(normal||!recovery||!equal(recovery.scope.worker,worker))return normal;
 const old=findRun(store,recovery.inheritedFrom.worker);if(!old)fail("Prior maintenance compatibility lineage unavailable");
 return {...old,scope:recovery.scope,recordedAt:recovery.recordedAt,observedAt:recovery.observedAt,inheritedFrom:recovery.inheritedFrom,proofs:recovery.proofs,compatibility:recovery.compatibility};
}
// Repeated maintenance keeps the original prospective plan immutable. The
// previous exact delta is archived in its ordinary, independently bounded
// report event in the same CAS transaction; a new current delta never copies
// the plan or treats a reviewed historical head as a new approval.
function requalification(s,p,root,scope,store,input,now,authority,archiveContext){
 object(input,[...COMMON,"priorTerminalEventId","priorCandidate","priorTree","mainCommit","mainTree","candidate","candidateTree","parents","prUrl","evidenceUrl","priorArchiveEventId"]);
 if(!authority||authority.projectId!==p.id||authority.sourceUrl!==p.sourceUrl||p.identity?.provider!=="github"||p.worker.deliveryWaveVersion!==1)fail("Exact maintenance recovery authority unavailable",403);
 if(findRun(store,scope.worker)||equal(store.requalification?.scope?.worker,scope.worker))fail("Maintenance requalification already recorded for exact worker");
 const prior=store.requalification;
 if(!prior&&input.priorArchiveEventId!==undefined)fail("Initial maintenance requalification cannot reference an existing archive");
 if(root.release)fail("Maintenance requalification cannot supersede a recorded release; reconcile its exact delivery first");
 for(const k of ["priorCandidate","priorTree","mainCommit","mainTree","candidate","candidateTree"])if(!sha(input[k])||input[k]!==authority[k])fail("Maintenance exact source authority changed");
 if(input.candidate===input.priorCandidate||input.candidateTree===input.priorTree||input.mainCommit===input.priorCandidate||input.mainCommit===input.candidate||input.mainCommit===authority.priorMain||!equal(input.parents,[input.priorCandidate,input.mainCommit]))fail("Maintenance candidate requires genuine changed source and exact ordered prior and main parents");
 if(input.prUrl!==authority.prUrl||scope.members.some(m=>m.issue.external.prUrl!==input.prUrl||m.issue.external.prHead!==input.candidate))fail("Maintenance same PR and current member candidate head required");
 const event=(s.events||[]).find(e=>e.id===input.priorTerminalEventId),worker=event?.worker;
 if(event?.type!=="agent.worker.lifecycle"||event.projectId!==p.id||event.entityId!=="issue:"+root.id||event.reporterId!==scope.worker.reporterId||worker?.reporterId!==scope.worker.reporterId||worker.taskId!==root.id||worker.workstreamId!==scope.worker.workstreamId||worker.generation!==scope.worker.generation-1||worker.phase!=="succeeded"||worker.terminal?.outcome!=="succeeded"||Date.parse(worker.terminal.recordedAt)>=Date.parse(p.worker.startedAt))fail("Exact prior terminal worker event required");
 const priorBinding=workerBinding(worker),old=prior?findRun(store,prior.inheritedFrom?.worker):findRun(store,priorBinding);
 if(!old?.execution||!equal(old.scope.target,scope.target)||!equal(old.scope.members,scope.members.map(m=>m.binding)))fail("Prior approved maintenance member scope or baseline changed");
 let historicalReview=null,archived=null,waveLineage=null,historicReviewLineage=null,directReview=false;
 if(root.pm){
   historicalReview=(s.pmReviews||[]).find(r=>r.id===root.pm.id);
   if(!historicalReview||historicalReview.projectId!==p.id||historicalReview.issueId!==root.id||historicalReview.revision!==root.pm.revision||historicalReview.candidate!==root.pm.candidate||historicalReview.status!=="superseded"||root.pm.status!=="superseded"||historicalReview.source?.prUrl!==input.prUrl||historicalReview.source?.provider!=="github"||historicalReview.source?.externalId!==root.external.externalId||historicalReview.source?.repositoryId!==p.identity.externalId||!equal(historicalReview.source?.target,root.target)||!["approved","pending","changes_requested"].includes(historicalReview.priorStatus))fail("Prior exact PM must be invalidated by the verified changed head before compatibility qualification");
   directReview=historicalReview.candidate===input.priorCandidate;
   if(directReview){
    if(historicalReview.supersededByHead!==input.candidate||historicalReview.releasePlan?.candidateTree!==input.priorTree)fail("Prior exact PM must be invalidated by the verified changed head before compatibility qualification");
   }else{
    // Genuine maintenance may qualify an intervening source without asking
    // the owner to approve an immediately obsolete intermediate candidate.
    // The old review remains historical; only the previous exact server-
    // qualified candidate and terminal can bridge the next transition.
    const pc=prior?.compatibility,carried=pc?.historicReviewLineage,ref=carried?.archive??pc?.previousQualification,history=archiveContext?.historicRecord,terminal=carried?.terminal??pc?.priorTerminal,terminalEventId=carried?.terminalEventId??pc?.priorTerminalEventId,firstSuccessor=carried?.firstSuccessor??pc?.candidate;
    if(!prior||historicalReview.priorStatus!=="approved"||!ref||ref.reviewId!==historicalReview.id||ref.candidate!==historicalReview.candidate||ref.candidateTree!==historicalReview.releasePlan?.candidateTree||historicalReview.supersededByHead!==firstSuccessor||!history||history.scope?.worker?.generation!==ref.generation||history.compatibility?.candidate!==ref.candidate||history.compatibility?.candidateTree!==ref.candidateTree||!terminal||terminal.outcome!=="succeeded")fail("Historical PM continuation lacks exact archived qualification and supersession lineage");
    if(carried){
     const predecessor=archiveContext?.previousRecord?.compatibility;
     if(!predecessor||!(predecessor.historicReviewLineage?equal(predecessor.historicReviewLineage,carried):predecessor.candidate===firstSuccessor&&equal(predecessor.previousQualification,ref)&&predecessor.priorTerminalEventId===terminalEventId&&equal(predecessor.priorTerminal,terminal)))fail("Historical PM continuation chain changed");
    }
    const terminalEvent=(s.events||[]).find(e=>e.id===terminalEventId),historicalWorker=terminalEvent?.worker;
    if(terminalEvent?.type!=="agent.worker.lifecycle"||terminalEvent.projectId!==p.id||terminalEvent.entityId!=="issue:"+root.id||terminalEvent.reporterId!==scope.worker.reporterId||historicalWorker?.phase!=="succeeded"||!equal(workerBinding(historicalWorker),history.scope.worker)||!equal(historicalWorker.terminal,terminal))fail("Historical PM terminal event changed");
    const historicalRoot={...root,deliveryPractice:{...root.deliveryPractice,requalification:history}},historicState={...s,issues:s.issues.map(i=>i===root?historicalRoot:i)};
    const snapshot=practiceSnapshot(historicState,{...p,worker:historicalWorker},historicalRoot,ref.candidate,ref.candidateTree,true);
    if(!equal(snapshot,historicalReview.deliveryPractice))fail("Historical PM qualification evidence changed");
    historicReviewLineage={archive:structuredClone(ref),terminalEventId,terminal:structuredClone(terminal),firstSuccessor};
   }
   const decision=historicalReview.decision;
   if(historicalReview.priorStatus==="pending"&&decision!==undefined&&decision!==null)fail("Historical pending PM cannot carry an owner decision");
   if(historicalReview.priorStatus!=="pending"&&(!decision||decision.authority!=="authenticated-instance-owner"||decision.outcome!==historicalReview.priorStatus||decision.candidate!==historicalReview.candidate||decision.revision!==historicalReview.revision||historicalReview.priorStatus==="approved"&&(decision.mergeAuthorized!==true||!equal(decision.releasePlan,historicalReview.releasePlan))||historicalReview.priorStatus==="changes_requested"&&decision.mergeAuthorized!==false))fail("Historical exact owner approval evidence changed");
  }
 if(prior){
  const pc=prior.compatibility;
  if(!equal(prior.scope.worker,priorBinding)||!equal(prior.scope.target,scope.target)||!equal(prior.scope.members,scope.members.map(m=>m.binding))||pc?.candidate!==input.priorCandidate||pc.candidateTree!==input.priorTree||pc.mainCommit!==authority.priorMain||pc.prUrl!==input.prUrl)fail("Exact previous maintenance qualification lineage changed");
  if(!archiveContext||!identifier(archiveContext.eventId,"maintenance archive event",100)||!digest(archiveContext.digest)||archiveContext.previousVerified!==true)fail("Immutable maintenance archive evidence is unavailable");
  if((pc.previousQualification?.eventId??undefined)!==input.priorArchiveEventId)fail("Previous exact maintenance archive identity changed");

  // Current provider receipts point at the new head. Verify historical
  // evidence only against its stored exact older terminal/candidate; never
  // issue a current merge scope from this historical read.
  const qualified=practiceSnapshot(s,{...p,worker},root,input.priorCandidate,input.priorTree,true);
  if(directReview&&!equal(qualified,historicalReview.deliveryPractice))fail("Historical PM qualification evidence changed");
  waveLineage=pc.waveLineage??{candidate:pc.priorCandidate,tree:pc.priorTree,terminal:structuredClone(pc.priorTerminal)};
  if(waveLineage.candidate!==old.execution.integratedCommit||waveLineage.tree!==old.execution.integratedTree)fail("Original exact integrated wave lineage changed");
  archived={eventId:archiveContext.eventId,digest:archiveContext.digest,generation:priorBinding.generation,candidate:input.priorCandidate,candidateTree:input.priorTree,reviewId:directReview?historicalReview.id:null};
 }else{
  if(old.baseline.commit!==authority.priorMain)fail("Prior approved maintenance member scope or baseline changed");
  const qualified=requirePractice(s,{...p,worker},root,input.priorCandidate,input.priorTree);
  if(directReview&&!equal(qualified,historicalReview.deliveryPractice))fail("Historical PM qualification evidence changed");
 }
 const compatibility={priorTerminalEventId:event.id,priorTerminal:structuredClone(worker.terminal),priorCandidate:input.priorCandidate,priorTree:input.priorTree,mainCommit:input.mainCommit,mainTree:input.mainTree,candidate:input.candidate,candidateTree:input.candidateTree,parents:structuredClone(input.parents),prUrl:input.prUrl,evidenceUrl:url(input.evidenceUrl),authority:authority.kind==="repository-coordinated-compatibility"?"repository-coordinated-compatibility":"owner-authorized-private-maintenance-release",...archived?{waveLineage:structuredClone(waveLineage),previousQualification:archived}:{},...historicalReview&&!archived?{previousReviewId:historicalReview.id}: {},...historicReviewLineage?{historicReviewLineage}:{}};
 store.requalification={scope:binding(scope),inheritedFrom:{worker:structuredClone(old.scope.worker),planRecordedAt:old.recordedAt},compatibility,recordedAt:iso(now),observedAt:iso(input.observedAt),proofs:[]};
 return {run:currentRun(store,scope.worker),...archived?{archive:{version:1,identity:archived,record:structuredClone(prior)}}:{}};
}
function frozen(value){if(value&&typeof value==="object"){for(const x of Object.values(value))frozen(x);Object.freeze(value)}return value}
export function practiceReport(s,p,root,input,now,grant,{maintenanceRecovery=null,archiveContext=null,priorPlanArchive=null}={}){
 const late=requireReporter(p,root,input,grant,now),scope=selectedScope(s,p,root),store=storeFor(s,root);
 let run=currentRun(store,scope.worker),proof,taskReceipt,archive;
 if(input.phase==="requalify"){({run,archive}=requalification(s,p,root,scope,store,input,now,maintenanceRecovery,archiveContext));}
 else if(input.phase==="plan"){
  if(run)fail("The implementation plan for this exact worker is already recorded");
  run=planRecord(scope,input,now,p.worker.deliveryWaveVersion);
  // A pre-existing PR must never be used to file a new retrospective plan.
  // A resumed generation may inherit the same exact approved earlier plan,
  // or an already-adopted PR can explicitly retain its original receipt.
  if(root.external.prHead){
   const earlier=store.runs.findLast(x=>x.scope?.worker?.generation<scope.worker.generation&&equal(x.scope.target,run.scope.target)&&equal(x.scope.members,run.scope.members)&&equal(x.baseline,run.baseline)&&equal(x.members,run.members)&&sameWavePlan(x.execution,run.execution));
   const a=root.adoption,old=a?.external,receiptAt=old?.receipt?.observedAt;
   if(earlier)run.inheritedFrom={worker:structuredClone(earlier.scope.worker),planRecordedAt:earlier.recordedAt};
   else if(root.approval.receiptOnly===true&&old?.prHead===root.external.prHead&&old.prUrl===root.external.prUrl&&time(receiptAt)&&Date.parse(receiptAt)<=Date.parse(p.worker.startedAt))
    run.preExistingAdoptedPR={candidate:old.prHead,prUrl:old.prUrl,observedAt:receiptAt};
   else fail("Implementation plan must be recorded before the newly designated PR; only exact prior plan inheritance or a previously approved adopted PR is supported");
  }
  store.runs.push(run);
 }else if(input.phase==="test"){
  if(!run||!runMatches(run,scope))fail("A recorded exact approved implementation plan is required before test evidence");
  let waveAttribution=null;
  if(run.execution){const matching=run.execution.tasks.filter(t=>t.memberId===input.memberId&&t.testIds.includes(input.testId)&&t.status==="running"&&t.claim);const finalCandidate=input.stage==="candidate"&&run.execution.tasks.every(t=>t.status==="integrated")&&input.sourceCommit===(run.compatibility?.candidate??run.execution.integratedCommit)&&input.sourceTree===(run.compatibility?.candidateTree??run.execution.integratedTree);
   if(finalCandidate){if(input.taskId!==undefined)fail("Combined final candidate tests are not an individual task observation");waveAttribution={combined:true};}
   else{const task=input.taskId===undefined&&matching.length===1?matching[0]:matching.find(t=>t.id===input.taskId);if(!task)fail("Wave test evidence requires an unambiguous exact claimed task before focused verification; supply the planned task ID for shared tests");waveAttribution={taskId:task.id};}}
  proof=testRecord(store,run,input,now,late,waveAttribution);run.proofs.push(proof);
 }else if(input.phase==="task"){
  if(!run||run.compatibility||!runMatches(run,scope)||!run.execution||p.worker.deliveryWaveVersion!==1)fail("Prospective exact constitution/specification/wave plan required before task execution evidence");
  taskReceipt=waveTaskReport(run,input,now,(memberId,testId)=>forTest(store,run,memberId,testId));
 }else fail("Unsupported delivery practice phase",400);
 let retained=retainStore(s,root,store);
 if(priorPlanArchive){
  const old=root.deliveryPractice?.runs;
  if(input.phase!=="plan"||!Array.isArray(old)||!old.length||!equal(retained.runs.slice(0,-1),old)||old.some(r=>r.scope?.worker?.generation>=scope.worker.generation))fail("Prior run archival requires exact older retained plans");
  retained={...retained,runs:[run],priorRunArchive:priorPlanArchive};
 }
 checkSize(retained,run.compatibility?{...store.requalification,execution:true}:run);root.deliveryPractice=retained;
 const detail=proof?{memberId:proof.memberId,testId:proof.testId,stage:proof.stage,outcome:proof.outcome}:taskReceipt??{memberIds:scope.members.map(m=>m.binding.issueId),...run.execution?{waveCount:run.execution.waves.length,taskCount:run.execution.tasks.length}: {}};
 return {event:{summary:input.phase==="requalify"?"Exact maintenance base reconciliation recorded; fresh combined tests required":proof?"Focused "+proof.stage+" test evidence: "+proof.outcome:taskReceipt?"Attributed execution task "+taskReceipt.op+": "+taskReceipt.status:"Exact approved implementation plan recorded before focused tests",context:{entityId:root.id,title:root.title,status:"recorded",evidenceUrl:proof?.evidenceUrl??taskReceipt?.evidenceUrl??run.baseline.evidenceUrl,deliveryPractice:{version:VERSION,phase:input.phase,runId:scope.worker.runId,generation:scope.worker.generation,...detail},...archive?{maintenanceArchive:archive}:{}}},receipt:{issueId:root.id,phase:input.phase,deliveryPolicyVersion:p.worker.deliveryPolicyVersion??null,...detail,executionPermit:false}};
}

export function requirePractice(s,p,root,candidate,candidateTree){return practiceSnapshot(s,p,root,candidate,candidateTree,false)}
function practiceSnapshot(s,p,root,candidate,candidateTree,historicalHead){
 if(p.worker?.deliveryPolicyVersion==null)return null; // Existing started workers are not retroactively requalified.
 if(p.worker.deliveryPolicyVersion!==VERSION)fail("Unsupported worker delivery policy version");
 if(!sha(candidate)||!sha(candidateTree))fail("Delivery qualification requires exact candidate commit and tree");
 const scope=selectedScope(s,p,root),store=storeFor(s,root),run=currentRun(store,scope.worker);
 if(!run||!runMatches(run,scope))fail("Missing exact approved implementation plan for current worker");
 if(p.worker.phase!=="succeeded"||p.worker.terminal?.outcome!=="succeeded"||!Number.isSafeInteger(p.worker.lastSeq)||p.worker.terminal.seq!==p.worker.lastSeq||!time(p.worker.terminal.observedAt)||!time(p.worker.terminal.recordedAt))fail("Delivery qualification requires exact terminal worker success");
 checkSize(retainStore(s,root,store),run.compatibility?{...store.requalification,execution:true}:run);
 if(run.compatibility&&(candidate!==run.compatibility.candidate||candidateTree!==run.compatibility.candidateTree||scope.members.some(m=>(!historicalHead&&m.issue.external.prHead!==candidate)||m.issue.external.prUrl!==run.compatibility.prUrl)))fail("Maintenance exact current candidate source changed");
 const execution=p.worker.deliveryWaveVersion===1?requireWaves(run,run.compatibility?{...p,worker:{terminal:run.compatibility.waveLineage?.terminal??run.compatibility.priorTerminal}}:p,run.compatibility?.waveLineage?.candidate??run.compatibility?.priorCandidate??candidate,run.compatibility?.waveLineage?.tree??run.compatibility?.priorTree??candidateTree):null;
 const members=run.members.map(m=>{
  const exact=scope.members.find(a=>a.binding.issueId===m.issueId);
  // The immutable owner revision is the source of truth. Never duplicate the
  // large technical issue body into this evidence record.
  if(!exact||m.acceptance.some(a=>!exact.issue.approval.body.includes(a.criterion)))fail("Approved acceptance scope changed");completeExplicitCriteria(exact.issue.approval.body,m.acceptance);
  return {...m,tests:m.tests.map(t=>{
   const rows=forTest(store,run,m.issueId,t.id),baseline=lastBaseline(rows);
   if(!baseline)fail("Missing baseline evidence for "+m.issueId+" / "+t.id);
   if(!digest(baseline.testDigest)||baseline.sourceCommit!==run.baseline.commit||baseline.sourceTree!==run.baseline.tree||![...exceptions,"failed"].includes(baseline.outcome)||baseline.outcome==="not_applicable"&&t.mode!=="verification"||baseline.outcome==="failed"&&(t.mode!=="regression"||!Number.isSafeInteger(baseline.exitCode)||baseline.exitCode===0||!digest(baseline.logDigest))||exceptions.has(baseline.outcome)&&(baseline.exitCode!==undefined||baseline.logDigest!==undefined))fail("Retained baseline evidence does not have an honest exact result");
   const green=rows.findLast(x=>x.stage==="candidate"&&x.sourceCommit===candidate&&x.sourceTree===candidateTree&&(!execution||x.combined===true));
   if(!green)fail("Missing exact candidate test evidence for "+m.issueId+" / "+t.id);
   if(green.outcome!=="passed"||green.exitCode!==0||!digest(green.logDigest))fail("Latest exact candidate test failed or has no passing result");
   if(green.testDigest!==baseline.testDigest||Date.parse(green.testedAt)<Date.parse(baseline.testedAt)||(!baseline.lateRecorded&&!baseline.inheritedFromWorker&&Date.parse(green.testedAt)<Date.parse(baseline.recordedAt))||Date.parse(green.testedAt)>Date.parse(p.worker.terminal.observedAt)||Date.parse(green.testedAt)>Date.parse(p.worker.terminal.recordedAt))fail("Exact candidate does not match current baseline digest or recorded test order");
   return {...t,baseline:structuredClone(baseline),candidate:structuredClone(green)};
  })};
 });
 const snapshot={version:VERSION,worker:scope.worker,source:scope.target,planRecordedAt:run.recordedAt,...run.inheritedFrom?{inheritedFrom:run.inheritedFrom}:{},...run.preExistingAdoptedPR?{preExistingAdoptedPR:run.preExistingAdoptedPR}:{},baseline:run.baseline,candidate,candidateTree,members,...execution?{execution}:{},...run.compatibility?{compatibility:run.compatibility}:{},executionPermit:false};
 if(byteLength(snapshot)>(execution?MAX_WAVE_RUN_BYTES:MAX_RUN_BYTES))fail("Exact delivery snapshot exceeds bounded PM evidence budget");
 return frozen(structuredClone(snapshot));
}
