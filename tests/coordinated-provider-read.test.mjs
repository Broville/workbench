import test from 'node:test';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';
import {createGitHubCoordinationReader} from '../core/coordinated-delivery.mjs';
import {emptyCoordination,transitionCoordination} from '../core/repository-coordination.mjs';
const now='2027-01-01T00:00:00.000Z',H=x=>createHash('sha256').update(x).digest('hex'),sha=x=>x.repeat(40),project={identity:{provider:'github',externalId:'1234'},sourceUrl:'https://github.com/example/repository'};
const main=sha('a'),head=sha('b'),tree=sha('c'),prior=sha('d'),candidate=sha('e'),priorTree=sha('f'),mainTree=sha('1'),candidateTree=sha('2');
const bytes=Buffer.from(JSON.stringify(emptyCoordination('1234'))),blob=createHash('sha1').update(Buffer.from('blob '+bytes.length+'\0')).update(bytes).digest('hex');
const args={priorCandidate:prior,priorTree,mainCommit:main,mainTree,candidate,candidateTree,parents:[prior,main],prUrl:'https://github.com/example/repository/pull/1'};
function mock({badBlob=false,changedRef=false,badParents=false,repoId=1234,comparisonStatus="ahead",behind=0,mergeBase=main,badPull=false,token=null,largeComparison=false,compareError=null,merged=false,pullState="open",ahead=2,treeMismatch=false}={}){
 let seen=0,urls=[];
 const data={'':{id:repoId},['/git/commits/'+head]:{sha:head,tree:{sha:tree}}};
 return {urls,reader:createGitHubCoordinationReader({clock:()=>now,token,fetcher:async(url,init)=>{
  assert.equal(init.method,'GET');assert.equal(init.redirect,'error');assert.equal(init.headers.Authorization,token?"Bearer "+token:undefined);assert(url.startsWith('https://api.github.com/repos/example/repository'));const x=url.slice('https://api.github.com/repos/example/repository'.length);urls.push(x);
  let response=data[x];if(x==='/git/ref/heads/workbench-coordination/v1'){seen++;response={ref:'refs/heads/workbench-coordination/v1',object:{type:'commit',sha:changedRef&&seen>1?sha('9'):head}}}
  if(x==='/git/ref/heads/main')response={ref:'refs/heads/main',object:{type:'commit',sha:main}};
  if(x==='/git/trees/'+tree)response={sha:tree,truncated:false,tree:[{path:'ledger.json',type:'blob',mode:'100644',sha:blob}]};
  if(x==='/git/blobs/'+blob)response={sha:blob,encoding:'base64',size:bytes.length,content:(badBlob?Buffer.from('x'.repeat(bytes.length)):bytes).toString('base64')};
  if(x==='/git/commits/'+prior)response={sha:prior,tree:{sha:priorTree}};
  if(x==='/git/commits/'+main)response={sha:main,tree:{sha:mainTree}};
  if(x==='/git/commits/'+candidate)response={sha:candidate,tree:{sha:treeMismatch?priorTree:candidateTree},parents:(badParents?[main,prior]:[prior,main]).map(sha=>({sha}))};
  if(x==='/pulls/1')response={html_url:args.prUrl,state:pullState,merged,head:{sha:badPull?prior:candidate},base:{ref:'main',repo:{id:1234}}};
  if(x.startsWith('/compare/')){const endpoint='/compare/'+main+'...'+candidate;assert.ok(x===endpoint||x===endpoint+'?per_page=1&page=2');if(compareError==='unavailable')return new Response('',{status:503});if(compareError==='invalid')return new Response('{');if(compareError==='oversized')return Response.json({padding:'x'.repeat(600*1024)});response={status:comparisonStatus,ahead_by:ahead,behind_by:behind,merge_base_commit:{sha:mergeBase},files:x===endpoint&&largeComparison?[{patch:'x'.repeat(600*1024)}]:[]};}
  assert.ok(response,'unexpected read '+x);return Response.json(response);
 }})};
}
test('provider verifier follows exact registered numeric identity, immutable blob digest and coherent refs; compatibility checks real ordered commit parents',async()=>{
 const v=mock(),r=await v.reader(project,{compatibility:args});assert.equal(r.head,head);assert.deepEqual(r.compatibilityProof,args);assert.equal(v.urls.filter(x=>x==='/git/ref/heads/workbench-coordination/v1').length,2);
 await assert.rejects(mock({badBlob:true}).reader(project),/digest/i);await assert.rejects(mock({changedRef:true}).reader(project),/changed/i);
 await assert.rejects(mock({badParents:true}).reader(project,{compatibility:args}),/parents/i);await assert.rejects(mock({repoId:999}).reader(project),/identity/i);
});
test('same team exact terminal continuation changes run and fence only after old stage/slot cleared, without releasing provider issue ownership',()=>{
 const t=H('team'),r=H('old'),next=H('new');let s=transitionCoordination(emptyCoordination('1234'),{op:'work.claim',teamId:t,runId:r,seq:1,main,issueIds:['5001'],paths:['core']},{main,now,hash:H}).state;
 const c={op:'work.continue',teamId:t,runId:next,priorRunId:r,seq:2,fence:1,main:sha('7'),checkpoint:H('actual-prior-terminal')};
 assert.throws(()=>transitionCoordination(s,{...c,priorRunId:H('wrong')},{main:sha('7'),now,hash:H}),/prior/i);
 s=transitionCoordination(s,{op:'stage.claim',teamId:t,runId:r,seq:2,fence:1,target:H('stage'),candidate,tree:candidateTree},{main,now,hash:H}).state;
 assert.throws(()=>transitionCoordination(s,{...c,seq:3},{main:sha('7'),now,hash:H}),/Staging|release/i);
 s=transitionCoordination(s,{op:'stage.release',teamId:t,runId:r,seq:3,fence:1,target:H('stage'),candidate},{main,now,hash:H}).state;
 s=transitionCoordination(s,{...c,seq:4},{main:sha('7'),now,hash:H}).state;assert.equal(s.work[0].runId,next);assert.equal(s.work[0].fence,4);assert.deepEqual(s.work[0].issueIds,['5001']);
 assert.throws(()=>transitionCoordination(s,{op:'work.release',teamId:t,runId:r,seq:5,fence:1,closure:H('closed')},{main:sha('7'),now,hash:H}),/scope|fence/i);
});

test('premerge reads authenticated bounded compare metadata for large, one-commit and identical candidates and still rejects behind, diverged and changed identities',async()=>{
 const releaseCheck={prUrl:args.prUrl,candidate};
 for(const options of [{largeComparison:true,token:'fixture-read-token'},{comparisonStatus:'ahead'},{comparisonStatus:'identical'}]){
  const v=mock(options),result=await v.reader(project,{releaseCheck});assert.equal(result.main,main);assert.equal(result.head,head);assert.deepEqual(v.urls.filter(x=>x.startsWith('/compare/')),['/compare/'+main+'...'+candidate+'?per_page=1&page=2']);
 }
 for(const [compareError,message] of [['unavailable',/temporarily unavailable|read unavailable/i],['invalid',/Invalid provider coordination response/i],['oversized',/exceeds bounds/i]]){await assert.rejects(mock({compareError}).reader(project,{releaseCheck}),message);}
 for(const options of [{comparisonStatus:'behind',behind:1},{comparisonStatus:'diverged',behind:1,mergeBase:prior},{mergeBase:prior},{badPull:true},{changedRef:true}]){
  await assert.rejects(mock(options).reader(project,{releaseCheck}),/compatibility|changed/i);
 }
});

test('defer premerge observes exact open unmerged diverged PR, old tree and bounded current-main proof; unknown or delivered outcomes fail closed',async()=>{
 const releaseCheck={prUrl:args.prUrl,candidate,candidateTree,mode:'defer_premerge'};
 const options={comparisonStatus:'diverged',behind:2,ahead:3,mergeBase:prior,token:'fixture-read-token'};
 const v=mock(options),r=await v.reader(project,{releaseCheck});assert.deepEqual(r.premergeProof,{prUrl:args.prUrl,candidate,tree:candidateTree,main,mergeBase:prior,ahead:3,behind:2,status:'diverged'});
 assert.ok(v.urls.includes('/compare/'+main+'...'+candidate+'?per_page=1&page=2'));
 for(const extra of [{merged:true},{merged:null},{pullState:'closed'},{treeMismatch:true},{badPull:true},{comparisonStatus:'behind',ahead:0},{comparisonStatus:'ahead',behind:0,mergeBase:main},{mergeBase:candidate},{compareError:'unavailable'},{changedRef:true},{repoId:999}]){
  await assert.rejects(mock({...options,...extra}).reader(project,{releaseCheck}),/premerge|compatibility|changed|identity|unavailable/i);
 }
});
