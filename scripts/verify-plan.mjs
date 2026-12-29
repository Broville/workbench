import {execFileSync} from 'node:child_process';
import {readFileSync,appendFileSync,writeFileSync,mkdirSync} from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const exact=/^[0-9a-f]{40}$/;
const workflow='.github/workflows/verify.yml';
const runPolicy='full-verify-v1: hosted ubuntu-latest/macos-latest; Node 22; pinned lock; exact workflow';
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
const api=(route)=>JSON.parse(execFileSync('gh',['api',route],{encoding:'utf8',timeout:15000,maxBuffer:8*1024*1024}));
const markdown=p=>/^(README\.md|AGENTS\.md|mac\/README\.md|docs\/[^/]+\.md|skills\/workbench\/SKILL\.md)$/.test(p);
const portableOnly=p=>/^(tests\/[^/]+\.test\.mjs|scripts\/qa-[a-z-]+-browser\.mjs|scripts\/qa-browser\.mjs|web\/(app\.js|index\.html|styles\.css|action-keys\.mjs|activity\.mjs|attachments\.mjs|markdown\.mjs))$/.test(p);
export function classify(paths,{known=true,providerUnrestricted=false}={}){
  if(!known||!providerUnrestricted||!Array.isArray(paths)||!paths.length)return{portable:'full',native:'full',reason:'Unknown inputs or provider context; full suites'};
  if(paths.every(markdown))return{portable:'docs',native:'skip',reason:'Markdown-only change; documentation checks'};
  if(paths.every(p=>markdown(p)||portableOnly(p)))return{portable:'full',native:'skip',reason:'Portable-only leaf changes; native runtime inputs unchanged'};
  return{portable:'full',native:'full',reason:'Shared, native, workflow, dependency or unknown input changed'};
}
export function qualifiedProof({proof,run,job,artifact,tree,workflowBlob,prNumber,lane,now=Date.now()}){
  if(!proof||!run||!job||!artifact||!exact.test(tree)||!exact.test(workflowBlob))return false;
  return run.event==='pull_request'&&run.status==='completed'&&run.conclusion==='success'&&run.path===workflow&&
    run.pull_requests?.some(p=>p.number===prNumber)&&run.run_attempt===proof.attempt&&String(run.id)===proof.runId&&
    job.name===lane&&job.status==='completed'&&job.conclusion==='success'&&job.steps?.some(s=>s.name==='Seal full qualification provenance'&&s.conclusion==='success')&&
    artifact.name===`qualified-${lane}`&&!artifact.expired&&artifact.workflow_run?.id===run.id&&
    proof.lane===lane&&proof.tree===tree&&proof.workflowBlob===workflowBlob&&proof.policy===runPolicy&&proof.pr===prNumber&&
    exact.test(proof.checkedCommit)&&proof.runnerOS===(lane==='native'?'macOS':'Linux')&&typeof proof.runnerImage==='string'&&proof.runnerImage.length>0&&
    /^v22\./.test(proof.node)&&typeof proof.toolchain==='string'&&proof.toolchain.length>0&&
    Number.isFinite(Date.parse(run.updated_at))&&now>=Date.parse(run.updated_at)&&now-Date.parse(run.updated_at)<=7*86400000;
}
function verifiedUnrestricted(repo,baseRef){
  try{const branch=api(`repos/${repo}/branches/${encodeURIComponent(baseRef)}`),rules=api(`repos/${repo}/rulesets?includes_parents=true&per_page=100`);return branch.protected===false&&Array.isArray(rules)&&rules.length===0}
  catch{return false}
}
function priorProof(repo,prNumber,tree,workflowBlob,lane){
  try{
    const runs=api(`repos/${repo}/actions/workflows/verify.yml/runs?event=pull_request&status=success&per_page=30`).workflow_runs;
    for(const run of runs||[]){
      if(!run.pull_requests?.some(p=>p.number===prNumber)||run.path!==workflow)continue;
      const jobs=api(`repos/${repo}/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`).jobs;
      const job=jobs?.find(j=>j.name===lane&&j.conclusion==='success');if(!job)continue;
      const artifacts=api(`repos/${repo}/actions/runs/${run.id}/artifacts?per_page=100`).artifacts;
      const artifact=artifacts?.find(a=>a.name===`qualified-${lane}`&&!a.expired);if(!artifact||artifact.size_in_bytes>65536)continue;
      const zip=execFileSync('gh',['api',`repos/${repo}/actions/artifacts/${artifact.id}/zip`],{timeout:15000,maxBuffer:65536});
      mkdirSync('.tmp',{recursive:true});const zipPath=`.tmp/qualification-${lane}.zip`;writeFileSync(zipPath,zip);
      const proof=JSON.parse(execFileSync('unzip',['-p',zipPath,'qualification.json'],{encoding:'utf8',timeout:5000,maxBuffer:16384}));
      // Verify actual historical checked merge commit exists and has the attested tree and workflow blob.
      if(!qualifiedProof({proof,run,job,artifact,tree,workflowBlob,prNumber,lane}))continue;
      const history=api(`repos/${repo}/git/commits/${proof.checkedCommit}`);
      if(history.tree?.sha!==tree)continue;
      return {runId:run.id,jobId:job.id,artifactId:artifact.id,checkedCommit:proof.checkedCommit};
    }
  }catch(e){console.log(`No reusable ${lane} proof: ${e.message.split('\n')[0]}`)}
  return null;
}
export function candidateRange(kind,event,sha,parents,isAncestor){
  if(kind==='pull_request'&&parents.length===2&&exact.test(parents[0])&&parents[1]===event.pull_request?.head?.sha)return{base:parents[0],known:true};
  if(kind==='push'&&event.after===sha&&exact.test(event.before||'')&&!/^0+$/.test(event.before)&&isAncestor(event.before,sha))return{base:event.before,known:true};
  return{base:null,known:false};
}
export function exactMergedPR(prs,sha,base,parents){
  if(parents.length!==2||parents[0]!==base)return null;
  const matches=(Array.isArray(prs)?prs:[]).filter(p=>p.merged_at&&p.merge_commit_sha===sha&&p.base?.ref==='main'&&p.head?.sha===parents[1]);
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
      const pr=exactMergedPR(api(`repos/${repo}/commits/${sha}/pulls`),sha,base,parents);
      if(pr)for(const lane of ['portable','native']) if(plan[lane]==='full'){
        const proof=priorProof(repo,pr.number,tree,workflowBlob,lane);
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
