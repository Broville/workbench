import test from 'node:test';import assert from 'node:assert/strict';
import {classify,qualifiedProof,docsLinks,candidateRange,exactMergedPR} from '../scripts/verify-plan.mjs';
const allowed={known:true,providerUnrestricted:true};
test('known docs and portable leaf changes avoid native only when provider unrestricted',()=>{
  assert.deepEqual([classify(['docs/usage.md','README.md'],allowed).portable,classify(['docs/usage.md'],allowed).native],['docs','skip']);
  for(const paths of [['web/app.js'],['tests/ci-policy.test.mjs'],['scripts/qa-pipeline-browser.mjs','docs/usage.md']]){
    const p=classify(paths,allowed);assert.equal(p.portable,'full');assert.equal(p.native,'skip');
  }
  for(const path of ['core/state.mjs','server/local.mjs','mac/Sources/main.swift','web/field-guide/index.html','web/assets/workbench-icon.png','scripts/guide-fixture.mjs','.github/workflows/verify.yml','package-lock.json','new-runtime-file.md','scripts/verify-plan.mjs','mac/build.sh']){
    const p=classify([path],allowed);assert.equal(p.portable,'full');assert.equal(p.native,'full',path);
  }
  for(const options of [{known:false,providerUnrestricted:true},{known:true,providerUnrestricted:false},{}])assert.equal(classify(['README.md'],options).native,'full');
  assert.equal(classify([],allowed).native,'full');
});
const tree='a'.repeat(40),workflowBlob='b'.repeat(40),checkedCommit='c'.repeat(40),now=Date.parse('2026-12-29T20:00:00Z');
function evidence(lane='native'){
  return {tree,workflowBlob,prNumber:55,lane,now,run:{event:'pull_request',status:'completed',conclusion:'success',path:'.github/workflows/verify.yml',pull_requests:[{number:55}],run_attempt:2,id:100,updated_at:'2026-12-29T19:00:00Z'},job:{name:lane,status:'completed',conclusion:'success',steps:[{name:'Seal full qualification provenance',conclusion:'success'}]},artifact:{name:'qualified-'+lane,expired:false,workflow_run:{id:100}},proof:{lane,runId:'100',attempt:2,pr:55,checkedCommit,tree,workflowBlob,policy:'full-verify-v1: hosted ubuntu-latest/macos-latest; Node 22; pinned lock; exact workflow',runnerOS:lane==='native'?'macOS':'Linux',runnerImage:'20261228.1',node:'v22.16.0',toolchain:lane==='native'?'Xcode 27.3':'linux x64'}};
}
test('exact successful hosted input evidence only, never stale, failed, cancelled, wrong checked tree or wrong provider',()=>{
  assert.equal(qualifiedProof(evidence()),true);assert.equal(qualifiedProof(evidence('portable')),true);
  for(const change of [
    e=>e.run.conclusion='failure',e=>e.job.conclusion='cancelled',e=>e.job.steps=[],e=>e.job.steps[0].conclusion='skipped',
    e=>e.run.event='push',e=>e.run.pull_requests=[],e=>e.run.pull_requests[0].number=56,e=>e.run.run_attempt=3,
    e=>e.artifact.expired=true,e=>e.artifact.workflow_run.id=101,e=>e.artifact.name='qualified-portable',
    e=>e.tree='d'.repeat(40),e=>e.workflowBlob='d'.repeat(40),e=>e.proof.runnerOS='Linux',e=>e.proof.node='v26.0.0',
    e=>e.proof.checkedCommit='notification-sha',e=>e.proof.toolchain='',e=>e.run.updated_at='2026-12-01T00:00:00Z',
    e=>e.proof=null,e=>e.artifact=null,e=>e.job=null
  ]){const e=evidence();change(e);assert.equal(qualifiedProof(e),false)}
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
  const associated={number:55,merged_at:'2026-12-29',merge_commit_sha:merge,base:{ref:'main'},head:{sha:head}};
  assert.equal(exactMergedPR([associated],merge,base,[base,head]),associated);
  assert.equal(exactMergedPR([associated],changed,base,[base,head]),null);
  assert.equal(exactMergedPR([associated],merge,old,[base,head]),null);
  assert.equal(exactMergedPR([associated],merge,base,[base]),null);
  assert.equal(exactMergedPR([associated,associated],merge,base,[base,head]),null);
});
