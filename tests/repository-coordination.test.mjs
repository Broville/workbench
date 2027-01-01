import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
const feature=await import('../server/repository-coordinator.mjs').catch(e=>{if(e.code==='ERR_MODULE_NOT_FOUND'&&e.message.includes('repository-coordinator.mjs'))return null;throw e});
const H=s=>createHash('sha256').update(s).digest('hex');
const sha=x=>x.repeat(40),teamA=H('fictional-a'),teamB=H('fictional-b'),runA=H('fictional-run-a'),runB=H('fictional-run-b'),target=H('fictional-production'),stageTarget=H('fictional-shared-stage');
function fixture(t){
 assert.ok(feature?.createGitCoordinator,'Repository coordination requires an actual shared Git CAS adapter');
 const dir=mkdtempSync(path.join(tmpdir(),'wb-coordination-test-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));const remote=path.join(dir,'provider.git');
 const git=(...args)=>execFileSync('git',args,{encoding:'utf8',env:{...process.env,GIT_AUTHOR_NAME:'Synthetic',GIT_AUTHOR_EMAIL:'synthetic@example.invalid',GIT_COMMITTER_NAME:'Synthetic',GIT_COMMITTER_EMAIL:'synthetic@example.invalid'}}).trim();
 git('init','--bare','--quiet',remote);const tree=git('--git-dir',remote,'mktree');const main=git('--git-dir',remote,'commit-tree',tree,'-m','Synthetic main');git('--git-dir',remote,'update-ref','refs/heads/main',main);
 let time=Date.parse('2027-01-01T00:00:00Z');const clock=()=>new Date(time).toISOString(),advance=ms=>{time+=ms};
 const open=n=>feature.createGitCoordinator({repositoryId:'1234',remote,workspace:path.join(dir,n),allowLocalTest:true,clock});
 return {a:open('a'),b:open('b'),main,advance,advanceMain(){const next=git('--git-dir',remote,'commit-tree',tree,'-p',git('--git-dir',remote,'rev-parse','refs/heads/main'),'-m','External merge');git('--git-dir',remote,'update-ref','refs/heads/main',next);return next;},ref:()=>git('--git-dir',remote,'rev-parse','refs/heads/workbench-coordination/v1')};
}
const command=(teamId,runId,seq,op,extra={})=>({teamId,runId,seq,op,...extra});
const work=(team,run,seq,main,issueIds,paths)=>command(team,run,seq,'work.claim',{main,issueIds,paths});
test('independent Git clients read the same provider head; non-force CAS admits just one overlapping work claim and preserves latest state',t=>{
 const {a,b,main,ref}=fixture(t);const ar=a.prepare(work(teamA,runA,1,main,['5001'],['core'])),br=b.prepare(work(teamB,runB,1,main,['5002'],['core/module.mjs']));
 assert.equal(ar.parent,br.parent);const first=a.publish(ar);assert.equal(first.accepted,true);const loser=b.publish(br);assert.equal(loser.accepted,false);assert.equal(loser.conflict,true);
 assert.equal(a.inspect().head,ref());assert.equal(b.inspect().state.work.length,1);assert.throws(()=>b.apply(work(teamB,runB,1,main,['5002'],['core/module.mjs'])),/overlap/i);
 const good=b.apply(work(teamB,runB,1,main,['5002'],['web']));assert.ok(good.accepted);assert.equal(a.inspect().state.work.length,2);assert.throws(()=>a.apply(work(teamA,runA,2,main,['5003'],['docs'])),/team|active/i);
});
test('claim replay is idempotent, altered sequence and stale fences denied, expired claims remain reserved and same-team recovery refences',t=>{
 const {a,b,main,advance}=fixture(t);const x=work(teamA,runA,1,main,['5001'],['core']),r=a.apply(x),f=r.state.work[0].fence;
 assert.equal(a.apply(x).duplicate,true);assert.throws(()=>a.apply({...x,paths:['different']}),/sequence|replay/i);
 advance(21*60*1000);assert.throws(()=>b.apply(work(teamB,runB,1,main,['5001'],['web'])),/reserved|overlap/i);
 assert.throws(()=>a.apply(command(teamA,runA,2,'stage.claim',{fence:f,target:stageTarget,candidate:sha('a'),tree:sha('b')})),/expired/i);
 const rec=a.apply(command(teamA,runA,2,'work.renew',{fence:f,main,checkpoint:H('fictional-reconciled')})),newFence=rec.state.work[0].fence;assert.notEqual(newFence,f);
 assert.throws(()=>a.apply(command(teamA,runA,3,'work.release',{fence:f,closure:H('closed')})),/fence/i);
 assert.throws(()=>b.apply(command(teamB,runB,1,'work.release',{fence:newFence,closure:H('closed')})),/scope|claim/i);
 assert.ok(a.apply(command(teamA,runA,3,'work.release',{fence:newFence,closure:H('closed')})).accepted);
});
test('shared Staging target is exclusive while distinct targets are independent; exact work fence and candidate required',t=>{
 const {a,b,main}=fixture(t);const fa=a.apply(work(teamA,runA,1,main,['5001'],['core'])).state.work.find(x=>x.teamId===teamA).fence;const fb=b.apply(work(teamB,runB,1,main,['5002'],['web'])).state.work.find(x=>x.teamId===teamB).fence;
 const op=(team,run,seq,fence,target)=>command(team,run,seq,'stage.claim',{fence,target,candidate:sha('a'),tree:sha('b')});
 assert.ok(a.apply(op(teamA,runA,2,fa,stageTarget)).accepted);assert.throws(()=>b.apply(op(teamB,runB,2,fb,stageTarget)),/staging|reserved/i);
 assert.ok(b.apply(op(teamB,runB,2,fb,H('independent-staging'))).accepted);assert.throws(()=>a.apply(command(teamA,runA,3,'stage.release',{fence:fa,target:stageTarget,candidate:sha('c')})),/candidate/i);
 assert.ok(a.apply(command(teamA,runA,3,'stage.release',{fence:fa,target:stageTarget,candidate:sha('a')})).accepted);
});
test('release queue serializes all merges, checks latest real main, defers stale work without holding a slot',t=>{
 const {a,b,main,advanceMain}=fixture(t);const fa=a.apply(work(teamA,runA,1,main,['5001'],['core'])).state.work.find(x=>x.teamId===teamA).fence;const fb=b.apply(work(teamB,runB,1,main,['5002'],['web'])).state.work.find(x=>x.teamId===teamB).fence;
 const q=(team,run,seq,fence,base)=>command(team,run,seq,'release.enqueue',{fence,target,main:base,candidate:sha('a'),tree:sha('b'),review:H(team+'approved')});
 a.apply(q(teamA,runA,2,fa,main));b.apply(q(teamB,runB,2,fb,main));
 assert.throws(()=>b.apply(command(teamB,runB,3,'release.claim',{fence:fb,main})),/first|queue/i);
 const slot=a.apply(command(teamA,runA,3,'release.claim',{fence:fa,main})).state.release;assert.equal(slot.teamId,teamA);
 assert.throws(()=>b.apply(command(teamB,runB,3,'release.claim',{fence:fb,main})),/reserved|release/i);
 a.apply(command(teamA,runA,4,'release.defer',{fence:fa,review:H(teamA+'approved'),reason:'compatibility'}));assert.equal(b.inspect().state.release,null);
 const next=advanceMain();assert.throws(()=>b.apply(command(teamB,runB,3,'release.claim',{fence:fb,main:next})),/main|compatib/i);assert.equal(b.inspect().state.release,null);
 b.apply(command(teamB,runB,3,'release.defer',{fence:fb,review:H(teamB+'approved'),reason:'compatibility'}));assert.equal(a.inspect().state.queue.length,0);
});
test('merged slot remains retained during failed recovery; completion requires exact actual current main and verification, no blind duplicate merge',t=>{
 const {a,b,main,advanceMain}=fixture(t);const f=a.apply(work(teamA,runA,1,main,['5001'],['core'])).state.work[0].fence;const review=H('approved'),candidate=sha('a'),tree=sha('b');
 a.apply(command(teamA,runA,2,'release.enqueue',{fence:f,target,main,candidate,tree,review}));a.apply(command(teamA,runA,3,'release.claim',{fence:f,main}));const merged=advanceMain();
 assert.throws(()=>a.apply(command(teamA,runA,4,'release.merged',{fence:f,candidate,merged:sha('c')})),/main|merge/i);
 a.apply(command(teamA,runA,4,'release.merged',{fence:f,candidate,merged}));
 assert.throws(()=>a.apply(command(teamA,runA,5,'release.defer',{fence:f,review,reason:'compatibility'})),/merged|retain/i);
 assert.throws(()=>a.apply(command(teamA,runA,5,'work.release',{fence:f,closure:H('closed')})),/release|retained/i);
 assert.throws(()=>a.apply(command(teamA,runA,5,'release.finish',{fence:f,candidate,merged:sha('c'),verification:H('verified')})),/merge/i);
 const done=a.apply(command(teamA,runA,5,'release.finish',{fence:f,candidate,merged,verification:H('verified')}));assert.equal(done.state.release,null);assert.equal(b.inspect().state.queue.length,0);
 assert.ok(a.apply(command(teamA,runA,6,'work.release',{fence:f,closure:H('closed')})).accepted);
});
