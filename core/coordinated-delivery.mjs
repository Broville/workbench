import {validateDependencies} from "./issue-dependencies.mjs";
import {githubReadError} from "./github-app-auth.mjs";
import {APIError} from './state.mjs';
import {COORDINATION_REF,commitToken,hashToken,validateCoordination,stable,publicCoordinationHash as H} from './repository-coordination.mjs';
const fail=(message,status=409)=>{throw new APIError(message,status)};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const scopeRoot=(s,p,payload)=>{
 const root=s.issues?.find(i=>i.id===p.queueControl?.activeIssueId&&i.projectId===p.id);
 const id=payload.taskId??payload.issueId;
 return root&&(id===root.id||p.queueControl?.activeBatch?.issueIds?.includes(id))?root:null;
};
const origin=value=>{try{const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password)fail('Exact HTTPS target required');return u.origin}catch{fail('Exact HTTPS target required')}};
export const teamCoordinationId=id=>H('workbench-team-v1:'+id);
export const runCoordinationId=id=>H('workbench-run-v1:'+id);
export const stagingCoordinationId=url=>H('workbench-stage-v1:'+origin(url));
export const targetCoordinationId=(plan,repositoryId)=>H('workbench-target-v1:'+(plan?.policy==='source-only-after-pm'?'source-only:'+repositoryId:origin(plan?.target?.origin??plan?.site?.origin)));
export const reviewCoordinationDigest=r=>H(JSON.stringify(stable({id:r.id,revision:r.revision,candidate:r.candidate,tree:r.releasePlan?.candidateTree,source:r.source?.prUrl,decisionAt:r.decision?.createdAt,policy:r.releasePlan?.policy})));
export const releaseCoordinationDigest=r=>H(JSON.stringify(stable({candidate:r.candidate,verification:r.verification})));
const boundedResponse=async response=>{if(!response.ok||!response.body)fail('Provider coordination read unavailable',503);const reader=response.body.getReader();let size=0,parts=[];for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>512*1024){await reader.cancel();fail('Provider coordination response exceeds bounds',503)}parts.push(value)}const bytes=new Uint8Array(size);let at=0;for(const value of parts){bytes.set(value,at);at+=value.length}try{return JSON.parse(new TextDecoder().decode(bytes))}catch{fail('Invalid provider coordination response',503)}};
// Server-owned read-only provider verifier. No agent-supplied URL, token,
// source SHA or ledger contents are accepted as authority. A private repo
// requires an already configured read-only provider credential, otherwise
// fails closed. Public repos use the actual unauthenticated GitHub API.
export function createGitHubCoordinationReader({fetcher=fetch,token=null,refreshToken=null,clock=()=>new Date().toISOString(),sleep=ms=>new Promise(r=>setTimeout(r,ms))}={}){
 return async (project,{compatibility=null,merge=null,releaseCheck=null,queueCheck=false}={})=>{
  const u=new URL(project.sourceUrl);if(project.identity?.provider!=='github'||u.origin!=='https://github.com'||u.username||u.password||u.search||u.hash||!/^\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/?$/.test(u.pathname))fail('Exact registered GitHub source required',403);
  const repo=u.pathname.replace(/\/$/,''),base='https://api.github.com/repos'+repo,headers={Accept:'application/vnd.github+json','User-Agent':'Workbench-Coordination','X-GitHub-Api-Version':'2022-11-28',...token?{Authorization:'Bearer '+token}:{}};
  // The API client uses only the exact registered repo and provider-controlled
  // object hashes, never redirects or caller-controlled URLs.
  let refreshed=null;
  const get=async suffix=>{
   // Success path and exact proof count are unchanged. Retry only a failed GET,
   // never the surrounding delivery action or a completed proof step.
   let response,attempt=0;const request=async()=>fetcher(base+suffix,{method:'GET',headers:{...headers},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(6000)});
   for(;;){
    try{response=await request()}catch{if(attempt++===0){await sleep(250);continue}throw new APIError('GitHub verification temporarily unavailable; retry the same uncompleted observation',503,{reason:'github_unavailable',retryable:true,ownerInputRequired:false})}
    if(response.ok)return await boundedResponse(response);
    const error=githubReadError(response,Date.parse(clock()),!!headers.Authorization);
    if(response.status===401&&refreshToken&&attempt++===0){
     if(!refreshed)refreshed=Promise.resolve().then(refreshToken);
     const next=await refreshed;if(typeof next!=='string'||!next)throw error;
     headers.Authorization='Bearer '+next;try{await response.body?.cancel()}catch{};continue;
    }
    const retryMs=Date.parse(error.details?.retryAt)-Date.parse(clock());
    if(error.details?.reason==='github_throttled'&&retryMs>0&&retryMs<=2000&&attempt++===0){try{await response.body?.cancel()}catch{};await sleep(retryMs);continue}
    if([502,503,504].includes(response.status)&&!response.headers.get('retry-after')&&attempt++===0){try{await response.body?.cancel()}catch{};await sleep(250);continue}
    try{await response.body?.cancel()}catch{};throw error;
   }
  };
  const identity=await get('');if(String(identity.id)!==project.identity.externalId)fail('Provider repository identity mismatch',403);
  const ref=async name=>{const x=await get('/git/ref/'+name);if(x.ref!=='refs/'+name||x.object?.type!=='commit'||!commitToken(x.object.sha))fail('Invalid provider coordination ref',503);return x.object.sha};
  const [head,main]=await Promise.all([ref(COORDINATION_REF.slice(5)),ref('heads/main')]);
  const commit=await get('/git/commits/'+head);if(commit.sha!==head||!commitToken(commit.tree?.sha))fail('Invalid provider ledger commit',503);
  const tree=await get('/git/trees/'+commit.tree.sha);if(tree.sha!==commit.tree.sha||tree.truncated||!Array.isArray(tree.tree)||tree.tree.length!==1||tree.tree[0].path!=='ledger.json'||tree.tree[0].type!=='blob'||tree.tree[0].mode!=='100644'||!commitToken(tree.tree[0].sha))fail('Invalid provider ledger tree',503);
  const blob=await get('/git/blobs/'+tree.tree[0].sha);if(blob.sha!==tree.tree[0].sha||blob.encoding!=='base64'||typeof blob.content!=='string'||blob.size>256*1024)fail('Invalid provider ledger blob',503);
  let data;try{data=Uint8Array.from(atob(blob.content.replace(/\s/g,'')),c=>c.charCodeAt(0))}catch{fail('Invalid provider ledger encoding',503)}
  if(data.length!==blob.size)fail('Provider ledger byte length mismatch',503);const prefix=new TextEncoder().encode('blob '+data.length+'\0'),all=new Uint8Array(prefix.length+data.length);all.set(prefix);all.set(data,prefix.length);
  const actual=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-1',all)),x=>x.toString(16).padStart(2,'0')).join('');if(actual!==blob.sha)fail('Provider ledger blob digest mismatch',503);
  let state;try{state=validateCoordination(JSON.parse(new TextDecoder().decode(data)),project.identity.externalId)}catch{fail('Invalid provider coordination ledger',503)}
  let compatibilityProof=null,premergeProof=null,mainTree=null;
  if(queueCheck){const object=await get("/git/commits/"+main);if(object.sha!==main||!commitToken(object.tree?.sha))fail("Exact current queue source tree required");mainTree=object.tree.sha}
  if(compatibility){
   const {priorCandidate,priorTree,mainCommit,mainTree,candidate,candidateTree,parents,prUrl}=compatibility;
   if(![priorCandidate,priorTree,mainCommit,mainTree,candidate,candidateTree].every(commitToken)||mainCommit!==main||!same(parents,[priorCandidate,mainCommit]))fail('Exact ordinary compatibility main and ordered parents required');
   const pr=new URL(prUrl),match=pr.pathname.match(/^\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/([1-9][0-9]*)$/);
   if(pr.origin!=='https://github.com'||pr.username||pr.password||pr.search||pr.hash||!match||'/'+match[1]+'/'+match[2]!==repo)fail('Exact existing provider PR required');
   const [old,current,next,pull]=await Promise.all([get('/git/commits/'+priorCandidate),get('/git/commits/'+mainCommit),get('/git/commits/'+candidate),get('/pulls/'+match[3])]);
   if(old.sha!==priorCandidate||old.tree?.sha!==priorTree||current.sha!==mainCommit||current.tree?.sha!==mainTree||next.sha!==candidate||next.tree?.sha!==candidateTree||!same(next.parents?.map(x=>x.sha),parents)||pull.html_url!==prUrl||pull.state!=='open'||pull.head?.sha!==candidate||pull.base?.ref!=='main'||String(pull.base?.repo?.id)!==project.identity.externalId)fail('Provider compatibility commit trees, parents or designated PR changed');
   compatibilityProof={priorCandidate,priorTree,mainCommit,mainTree,candidate,candidateTree,parents,prUrl};
  }
  if(releaseCheck){
   const pr=new URL(releaseCheck.prUrl),m=pr.pathname.match(/^\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/([1-9][0-9]*)$/);
   if(pr.origin!=='https://github.com'||pr.username||pr.password||pr.search||pr.hash||!m||'/'+m[1]+'/'+m[2]!==repo||!commitToken(releaseCheck.candidate))fail('Exact current designated PR required');
   // GitHub includes changed-file patches on page one regardless of commit
   // page size. Only ancestry metadata is needed, including for an empty
   // page two. Keep the existing response bound and final exact ref checks.
   const [pull,comparison]=await Promise.all([get('/pulls/'+m[3]),get('/compare/'+main+'...'+releaseCheck.candidate+'?per_page=1&page=2')]);
   const samePull=pull.html_url===releaseCheck.prUrl&&pull.state==='open'&&pull.head?.sha===releaseCheck.candidate&&pull.base?.ref==='main'&&String(pull.base?.repo?.id)===project.identity.externalId;
   if(releaseCheck.mode==='defer_premerge'){
    const object=await get('/git/commits/'+releaseCheck.candidate),base=comparison.merge_base_commit?.sha;
    if(!samePull||pull.merged!==false||!commitToken(releaseCheck.candidateTree)||object.sha!==releaseCheck.candidate||object.tree?.sha!==releaseCheck.candidateTree||comparison.status!=='diverged'||!Number.isSafeInteger(comparison.ahead_by)||comparison.ahead_by<1||!Number.isSafeInteger(comparison.behind_by)||comparison.behind_by<1||!commitToken(base)||base===main||base===releaseCheck.candidate)fail('Exact open unmerged premerge candidate and genuine changed main required');
    premergeProof={prUrl:releaseCheck.prUrl,candidate:releaseCheck.candidate,tree:releaseCheck.candidateTree,main,mergeBase:base,ahead:comparison.ahead_by,behind:comparison.behind_by,status:comparison.status};
   }else if(!samePull||comparison.merge_base_commit?.sha!==main||comparison.behind_by!==0||!['ahead','identical'].includes(comparison.status))fail('Latest provider main is not in exact designated candidate; compatibility requalification required');
  }
  if(merge){
   if(!commitToken(merge.mainSha)||merge.mainSha!==main||!commitToken(merge.candidate)||!commitToken(merge.mainTree))fail('Exact provider current-main merge identity required');
   const pr=new URL(merge.prUrl),match=pr.pathname.match(/^\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/([1-9][0-9]*)$/);if(pr.origin!=='https://github.com'||pr.username||pr.password||pr.search||pr.hash||!match||'/'+match[1]+'/'+match[2]!==repo)fail('Exact provider merge PR required');
   const [object,pull]=await Promise.all([get('/git/commits/'+main),get('/pulls/'+match[3])]);
   if(object.sha!==main||object.tree?.sha!==merge.mainTree||!same(object.parents?.map(x=>x.sha),merge.parents)||pull.merged!==true||pull.merge_commit_sha!==main||pull.head?.sha!==merge.candidate||String(pull.base?.repo?.id)!==project.identity.externalId)fail('Provider actual merge evidence changed');
  }
  const [afterHead,afterMain]=await Promise.all([ref(COORDINATION_REF.slice(5)),ref('heads/main')]);if(afterHead!==head||afterMain!==main)fail('Provider coordination or main changed during read; reconcile',409);
  return {head,main,state,observedAt:clock(),compatibilityProof,premergeProof,...queueCheck?{mainTree}:{}};
 };
}
const defaultReader=createGitHubCoordinationReader();
const needsStep=x=>x.type==='worker.lifecycle'&&['start','success','recover_ack','resume_ack'].includes(x.op)||x.type==='delivery.practice'&&['plan','requalify'].includes(x.phase)||x.type==='pm.showcase'||x.type==='pm.merge_scope'||x.type==='pm.evidence_scope'||x.type==='release.record'&&x.phase!=='blocked'||x.type==='issue.adapter'&&(x.op==='close_scope'||x.op==='lookup'&&x.receipt?.state==='closed');
export async function authorizeCoordinatedOperation(state,payload,{now,reader=defaultReader,grant}={}){
 if(payload.type==='issue.queue'&&['requeue_select','requeue_batch'].includes(payload.op)||payload.type==='issue.dependencies'&&state.projects.some(p=>p.id===payload.projectId&&p.queueControl?.activeIssueId===payload.issueId)){
  const p=state.projects.find(x=>x.id===payload.projectId),old=state.issues.find(i=>i.id===p?.queueControl?.activeIssueId&&i.projectId===p.id);
  if(!p||!old||!grant?.projects?.includes(p.id)||!grant.types?.includes(payload.type))fail('Exact selected scope required',403);
  if(p.queueControl.revision!==payload.queueRevision||payload.type==='issue.queue'&&payload.activeIssueId!==old.id)fail('Queue revision or selected identity changed');
  if(payload.type==='issue.dependencies')validateDependencies(state,old,payload.dependencies);
  if(p.identity?.provider!=='github')return {queueUnclaimed:true};
  if(old.workflowCoordination?.work||old.workflowCoordination?.stage||old.workflowCoordination?.release)fail('Retained provider work/fence requires reconciliation');
  let snapshot;try{snapshot=await reader(p,{queueCheck:payload.op==="requeue_batch"})}catch(e){if(e instanceof APIError)throw e;fail('Independent repository coordination read unavailable',503)}
  if(!snapshot||!commitToken(snapshot.head)||!commitToken(snapshot.main)||!snapshot.observedAt||!Number.isFinite(Date.parse(snapshot.observedAt))||Math.abs(Date.parse(now)-Date.parse(snapshot.observedAt))>60000)fail('Fresh independent repository coordination read required');
  let ledger;try{ledger=validateCoordination(snapshot.state,p.identity.externalId)}catch{fail('Invalid independently read coordination ledger',503)}
  const teamId=p.workflowTeam?.id?await teamCoordinationId(p.workflowTeam.id):null,ids=(p.queueControl.activeBatch?.issueIds??[old.id]).map(id=>state.issues.find(i=>i.id===id&&i.projectId===p.id)?.external?.externalId);
  if(ledger.work.some(w=>w.teamId===teamId||w.issueIds.some(id=>ids.includes(id)))||ledger.staging.some(w=>w.teamId===teamId)||ledger.queue.some(w=>w.teamId===teamId)||ledger.release?.teamId===teamId)fail('Retained provider claim or fence prevents automatic requeue');
  return {queueUnclaimed:true,head:snapshot.head,main:snapshot.main,mainTree:snapshot.mainTree,observedAt:snapshot.observedAt};
 }
 if(payload.type==="issue.plan"&&payload.source){
  const p=state.projects.find(x=>x.id===payload.projectId);if(!p||!grant?.projects?.includes(p.id)||!grant.types?.includes(payload.type))fail("Exact project source required",403);
  let snapshot;try{snapshot=await reader(p,{queueCheck:true})}catch(e){if(e instanceof APIError)throw e;fail("Independent repository source read unavailable",503)}
  if(!snapshot||!commitToken(snapshot.head)||!commitToken(snapshot.main)||!commitToken(snapshot.mainTree)||!snapshot.observedAt||!Number.isFinite(Date.parse(snapshot.observedAt))||Math.abs(Date.parse(now)-Date.parse(snapshot.observedAt))>60000||snapshot.main!==payload.source.commit||snapshot.mainTree!==payload.source.tree)fail("Fresh independently verified current source required");
  try{validateCoordination(snapshot.state,p.identity.externalId)}catch{fail("Invalid independently read coordination ledger",503)}
  return {queueSource:true,head:snapshot.head,main:snapshot.main,mainTree:snapshot.mainTree,observedAt:snapshot.observedAt};
 }
 if(!needsStep(payload))return null;
 const p=state.projects.find(x=>x.id===payload.projectId);if(!p)return null;
 const root=scopeRoot(state,p,payload);if(!root?.workflow?.coordinationRequired)return null; // exact older selected work retained, not retroactively stamped
 if(root.workflow.version!==2||root.workflow.teamId!==p.workflowTeam?.id||p.identity?.provider!=='github')fail('Invalid selected team coordination contract',403);
 if(!grant?.projects?.includes(p.id)||!grant.types?.includes(payload.type))fail('Report outside coordination scope',403);
 if(payload.type!=='worker.lifecycle'&&payload.type!=='issue.adapter'&&p.worker?.reporterId!==grant.id)fail('Coordination report outside exact worker scope',403);
 const rid=payload.type==='worker.lifecycle'?payload.runId:p.worker?.runId;if(!rid)fail('Exact selected worker coordination required');
 const teamId=await teamCoordinationId(root.workflow.teamId),runId=await runCoordinationId(rid);
 const memberIds=p.queueControl.activeBatch?.issueIds??[root.id],external=memberIds.map(id=>state.issues.find(i=>i.id===id&&i.projectId===p.id)?.external?.externalId);
 let snapshot;try{snapshot=await reader(p,{compatibility:payload.type==='delivery.practice'&&payload.phase==='requalify'?payload:null,merge:payload.type==='release.record'&&payload.phase==='merged'?payload.merge:null,releaseCheck:payload.type==='release.record'&&payload.phase==='defer_premerge'?{mode:'defer_premerge',prUrl:root.external?.prUrl,candidate:payload.candidate,candidateTree:root.release?.plan?.candidateTree}:payload.type==='pm.merge_scope'?{prUrl:payload.prUrl,candidate:payload.candidate}:payload.type==='pm.showcase'&&payload.candidateType!=='evidence_only'?{prUrl:root.external?.prUrl,candidate:payload.candidate}:null})}catch(e){if(e instanceof APIError)throw e;fail('Independent repository coordination read unavailable',503)}
 if(!snapshot||!commitToken(snapshot.head)||!commitToken(snapshot.main)||!snapshot.observedAt||!Number.isFinite(Date.parse(snapshot.observedAt))||Math.abs(Date.parse(now)-Date.parse(snapshot.observedAt))>60000)fail('Fresh independent repository coordination claim required');
 let ledger;try{ledger=validateCoordination(snapshot.state,p.identity.externalId)}catch{fail('Invalid independently read coordination ledger',503)}const work=ledger.work.find(x=>x.teamId===teamId&&x.runId===runId);
 if(!work||!same(work.issueIds,external))fail('Exact selected provider member coordination claim required');
 if(Date.parse(work.expiresAt)<=Date.parse(now)&&!(payload.type==='issue.adapter'||payload.type==='release.record'&&payload.phase==='verified'))fail('Provider work claim expired; reconcile exact retained claim');
 const proof={version:1,head:snapshot.head,main:snapshot.main,observedAt:snapshot.observedAt,work:{teamId,runId,fence:work.fence,main:work.main,expiresAt:work.expiresAt,issueIds:[...work.issueIds]},stage:null,release:null};
 if(payload.type==='worker.lifecycle'&&payload.op==='start'&&work.main!==snapshot.main||payload.type==='delivery.practice'&&payload.phase==='plan'&&(payload.baseline?.commit!==snapshot.main||work.main!==snapshot.main))fail('Latest provider main changed; exact compatibility plan required');
 if(payload.type==='delivery.practice'&&payload.phase==='plan'){
  const unknown=await H('path:*'),paths=(payload.waves?.tasks||[]).flatMap(t=>t.paths??[]);
  if(!paths.length||paths.some(x=>typeof x!=='string'||x.length>240||x.includes('..')))fail('Bounded planned path scopes required for coordination');
  for(const path of paths){
   const bits=path.split('/'),prefixes=await Promise.all(bits.map((_,n)=>H('path:'+bits.slice(0,n+1).join('/'))));
   if(!work.paths.some(x=>x.exact===unknown||prefixes.includes(x.exact)))fail('Planned repository path outside exact shared work reservation');
  }
 }
 if(payload.type==='delivery.practice'&&payload.phase==='requalify'){
  const v=snapshot.compatibilityProof,keys=['priorCandidate','priorTree','mainCommit','mainTree','candidate','candidateTree','parents','prUrl'];
  if(!v||keys.some(k=>!same(v[k],payload[k]))||work.main!==snapshot.main||payload.mainCommit!==snapshot.main||root.external?.prHead!==payload.candidate||root.external?.prUrl!==payload.prUrl||ledger.release?.teamId===teamId||ledger.queue.some(x=>x.teamId===teamId))fail('Exact independently observed normal compatibility lineage required; defer release slot first');
  const prev=root.deliveryPractice?.requalification?.compatibility,earlier=(root.deliveryPractice?.runs||[]).findLast(x=>x.scope?.worker?.generation===p.worker.generation-1);
  const priorMain=prev?.mainCommit??earlier?.baseline?.commit;if(!commitToken(priorMain))fail('Prior exact plan baseline unavailable for compatibility');
  // No owner authority inferred from the provider. The existing reducer
  // independently requires exact prior terminal and superseded review, preserves
  // historical approval, and demands fresh qualification before new PM.
  proof.compatibilityAuthority={kind:'repository-coordinated-compatibility',projectId:p.id,sourceUrl:p.sourceUrl,priorMain,...v};
  return proof;
 }
 if(payload.type==='pm.showcase'){
  if(payload.candidateType==='evidence_only'||payload.releasePlan?.policy==='source-only-after-pm')return proof;
  const knownStage=(p.guide?.environments||[]).some(x=>['canary','staging'].includes(String(x).toLowerCase()))||(p.guideLink?.observation?.coverage||[]).some(x=>['canary','staging'].includes(String(x.environment).toLowerCase())&&x.status!=='historical')||state.pmReviews?.some(x=>x.projectId===p.id&&x.appUrl&&x.candidateType!=='evidence_only'&&x.releasePlan?.policy!=='source-only-after-pm');
  if(!payload.appUrl&&!knownStage&&Array.isArray(payload.artifactIds)&&payload.artifactIds.length){proof.preview={mode:'verified-private-artifact',candidate:payload.candidate,tree:payload.releasePlan?.candidateTree,observedAt:snapshot.observedAt};return proof;}
  const target=await stagingCoordinationId(payload.appUrl),stage=ledger.staging.find(x=>x.target===target&&x.teamId===teamId&&x.runId===runId&&x.fence===work.fence&&x.candidate===payload.candidate&&x.tree===payload.releasePlan?.candidateTree);
  if(!stage)fail('Exact team Staging target and candidate reservation required');proof.stage={...stage,targetOrigin:origin(payload.appUrl),observedAt:snapshot.observedAt};return proof;
 }
 if(payload.type==='pm.evidence_scope')return proof;
 if(payload.type==='pm.merge_scope'||payload.type==='release.record'||payload.type==='issue.adapter'){
  const review=state.pmReviews?.find(r=>r.id===root.pm?.id&&r.issueId===root.id);
  if(!review||review.status!=='approved'||review.decision?.authority!=='authenticated-instance-owner'||review.decision.outcome!=='approved')fail('Exact approved current review required');
  if(payload.type==='issue.adapter'){
   if(review.candidateType==='evidence_only'||review.evidenceManifest&&!review.releasePlan)return proof;
   if(root.release?.phase!=='verified'||!root.release.verification)fail('Actual verified delivery required before coordinated closure');
   if(ledger.release?.teamId===teamId||ledger.queue.some(x=>x.teamId===teamId))fail('Finish retained verified release slot before provider closure');
   const receipt=await releaseCoordinationDigest(root.release),actor=ledger.actors.find(a=>a.teamId===teamId&&a.runId===runId);
   if(!actor||actor.op!=='release.finish'||actor.receipt!==receipt)fail('Exact verified release finish receipt required before closure');return proof;
  }
  if(review.id!==payload.id||review.revision!==payload.revision||review.candidate!==payload.candidate||review.decision.mergeAuthorized!==true||!review.releasePlan)fail('Exact approved review and release plan required');
  const reviewHash=await reviewCoordinationDigest(review),target=await targetCoordinationId(review.releasePlan,p.identity.externalId),slot=ledger.release;
  if(payload.type==='release.record'&&payload.phase==='defer_premerge'){
   const v=snapshot.premergeProof,old=root.release;
   if(!old||old.phase!=='blocked'||old.reviewId!==review.id||old.revision!==review.revision||old.candidate!==review.candidate||!same(old.plan,review.releasePlan)||!v||v.prUrl!==review.source.prUrl||v.candidate!==review.candidate||v.tree!==review.releasePlan.candidateTree||v.main!==snapshot.main||v.status!=='diverged'||!Number.isSafeInteger(v.ahead)||v.ahead<1||!Number.isSafeInteger(v.behind)||v.behind<1||!commitToken(v.mergeBase)||v.mergeBase===v.main||v.mergeBase===v.candidate||work.main!==snapshot.main||slot||ledger.queue.some(x=>x.teamId===teamId))fail('Exact deferred unmerged premerge scope, retained claim and empty release slot required');
   if(review.appUrl&&review.releasePlan.policy!=='source-only-after-pm'){
    const stageTarget=await stagingCoordinationId(review.appUrl),stage=ledger.staging.find(x=>x.target===stageTarget&&x.teamId===teamId&&x.runId===runId&&x.fence===work.fence&&x.candidate===review.candidate&&x.tree===review.releasePlan.candidateTree);if(!stage)fail('Exact approved Staging reservation required before premerge reconciliation');proof.stage={...stage,targetOrigin:origin(review.appUrl),observedAt:snapshot.observedAt};
   }
   proof.premerge={...v,review:reviewHash,target};return proof;
  }
  if(!slot||slot.teamId!==teamId||slot.runId!==runId||slot.fence!==work.fence||slot.candidate!==review.candidate||slot.tree!==review.releasePlan.candidateTree||slot.review!==reviewHash||slot.target!==target)fail('Exact approved review repository release slot required');
  if(payload.type==='pm.merge_scope'){
   if(slot.merged||slot.main!==snapshot.main)fail('Latest main compatibility must be rechecked before merge');
   // The tested shared Staging candidate stays reserved through the human PM
   // decision and exact premerge check. Owner decisions themselves stay local;
   // provider unavailability never silently replaces or grants an approval.
   if(review.appUrl&&review.releasePlan.policy!=='source-only-after-pm'){
    const target=await stagingCoordinationId(review.appUrl);if(!ledger.staging.some(x=>x.target===target&&x.teamId===teamId&&x.runId===runId&&x.fence===work.fence&&x.candidate===review.candidate&&x.tree===review.releasePlan.candidateTree))fail('Approved Staging candidate reservation no longer current; reconcile before release');
   }
  }
  else {const merged=payload.phase==='merged'?payload.merge?.mainSha:root.release?.merge?.mainSha;if(!slot.merged||slot.merged!==snapshot.main||slot.merged!==merged)fail('Exact actual merged main must remain under retained release slot');}
  proof.release={...slot};return proof;
 }
 return proof;
}
export function retainCoordinationProof(state,payload,proof){
 if(!proof||proof.queueUnclaimed||proof.queueSource)return;const p=state.projects.find(x=>x.id===payload.projectId),root=scopeRoot(state,p,payload);if(!root)return;
 const prior=root.workflowCoordination??{},safe={...proof};delete safe.compatibilityAuthority;delete safe.premerge;root.workflowCoordination={...prior,...safe,...proof.stage?{}:prior.stage?{stage:prior.stage}:{},...proof.release?{}:prior.release?{release:prior.release}:{}};
}
