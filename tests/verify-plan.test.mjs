import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';import assert from 'node:assert/strict';
import {classify,qualifiedProof,docsLinks,candidateRange,exactMergedPR,priorProof,runMatchesPR} from '../scripts/verify-plan.mjs';
const allowed={known:true,providerUnrestricted:true};
test('known docs and portable leaf changes avoid native only when provider unrestricted',()=>{
  assert.deepEqual([classify(['docs/usage.md','README.md'],allowed).portable,classify(['docs/usage.md'],allowed).native],['docs','skip']);
  for(const paths of [['web/manager-office.mjs'],['web/patch-notes.mjs','tests/patch-notes.test.mjs'],['web/manager-office.mjs','docs/usage.md']]){
    const p=classify(paths,allowed);assert.equal(p.portable,'full');assert.equal(p.native,'skip');
  }
  for(const path of ['web/app.js','web/activity.mjs','web/action-keys.mjs','web/attachments.mjs','tests/ci-policy.test.mjs','tests/access.test.mjs','scripts/qa-pipeline-browser.mjs','web/unknown.mjs','core/state.mjs','server/local.mjs','mac/Sources/main.swift','web/field-guide/index.html','web/assets/workbench-icon.png','scripts/guide-fixture.mjs','.github/workflows/verify.yml','package-lock.json','new-runtime-file.md','scripts/verify-plan.mjs','mac/build.sh']){
    const p=classify([path],allowed);assert.equal(p.portable,'full');assert.equal(p.native,'full',path);
  }
  for(const options of [{known:false,providerUnrestricted:true},{known:true,providerUnrestricted:false},{}])assert.equal(classify(['README.md'],options).native,'full');
  assert.equal(classify([],allowed).native,'full');
});
const tree='a'.repeat(40),workflowBlob='b'.repeat(40),checkedCommit='c'.repeat(40),base='d'.repeat(40),head='e'.repeat(40),repositoryId=123,now=Date.parse('2026-12-29T20:00:00Z');
const digest='sha256:'+'f'.repeat(64),stamp='2026-12-29T19:00:00Z';
function evidence(lane='native'){
  return {tree,workflowBlob,base,repositoryId,lane,now,archiveDigest:digest,
    pr:{number:55,merged_at:'2026-12-29T19:10:00Z',base:{repo:{id:repositoryId}},head:{repo:{id:repositoryId},sha:head}},
    run:{event:'pull_request',status:'completed',conclusion:'success',path:'.github/workflows/verify.yml',pull_requests:[],head_sha:head,repository:{id:repositoryId},head_repository:{id:repositoryId},run_attempt:2,id:100,updated_at:stamp},
    job:{id:101,run_id:100,run_attempt:2,head_sha:head,name:lane,status:'completed',conclusion:'success',started_at:stamp,completed_at:stamp,steps:[{name:'Seal full qualification provenance',status:'completed',conclusion:'success',number:10,started_at:stamp,completed_at:stamp},{name:'Run actions/upload-artifact@v6',status:'completed',conclusion:'success',number:11,started_at:stamp,completed_at:stamp}]},
    artifact:{id:102,name:'qualified-'+lane,expired:false,created_at:stamp,size_in_bytes:100,digest,workflow_run:{id:100,repository_id:repositoryId,head_repository_id:repositoryId,head_sha:head}},
    history:{sha:checkedCommit,tree:{sha:tree},parents:[{sha:base},{sha:head}]},
    proof:{lane,runId:'100',attempt:2,pr:55,checkedCommit,tree,workflowBlob,policy:'full-verify-v1: hosted ubuntu-latest/macos-latest; Node 22; pinned lock; exact workflow',runnerOS:lane==='native'?'macOS':'Linux',runnerImage:'20261228.1',node:'v22.16.0',toolchain:lane==='native'?'Xcode 27.3':'linux x64'}};
}
test('exact successful hosted proof accepts empty closed-PR association only with positive immutable PR and attempt binding',()=>{
  assert.equal(qualifiedProof(evidence()),true);assert.equal(qualifiedProof(evidence('portable')),true);
  const populated=evidence();populated.run.pull_requests=[{number:55}];assert.equal(qualifiedProof(populated),true);
  for(const change of [
    e=>e.run.conclusion='failure',e=>e.job.conclusion='cancelled',e=>e.job.steps=[],e=>e.job.steps[0].conclusion='skipped',
    e=>e.run.event='push',e=>delete e.run.pull_requests,e=>e.run.pull_requests=[{number:56}],e=>e.run.pull_requests=[{number:55},{number:56}],e=>e.run.run_attempt=3,
    e=>e.run.head_sha=base,e=>e.run.head_repository.id=999,e=>e.run.repository.id=999,e=>e.pr.head.repo.id=999,e=>e.pr.head.sha=base,
    e=>e.job.run_id=999,e=>e.job.run_attempt=1,e=>e.job.head_sha=base,e=>e.job.steps[1].conclusion='skipped',e=>e.job.steps[1].name='Run actions/upload-artifact@v4',
    e=>e.artifact.expired=true,e=>e.artifact.workflow_run.id=101,e=>e.artifact.name='qualified-portable',
    e=>e.artifact.workflow_run.head_sha=base,e=>e.artifact.workflow_run.repository_id=999,e=>e.artifact.workflow_run.head_repository_id=999,e=>e.artifact.created_at='2026-12-29T18:59:59Z',e=>e.archiveDigest='sha256:'+'a'.repeat(64),
    e=>e.history.parents[1].sha=base,e=>e.history.parents[0].sha=head,e=>e.history.tree.sha=base,e=>e.history.sha=base,
    e=>e.tree='d'.repeat(40),e=>e.workflowBlob='d'.repeat(40),e=>e.proof.runnerOS='Linux',e=>e.proof.node='v26.0.0',
    e=>e.proof.checkedCommit='notification-sha',e=>e.proof.toolchain='',e=>e.run.updated_at='2026-12-01T00:00:00Z',
    e=>e.proof.attempt=1,e=>e.proof.pr=56,e=>e.proof=null,e=>e.artifact=null,e=>e.job=null
  ]){const e=evidence();change(e);assert.equal(qualifiedProof(e),false,change.toString())}
});
test('exact-head discovery, direct run and same attempt job/artifact content fail closed independently',()=>{
  function simulate(mutator=()=>{}){
    const e=evidence(),zip=Buffer.from(JSON.stringify(e.proof));e.artifact.digest='sha256:'+createHash('sha256').update(zip).digest('hex');
    const model={candidate:structuredClone(e.run),run:e.run,jobs:[e.job],artifacts:[e.artifact],history:e.history,zip,pr:e.pr};mutator(model);
    const calls=[];const get=route=>{calls.push(route);
      if(route.includes('/actions/workflows/'))return{workflow_runs:[model.candidate]};
      if(route.endsWith('/actions/runs/100'))return model.run;
      if(route.includes('/attempts/2/jobs'))return{jobs:model.jobs};
      if(route.endsWith('/artifacts?per_page=100'))return {artifacts:model.artifacts};
      if(route.includes('/git/commits/'))return model.history;
      throw Error('unexpected '+route);
    };
    const result=priorProof('owner/repo',model.pr,repositoryId,base,tree,workflowBlob,'native',{get,download:()=>model.zip,unpack:b=>JSON.parse(b.toString()),readJobLog:id=>{calls.push('job-log:'+id);return model.jobLog},now});
    assert(calls[0].includes('head_sha='+model.pr.head.sha));return {result,calls};
  }
  const pass=simulate();assert.equal(pass.result.attempt,2);assert.equal(pass.result.jobId,101);assert(pass.calls.some(x=>x.includes('/attempts/2/jobs')));
  const logBound=model=>{
    model.jobs[0].completed_at='2026-12-29T19:00:06Z';model.artifacts[0].created_at='2026-12-29T19:00:01Z';
    const artifact=model.artifacts[0],lines=['##[group]Run actions/upload-artifact@v6','  name: qualified-native','  path: .tmp/qualification/qualification.json','SHA256 digest of uploaded artifact zip is '+artifact.digest.slice(7),'Artifact qualified-native.zip successfully finalized. Artifact ID 102','Artifact qualified-native has been successfully uploaded! Final size is 100 bytes. Artifact ID is 102'];
    model.jobLog=lines.map((l,i)=>'2026-12-29T19:00:00.'+String(100+i*10)+'0000Z '+l).join('\n');
  };
  const skew=simulate(logBound);assert.equal(skew.result.artifactTiming,'job-log');assert(skew.calls.includes('job-log:101'));
  assert.equal(simulate(m=>{logBound(m);m.jobLog='unverified'}).result,null);
  assert.equal(pass.result.artifactTiming,'step');assert(!pass.calls.some(x=>x.startsWith('job-log:')));
  for(const change of [
    m=>m.candidate.head_sha=base,m=>m.candidate.pull_requests=[{number:56}],m=>m.run.pull_requests=[{number:56}],
    m=>m.run.run_attempt=1,m=>m.jobs.push(m.jobs[0]),m=>m.jobs[0].run_attempt=1,m=>m.jobs[0].conclusion='failure',
    m=>m.artifacts.push(m.artifacts[0]),m=>m.artifacts[0].expired=true,m=>m.zip=Buffer.from('tampered'),m=>m.history.tree.sha=base
  ])assert.equal(simulate(change).result,null,change.toString());
});
test('relative documentation links checked, including removals; external and fenced examples are not fetched',()=>{
  const files=['docs/usage.md','README.md','docs/api.md','scripts/plan-ci.mjs'];
  assert.deepEqual(docsLinks('docs/usage.md','[Read](../README.md) [API](api.md#endpoint) [Scripts](../scripts/) [External](https://example.com)\n```\n[Example](missing.md)\n```',files),[]);
  assert.deepEqual(docsLinks('docs/usage.md','[Deleted](old.md) [Wrong](../absent)',files),['old.md','../absent']);
});

test('actual checked PR merge parents and push range, not notification source; direct/collaborator merge requires new evidence',()=>{
  const base='1'.repeat(40),head='2'.repeat(40),merge='3'.repeat(40),changed='4'.repeat(40),old='5'.repeat(40);
  const pr={pull_request:{head:{sha:head},base:{sha:old}}};
  assert.deepEqual(candidateRange('pull_request',pr,merge,[base,head],()=>false),{base,known:true});
  assert.deepEqual(candidateRange('pull_request',pr,merge,[base,changed],()=>false),{base:null,known:false});
  assert.deepEqual(candidateRange('push',{after:merge,before:base},merge,[base,head],()=>true),{base,known:true});
  assert.equal(candidateRange('push',{after:merge,before:old},merge,[base,head],()=>false).known,false);
  const associated={number:55,merged_at:'2026-12-29',merge_commit_sha:merge,base:{ref:'main',repo:{id:repositoryId}},head:{sha:head,repo:{id:repositoryId}}};
  assert.equal(exactMergedPR([associated],merge,base,[base,head],repositoryId),associated);
  assert.equal(exactMergedPR([associated],changed,base,[base,head],repositoryId),null);
  assert.equal(exactMergedPR([associated],merge,old,[base,head],repositoryId),null);
  assert.equal(exactMergedPR([associated],merge,base,[base],repositoryId),null);
  assert.equal(exactMergedPR([associated,associated],merge,base,[base,head],repositoryId),null);
});

test('one-second artifact API timestamp skew requires exact authenticated upload log proof',()=>{
  const e=evidence();
  e.job.completed_at='2026-12-29T19:00:05Z';
  e.artifact.created_at='2026-12-29T19:00:01Z';
  const d='f'.repeat(64);
  e.jobLog=[
    '2026-12-29T19:00:00.0100000Z ##[group]Run actions/upload-artifact@v6',
    '2026-12-29T19:00:00.0200000Z   name: qualified-native',
    '2026-12-29T19:00:00.0300000Z   path: .tmp/qualification/qualification.json',
    '2026-12-29T19:00:00.1000000Z SHA256 digest of uploaded artifact zip is '+d,
    '2026-12-29T19:00:00.2000000Z Artifact qualified-native.zip successfully finalized. Artifact ID 102',
    '2026-12-29T19:00:00.3000000Z Artifact qualified-native has been successfully uploaded! Final size is 100 bytes. Artifact ID is 102'
  ].join('\n');
  assert.equal(qualifiedProof(e),true);
  for(const mutate of [
    x=>delete x.jobLog,x=>x.jobLog=x.jobLog.replace(d,'a'.repeat(64)),x=>x.jobLog=x.jobLog.replace('upload-artifact@v6','upload-artifact@v4'),
    x=>x.jobLog=x.jobLog.replaceAll('102','103'),x=>x.jobLog=x.jobLog.replaceAll('qualified-native','qualified-portable'),
    x=>x.jobLog=x.jobLog.replace('100 bytes','101 bytes'),x=>x.jobLog=x.jobLog.split('\n').reverse().join('\n'),
    x=>x.jobLog=x.jobLog+'\n'+x.jobLog,x=>x.artifact.created_at='2026-12-29T19:00:02Z',
    x=>x.jobLog=x.jobLog.replaceAll('19:00:00.','19:00:01.'),x=>x.artifact.created_at='2026-12-29T18:59:59Z',
    x=>x.job.steps[1].conclusion='failure',x=>x.archiveDigest='sha256:'+'a'.repeat(64)
  ]){const v=structuredClone(e);mutate(v);assert.equal(qualifiedProof(v),false,mutate.toString())}
});

test('official Node 24 action releases preserve the Node 22 application test runtime and explicit cache policy',()=>{
  const yaml=readFileSync(new URL('../.github/workflows/verify.yml',import.meta.url),'utf8');
  const actions=[...yaml.matchAll(/^\s*- uses: (.+)$/gm)].map(m=>m[1]);
  assert.deepEqual([...new Set(actions)].sort(),['actions/checkout@v5','actions/setup-node@v5','actions/upload-artifact@v6']);
  assert.equal(actions.filter(x=>x==='actions/checkout@v5').length,3);
  assert.equal(actions.filter(x=>x==='actions/setup-node@v5').length,3);
  assert.equal(actions.filter(x=>x==='actions/upload-artifact@v6').length,4);
  assert.equal((yaml.match(/^\s*node-version: 22$/gm)||[]).length,3);
  assert.equal((yaml.match(/^\s*package-manager-cache: false$/gm)||[]).length,3);
  assert.doesNotMatch(yaml,/FORCE_JAVASCRIPT_ACTIONS_TO_NODE24|ACTIONS_ALLOW_USE_UNSECURE_NODE_VERSION/);
});
