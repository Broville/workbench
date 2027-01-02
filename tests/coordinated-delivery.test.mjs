import test from 'node:test';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';import {applyReport} from '../core/report.mjs';
const feature=await import('../core/coordinated-delivery.mjs').catch(e=>{if(e.code==='ERR_MODULE_NOT_FOUND'&&e.message.includes('coordinated-delivery.mjs'))return null;throw e});
const H=x=>createHash('sha256').update(x).digest('hex'),sha=x=>x.repeat(40),now='2027-01-01T00:00:00.000Z',p='project-1',i='issue-1',r='run-1',team=H('workbench-team-v1:team:'+p),run=H('workbench-run-v1:'+r),main=sha('a'),candidate=sha('b'),tree=sha('c');
const grant={id:'agent-fixture',label:'Synthetic agent',projects:[p],types:['worker.lifecycle','pm.showcase','pm.merge_scope','release.record','issue.adapter','delivery.practice','delivery.guide'],workstreams:['issue:'+i]};
const state=(legacy=false)=>({schemaVersion:1,revision:0,projects:[{id:p,name:'Synthetic',status:'active',identity:{provider:'github',externalId:'1234'},sourceUrl:'https://github.com/example/repository',workflowTeam:{version:2,id:'team:'+p},queueControl:{revision:1,activeIssueId:i,activeWorkstreamId:'issue:'+i,autoImplementation:true}}],issues:[{id:i,projectId:p,status:'open',title:'Synthetic issue',body:'Approved synthetic scope',target:{identity:{provider:'github',externalId:'1234'},sourceUrl:'https://github.com/example/repository'},draftRevision:1,approval:{authority:'authenticated-instance-owner',draftRevision:1,title:'Synthetic issue',body:'Approved synthetic scope'},external:{provider:'github',repositoryId:'1234',externalId:'5001',state:'open',prHead:candidate,prUrl:'https://github.com/example/repository/pull/1'},...legacy?{}:{workflow:{version:2,teamId:'team:'+p,coordinationRequired:true,selectedAt:now}}}],workstreams:[{id:'issue:'+i,projectId:p,title:'Synthetic issue',status:'queued',updatedAt:now}],events:[],reviews:[],captures:[],intakes:[],pmReviews:[]});
const start={type:'worker.lifecycle',projectId:p,taskId:i,workstreamId:'issue:'+i,runId:r,generation:1,seq:0,op:'start',reportId:'start-one',observedAt:now,summary:'Actual synthetic start'};
function ledger({stage=false,slot=null,work=true,expires='2027-01-01T00:20:00.000Z',currentMain=main,actorOp='work.claim',receipt=null}={}){
 const w={teamId:team,runId:run,fence:1,main,issueIds:['5001'],paths:[{exact:H('path:core'),ancestors:[]}],expiresAt:expires,checkpoint:null};
 const s={version:1,repositoryId:'1234',revision:1,updatedAt:now,actors:[{teamId:team,runId:run,seq:1,op:actorOp,digest:H('operation'),receipt}],work:work?[w]:[],staging:stage?[{teamId:team,runId:run,fence:1,target:H('workbench-stage-v1:https://stage.example.com'),candidate,tree}]:[],queue:slot?[{teamId:team,runId:run,fence:1,target:H('workbench-target-v1:https://prod.example.com'),candidate,tree,review:slot.review,main}]:[],release:slot?{teamId:team,runId:run,fence:1,target:H('workbench-target-v1:https://prod.example.com'),candidate,tree,review:slot.review,main,merged:slot.merged??null}:null};
 return {head:sha('d'),main:currentMain,state:s,observedAt:now};
}
const reader=x=>async()=>x;
test('new selected worker cannot start without independently read exact provider claim; stale or wrong member rejected; legacy active paths remain',async()=>{
 await assert.rejects(applyReport(state(),start,grant,{now,coordinationReader:reader(ledger({work:false}))}),/coordination|claim/i);
 const wrong=ledger();wrong.state.work[0].issueIds=['999'];await assert.rejects(applyReport(state(),start,grant,{now,coordinationReader:reader(wrong)}),/member|claim/i);
 await assert.rejects(applyReport(state(),start,grant,{now,coordinationReader:reader(ledger({expires:'2026-12-31T23:59:59.000Z'}))}),/expired|claim/i);
 const good=await applyReport(state(),start,grant,{now,coordinationReader:reader(ledger())});assert.equal(good.state.projects[0].worker.phase,'running');assert.equal(good.state.issues[0].workflowCoordination.work.fence,1);
 const legacy=await applyReport(state(true),start,grant,{now,coordinationReader:async()=>{throw Error('legacy must not make provider request')}});assert.equal(legacy.state.projects[0].worker.phase,'running');
});
test('unauthorized agent cannot trigger provider reads or self-grant scope; fabricated payload is rejected even when provider unavailable',async()=>{
 let calls=0;await assert.rejects(applyReport(state(),start,{...grant,projects:[]},{now,coordinationReader:async()=>{calls++;return ledger()}}),/scope/i);assert.equal(calls,0);
 await assert.rejects(applyReport(state(),{...start,coordination:{fence:1,claim:true}},grant,{now,coordinationReader:reader(ledger({work:false}))}),/field|coordination|claim/i);
});
test('candidate Staging receipt requires exact target and candidate; source-only/evidence-only exits do not invent Staging',async()=>{
 assert.ok(feature?.authorizeCoordinatedOperation,'Actual coordinated policy required');const s=state();s.projects[0].worker={taskId:i,runId:r,generation:1,reporterId:grant.id,phase:'succeeded'};
 const payload={type:'pm.showcase',projectId:p,issueId:i,candidate,appUrl:'https://stage.example.com/path',releasePlan:{policy:'existing-production-after-pm',candidateTree:tree,target:{id:'prod',origin:'https://prod.example.com'}}};
 await assert.rejects(feature.authorizeCoordinatedOperation(s,payload,{now,reader:reader(ledger()),grant}),/Staging/i);
 const ok=await feature.authorizeCoordinatedOperation(s,payload,{now,reader:async(_project,options)=>{assert.deepEqual(options.releaseCheck,{prUrl:s.issues[0].external.prUrl,candidate});return ledger({stage:true})},grant});assert.equal(ok.stage.candidate,candidate);
 await assert.rejects(feature.authorizeCoordinatedOperation(s,{...payload,candidate:sha('f')},{now,reader:reader(ledger({stage:true})),grant}),/Staging|candidate/i);
 const source=await feature.authorizeCoordinatedOperation(s,{...payload,releasePlan:{policy:'source-only-after-pm',candidateTree:tree}},{now,reader:async(_project,options)=>{assert.equal(options.releaseCheck.candidate,candidate);return ledger()},grant});assert.equal(source.stage,null);
 const evidence=await feature.authorizeCoordinatedOperation(s,{...payload,candidateType:'evidence_only',mergeAfterPM:false},{now,reader:async(_project,options)=>{assert.equal(options.releaseCheck,null);return ledger()},grant});assert.equal(evidence.stage,null);
});
test('post-PM merge requires exact current approved review digest and slot, external main change fails with compatibility not release authority',async()=>{
 assert.ok(feature?.reviewCoordinationDigest);const s=state();s.projects[0].worker={taskId:i,runId:r,generation:1,reporterId:grant.id,phase:'succeeded'};
 const review={id:'pm:'+i+':1',revision:1,candidate,status:'approved',issueId:i,projectId:p,decision:{authority:'authenticated-instance-owner',outcome:'approved',mergeAuthorized:true,createdAt:now},releasePlan:{policy:'existing-production-after-pm',candidateTree:tree,target:{id:'prod',origin:'https://prod.example.com'}},source:{provider:'github',prUrl:'https://github.com/example/repository/pull/1'}};s.pmReviews.push(review);s.issues[0].pm={id:review.id,status:'approved'};
 const payload={type:'pm.merge_scope',projectId:p,issueId:i,id:review.id,revision:1,candidate,prUrl:review.source.prUrl};const digest=await feature.reviewCoordinationDigest(review);
 await assert.rejects(feature.authorizeCoordinatedOperation(s,payload,{now,reader:reader(ledger()),grant}),/release slot/i);
 await assert.rejects(feature.authorizeCoordinatedOperation(s,payload,{now,reader:reader(ledger({slot:{review:H('forged')}})),grant}),/review|release slot/i);
 await assert.rejects(feature.authorizeCoordinatedOperation(s,payload,{now,reader:reader(ledger({slot:{review:digest},currentMain:sha('e')})),grant}),/main|compatibility/i);
 const ok=await feature.authorizeCoordinatedOperation(s,payload,{now,reader:reader(ledger({slot:{review:digest}})),grant});assert.equal(ok.release.review,digest);
 review.status='superseded';await assert.rejects(feature.authorizeCoordinatedOperation(s,payload,{now,reader:reader(ledger({slot:{review:digest}})),grant}),/approved|review/i);
});
test('actual release and closure require retained slot and verified exact release receipt, not old path bypass',async()=>{
 assert.ok(feature?.reviewCoordinationDigest);const s=state();s.projects[0].worker={taskId:i,runId:r,generation:1,reporterId:grant.id,phase:'succeeded'};
 const review={id:'pm:'+i+':1',revision:1,candidate,status:'approved',issueId:i,projectId:p,decision:{authority:'authenticated-instance-owner',outcome:'approved',mergeAuthorized:true,createdAt:now},releasePlan:{policy:'existing-production-after-pm',candidateTree:tree,target:{id:'prod',origin:'https://prod.example.com'}},source:{provider:'github',prUrl:'https://github.com/example/repository/pull/1'}};s.pmReviews.push(review);s.issues[0].pm={id:review.id,status:'approved'};const digest=await feature.reviewCoordinationDigest(review),merged=sha('e');
 const report={type:'release.record',projectId:p,issueId:i,id:review.id,revision:1,candidate,phase:'merged',merge:{mainSha:merged,candidate,candidateTree:tree}};
 await assert.rejects(feature.authorizeCoordinatedOperation(s,report,{now,reader:reader(ledger({slot:{review:digest},currentMain:merged})),grant}),/merged|main/i);
 const ok=await feature.authorizeCoordinatedOperation(s,report,{now,reader:reader(ledger({slot:{review:digest,merged},currentMain:merged})),grant});assert.equal(ok.release.merged,merged);
 const close={type:'issue.adapter',projectId:p,issueId:i,op:'lookup',receipt:{state:'closed'}};
 await assert.rejects(feature.authorizeCoordinatedOperation(s,close,{now,reader:reader(ledger({currentMain:merged})),grant}),/verified|closure/i);
 s.issues[0].release={phase:'verified',candidate,verification:{releaseSha:merged,artifactDigest:H('artifact')}};const closure=await feature.releaseCoordinationDigest(s.issues[0].release);
 await assert.rejects(feature.authorizeCoordinatedOperation(s,close,{now,reader:reader(ledger({slot:{review:digest,merged},currentMain:merged})),grant}),/release slot|finish/i);
 const cleared=await feature.authorizeCoordinatedOperation(s,close,{now,reader:reader(ledger({currentMain:merged,actorOp:'release.finish',receipt:closure})),grant});assert.equal(cleared.release,null);
});
