import {execFileSync} from 'node:child_process';
import {readFileSync,appendFileSync,writeFileSync,mkdirSync} from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';

const exact=/^[0-9a-f]{40}$/;
const workflow='.github/workflows/verify.yml';
const runPolicy='full-verify-v1: hosted ubuntu-latest/macos-latest; Node 22; pinned lock; exact workflow';
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
const api=(route)=>JSON.parse(execFileSync('gh',['api',route],{encoding:'utf8',timeout:15000,maxBuffer:8*1024*1024}));
const markdown=p=>/^(README\.md|AGENTS\.md|mac\/README\.md|docs\/[^/]+\.md|skills\/workbench\/SKILL\.md)$/.test(p);
// Exact read-only web presentation leaves and their unit tests. Do not infer
// native independence from a directory or filename: core imports web/activity
// and web/action-keys, and web/app includes authorization and shared contracts.
const portableLeaves=new Set(['web/manager-office.mjs','web/patch-notes.mjs','web/workshop-list.mjs',
  'tests/manager-office.test.mjs','tests/patch-notes.test.mjs','tests/workshop-list.test.mjs']);
const portableOnly=p=>portableLeaves.has(p);
export function classify(paths,{known=true,providerUnrestricted=false}={}){
  if(!known||!providerUnrestricted||!Array.isArray(paths)||!paths.length)return{portable:'full',native:'full',reason:'Unknown inputs or provider context; full suites'};
  if(paths.every(markdown))return{portable:'docs',native:'skip',reason:'Markdown-only change; documentation checks'};
  if(paths.every(p=>markdown(p)||portableOnly(p)))return{portable:'full',native:'skip',reason:'Portable-only leaf changes; native runtime inputs unchanged'};
  return{portable:'full',native:'full',reason:'Shared, native, workflow, dependency or unknown input changed'};
}
// The immutable merge commit associates one canonical PR. The run-list association array
// may legitimately become empty after closure; a conflicting nonempty array never qualifies.
export function runMatchesPR(run,pr,repositoryId){
  if(!run||!pr||!Number.isSafeInteger(repositoryId)||repositoryId<1||pr.base?.repo?.id!==repositoryId||
    pr.head?.repo?.id!==repositoryId||!exact.test(pr.head?.sha||'')||
    !Number.isSafeInteger(pr.number)||pr.number<1||!pr.merged_at)return false;
  const associated=run.pull_requests;
  return run.event==='pull_request'&&run.status==='completed'&&run.conclusion==='success'&&run.path===workflow&&
    run.repository?.id===repositoryId&&run.head_repository?.id===repositoryId&&run.head_sha===pr.head.sha&&
    Number.isSafeInteger(run.id)&&run.id>0&&Number.isSafeInteger(run.run_attempt)&&run.run_attempt>0&&
    Array.isArray(associated)&&(associated.length===0||
      (associated.length===1&&associated[0].number===pr.number));
}
const time=x=>Date.parse(x);
function within(value,start,end){
  return Number.isFinite(time(value))&&Number.isFinite(time(start))&&Number.isFinite(time(end))&&time(start)<=time(value)&&time(value)<=time(end);
}
// GitHub's step timestamps are whole seconds, while the uploaded artifact's
// recorded creation can be the next second after the successful action log.
// A single-second mismatch is admissible ONLY when the same authenticated job
// log positively binds the exact action, artifact, size, digest and upload.
function skewCandidate(artifact,upload,job){
  return time(artifact?.created_at)===time(upload?.completed_at)+1000&&
    within(artifact?.created_at,upload?.started_at,job?.completed_at);
}
function artifactTiming(artifact,upload,job,jobLog){
  if(within(artifact.created_at,upload.started_at,upload.completed_at))return 'step';
  if(!skewCandidate(artifact,upload,job)||typeof jobLog!=='string'||
     !Number.isSafeInteger(artifact.id)||artifact.id<1||!Number.isSafeInteger(artifact.size_in_bytes)||artifact.size_in_bytes<1||
     !/^sha256:[0-9a-f]{64}$/.test(artifact.digest||''))return null;
  const expected=['##[group]Run actions/upload-artifact@v6','  name: '+artifact.name,
    '  path: .tmp/qualification/qualification.json',
    'SHA256 digest of uploaded artifact zip is '+artifact.digest.slice(7),
    'Artifact '+artifact.name+'.zip successfully finalized. Artifact ID '+artifact.id,
    'Artifact '+artifact.name+' has been successfully uploaded! Final size is '+artifact.size_in_bytes+' bytes. Artifact ID is '+artifact.id];
  const rows=jobLog.split(/\r?\n/).map(line=>line.match(/^\uFEFF?(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+Z) (.*)$/)).filter(Boolean);
  let previous=-1,previousTime=-Infinity;
  for(const message of expected){
    const matches=rows.map((row,index)=>({row,index})).filter(({row})=>row[2]===message&&
      time(row[1])>=time(upload.started_at)&&time(row[1])<time(upload.completed_at)+1000);
    if(matches.length!==1||matches[0].index<=previous||time(matches[0].row[1])<previousTime)return null;
    previous=matches[0].index;previousTime=time(matches[0].row[1]);
  }
  return 'job-log';
}
export function qualifiedProof({proof,run,job,artifact,archiveDigest,history,tree,workflowBlob,pr,repositoryId,base,lane,jobLog,now=Date.now()}){
  if(!proof||!run||!job||!artifact||!history||!exact.test(tree)||!exact.test(workflowBlob)||!exact.test(base)||
     !runMatchesPR(run,pr,repositoryId)||!['native','portable'].includes(lane))return false;
  const seals=job.steps?.filter(s=>s.name==='Seal full qualification provenance')||[];
  const seal=seals.length===1?seals[0]:null;
  const uploads=job.steps?.filter(s=>s.number===seal?.number+1&&s.name==='Run actions/upload-artifact@v6')||[];
  const upload=uploads.length===1?uploads[0]:null;
  const parentSHAs=history.parents?.map(p=>p.sha);
  return run.run_attempt===proof.attempt&&String(run.id)===proof.runId&&
    job.run_id===run.id&&job.run_attempt===run.run_attempt&&job.head_sha===run.head_sha&&
    job.name===lane&&job.status==='completed'&&job.conclusion==='success'&&
    seal?.status==='completed'&&seal.conclusion==='success'&&upload?.status==='completed'&&upload.conclusion==='success'&&
    within(seal.started_at,job.started_at,job.completed_at)&&within(seal.completed_at,seal.started_at,job.completed_at)&&
    within(upload.started_at,seal.completed_at,job.completed_at)&&within(upload.completed_at,upload.started_at,job.completed_at)&&
    artifact.name===`qualified-${lane}`&&artifact.expired===false&&artifact.workflow_run?.id===run.id&&
    artifact.workflow_run.repository_id===repositoryId&&artifact.workflow_run.head_repository_id===repositoryId&&
    artifact.workflow_run.head_sha===run.head_sha&&Boolean(artifactTiming(artifact,upload,job,jobLog))&&
    /^sha256:[0-9a-f]{64}$/.test(artifact.digest||'')&&archiveDigest===artifact.digest&&
    proof.lane===lane&&proof.tree===tree&&proof.workflowBlob===workflowBlob&&proof.policy===runPolicy&&proof.pr===pr.number&&
    exact.test(proof.checkedCommit)&&history.sha===proof.checkedCommit&&history.tree?.sha===tree&&
    parentSHAs?.length===2&&parentSHAs[0]===base&&parentSHAs[1]===pr.head.sha&&
    proof.runnerOS===(lane==='native'?'macOS':'Linux')&&typeof proof.runnerImage==='string'&&proof.runnerImage.length>0&&
    /^v22\./.test(proof.node)&&typeof proof.toolchain==='string'&&proof.toolchain.length>0&&
    Number.isFinite(time(run.updated_at))&&now>=time(run.updated_at)&&now-time(run.updated_at)<=7*86400000&&
    time(run.updated_at)<=time(pr.merged_at);
}
function verifiedUnrestricted(repo,baseRef){
  try{const branch=api(`repos/${repo}/branches/${encodeURIComponent(baseRef)}`),rules=api(`repos/${repo}/rulesets?includes_parents=true&per_page=100`);return branch.protected===false&&Array.isArray(rules)&&rules.length===0}
  catch{return false}
}
// Exact head lookup avoids the recent-run-window problem. Independently bind the
// provider's current run detail and exact attempt job to the downloaded sealed ZIP.
export function priorProof(repo,pr,repositoryId,base,tree,workflowBlob,lane,{get=api,download=id=>execFileSync('gh',['api',`repos/${repo}/actions/artifacts/${id}/zip`],{timeout:15000,maxBuffer:65536}),unpack,readJobLog=id=>execFileSync('gh',['api',`repos/${repo}/actions/jobs/${id}/logs`],{encoding:'utf8',timeout:15000,maxBuffer:8*1024*1024}),now=Date.now()}={}){
  try{
    const result=get(`repos/${repo}/actions/workflows/verify.yml/runs?event=pull_request&status=success&head_sha=${pr.head.sha}&per_page=100`);
    for(const candidate of result.workflow_runs||[]){
      if(!runMatchesPR(candidate,pr,repositoryId))continue;
      const run=get(`repos/${repo}/actions/runs/${candidate.id}`);
      if(!runMatchesPR(run,pr,repositoryId)||run.id!==candidate.id||run.run_attempt!==candidate.run_attempt)continue;
      const jobs=get(`repos/${repo}/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`).jobs;
      const matches=jobs?.filter(j=>j.name===lane)||[];if(matches.length!==1)continue;
      const job=matches[0];if(job.conclusion!=='success')continue;
      const artifacts=get(`repos/${repo}/actions/runs/${run.id}/artifacts?per_page=100`).artifacts;
      const candidates=artifacts?.filter(a=>a.name===`qualified-${lane}`&&!a.expired)||[];
      if(candidates.length!==1)continue;
      const artifact=candidates[0];if(!Number.isSafeInteger(artifact.size_in_bytes)||artifact.size_in_bytes<=0||artifact.size_in_bytes>65536)continue;
      const zip=download(artifact.id);
      const archiveDigest='sha256:'+createHash('sha256').update(zip).digest('hex');
      if(archiveDigest!==artifact.digest)continue;
      let proof;
      if(unpack)proof=unpack(zip);
      else{
        mkdirSync('.tmp',{recursive:true});const zipPath=`.tmp/qualification-${lane}.zip`;writeFileSync(zipPath,zip);
        // Only a unique qualification.json entry is admissible.
        const members=execFileSync('unzip',['-Z1',zipPath],{encoding:'utf8',timeout:5000,maxBuffer:16384}).trim().split('\n');
        if(members.length!==1||members[0]!=='qualification.json')continue;
        proof=JSON.parse(execFileSync('unzip',['-p',zipPath,'qualification.json'],{encoding:'utf8',timeout:5000,maxBuffer:16384}));
      }
      if(!exact.test(proof?.checkedCommit||''))continue;
      const history=get(`repos/${repo}/git/commits/${proof.checkedCommit}`);
      const seal=job.steps?.find(s=>s.name==='Seal full qualification provenance'),upload=job.steps?.find(s=>s.number===seal?.number+1&&s.name==='Run actions/upload-artifact@v6');
      const jobLog=skewCandidate(artifact,upload,job)?readJobLog(job.id):undefined;
      if(!qualifiedProof({proof,run,job,artifact,archiveDigest,history,tree,workflowBlob,pr,repositoryId,base,lane,jobLog,now}))continue;
      return {runId:run.id,attempt:run.run_attempt,jobId:job.id,artifactId:artifact.id,artifactDigest:archiveDigest,checkedCommit:proof.checkedCommit,artifactTiming:artifactTiming(artifact,upload,job,jobLog)};
    }
  }catch(e){console.log(`No reusable ${lane} proof: ${e.message.split('\n')[0]}`)}
  return null;
}
export function candidateRange(kind,event,sha,parents,isAncestor){
  if(kind==='pull_request'&&parents.length===2&&exact.test(parents[0])&&parents[1]===event.pull_request?.head?.sha)return{base:parents[0],known:true};
  if(kind==='push'&&event.after===sha&&exact.test(event.before||'')&&!/^0+$/.test(event.before)&&isAncestor(event.before,sha))return{base:event.before,known:true};
  return{base:null,known:false};
}
export function exactMergedPR(prs,sha,base,parents,repositoryId){
  if(!Number.isSafeInteger(repositoryId)||repositoryId<1||parents.length!==2||parents[0]!==base||!exact.test(base)||!exact.test(sha)||!exact.test(parents[1]))return null;
  const matches=(Array.isArray(prs)?prs:[]).filter(p=>p.merged_at&&p.merge_commit_sha===sha&&p.base?.ref==='main'&&p.base.repo?.id===repositoryId&&p.head?.repo?.id===repositoryId&&p.head.sha===parents[1]);
  return matches.length===1?matches[0]:null;
}
function main(){
  const event=JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH,'utf8')),kind=process.env.GITHUB_EVENT_NAME;
  const sha=git('rev-parse','HEAD'),tree=git('rev-parse','HEAD^{tree}'),workflowBlob=git('rev-parse',`HEAD:${workflow}`);
  if(sha!==process.env.GITHUB_SHA)throw Error('Checkout does not match actual workflow candidate');
  const repo=process.env.GITHUB_REPOSITORY,parents=git('show','-s','--format=%P',sha).split(' ');
  const {base,known}=candidateRange(kind,event,sha,parents,(before,after)=>{try{git('merge-base','--is-ancestor',before,after);return true}catch{return false}});
  const paths=known?execFileSync('git',['diff','--name-only','-z','--no-renames',base,sha],{encoding:'utf8'}).split('\0').filter(Boolean):[];
  const baseRef=kind==='pull_request'?event.pull_request?.base?.ref:kind==='push'&&event.ref==='refs/heads/main'?'main':null;
  const unrestricted=Boolean(baseRef)&&verifiedUnrestricted(repo,baseRef);
  const plan=classify(paths,{known,providerUnrestricted:unrestricted});
  const reuse={};
  if(kind==='push'&&known&&unrestricted&&parents.length===2&&parents[0]===base){
    try{
      const repositoryId=Number(process.env.GITHUB_REPOSITORY_ID);
      const pr=exactMergedPR(api(`repos/${repo}/commits/${sha}/pulls?per_page=100`),sha,base,parents,repositoryId);
      const direct=pr?api(`repos/${repo}/pulls/${pr.number}`):null;
      if(direct?.merged===true&&exactMergedPR([direct],sha,base,parents,repositoryId))for(const lane of ['portable','native']) if(plan[lane]==='full'){
        const proof=priorProof(repo,direct,repositoryId,base,tree,workflowBlob,lane);
        if(proof){plan[lane]='reuse';reuse[lane]=proof}
      }
    }catch(e){console.log(`Exact merge evidence unavailable: ${e.message.split('\n')[0]}`)}
  }
  const record={sha,tree,workflowBlob,event:kind,base,paths,providerUnrestricted:unrestricted,...plan,reuse};
  mkdirSync('.tmp',{recursive:true});writeFileSync('.tmp/verify-plan.json',JSON.stringify(record,null,2)+'\n');console.log(JSON.stringify(record,null,2));
  if(process.env.GITHUB_OUTPUT)appendFileSync(process.env.GITHUB_OUTPUT,`portable=${plan.portable}\nnative=${plan.native}\nbase=${base||""}\n`);
  if(process.env.GITHUB_STEP_SUMMARY)appendFileSync(process.env.GITHUB_STEP_SUMMARY,`## Exact verification plan\nChecked tree: \`${tree}\`\n\nPortable: **${plan.portable}**; native: **${plan.native}**. ${plan.reason}\n\n${Object.entries(reuse).map(([l,p])=>`- Reused hosted ${l} proof: https://github.com/${repo}/actions/runs/${p.runId}/job/${p.jobId}`).join('\n')}\n`);
}
function seal(lane){
  if(!['portable','native'].includes(lane))throw Error('Unknown lane');
  const event=JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH,'utf8'));
  const checkedCommit=git('rev-parse','HEAD');if(checkedCommit!==process.env.GITHUB_SHA)throw Error('Changed checkout');
  const proof={lane,runId:process.env.GITHUB_RUN_ID,attempt:Number(process.env.GITHUB_RUN_ATTEMPT),pr:event.pull_request?.number??null,checkedCommit,tree:git('rev-parse','HEAD^{tree}'),workflowBlob:git('rev-parse',`HEAD:${workflow}`),policy:runPolicy,node:process.version,runnerOS:process.env.RUNNER_OS,runnerImage:process.env.ImageVersion||process.env.ImageOS||'',toolchain:lane==='native'?execFileSync('xcodebuild',['-version'],{encoding:'utf8'}).trim():process.platform+' '+process.arch};
  if(!proof.runnerImage||!/^v22\./.test(proof.node))console.log('Full suite executed, but runner/toolchain provenance incomplete; this proof will not be reusable.');
  mkdirSync('.tmp/qualification',{recursive:true});writeFileSync('.tmp/qualification/qualification.json',JSON.stringify(proof,null,2)+'\n');
}
export function docsLinks(filename,body,files){
  const failures=[];let fenced=false;
  for(const line of body.split('\n')){
    if(/^\s*(```|~~~)/.test(line)){fenced=!fenced;continue}if(fenced)continue;
    for(const m of line.matchAll(/\]\(<?([^\s)>]+)>?(?:\s+"[^"]*")?\)/g)){
      const raw=m[1];if(/^(?:[a-z][a-z0-9+.-]*:|#|\/)/i.test(raw))continue;
      let target;try{target=path.posix.normalize(path.posix.join(path.posix.dirname(filename),decodeURIComponent(raw.split('#')[0])))}catch{failures.push(raw);continue}
      if(!files.some(p=>p===target||p.startsWith(target.replace(/\/$/,'')+'/')))failures.push(raw);
    }
  }return failures;
}
function docs(){
  const base=process.env.VERIFY_BASE,sha=git('rev-parse','HEAD');
  if(!exact.test(base||'')||sha!==process.env.GITHUB_SHA)throw Error('Missing exact docs candidate');
  const paths=execFileSync('git',['diff','--name-only','-z','--no-renames',base,sha],{encoding:'utf8'}).split('\0').filter(Boolean);
  const plan={paths};const files=git('ls-files').split('\n');
  if(!paths.length||!paths.every(markdown))throw Error('Not an exact docs-only plan');
  const errors=[];for(const f of files.filter(markdown)){const links=docsLinks(f,readFileSync(f,'utf8'),files);errors.push(...links.map(l=>`${f}: ${l}`))}
  if(errors.length)throw Error('Missing relative documentation links:\n'+errors.join('\n'));console.log(`Documentation links verified across all tracked Markdown after ${plan.paths.length} changed paths`);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  if(process.argv[2]==='seal')seal(process.argv[3]);else if(process.argv[2]==='docs')docs();else main();
}
