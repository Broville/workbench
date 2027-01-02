import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,verify} from 'node:crypto';
import {LocalDatabase} from '../server/local-store.mjs';
import {createWorker} from '../server/worker.mjs';
import {githubConnectionRoute,createConfiguredCoordinationReader} from '../server/github-connection.mjs';
import {createAppProvider,appJWT,b64url,githubPermissions,githubReadError} from '../core/github-app-auth.mjs';
import {createGitHubCoordinationReader} from '../core/coordinated-delivery.mjs';
import {emptyCoordination,transitionCoordination} from '../core/repository-coordination.mjs';
import {applyReport} from '../core/report.mjs';
const base='https://fixture.workbench.test',time=Date.now(),now=new Date(time).toISOString(),H=s=>createHash('sha256').update(s).digest('hex'),sha=s=>s.repeat(40),main=sha('a'),head=sha('b'),tree=sha('c'),candidate=sha('d');
const kp=generateKeyPairSync('rsa',{modulusLength:2048}),pem=kp.privateKey.export({type:'pkcs1',format:'pem'}).toString(),otherPem=kp.privateKey.export({type:'pkcs8',format:'pem'}).toString();
const app=(account='alpha',id=11)=>({id,name:'Fixture '+account,slug:'fixture-'+account,html_url:'https://github.com/apps/fixture-'+account,owner:{login:account,id:id+100,type:'Organization'},permissions:githubPermissions,public:false,events:[],pem,client_secret:'fictional-unused-secret',webhook_secret:'fictional-unused-hook'});
const inst=(a,selection='all')=>({id:a.id+200,app_id:a.id,account:{...a.owner},permissions:githubPermissions,repository_selection:selection,suspended_at:null,created_at:now,updated_at:now});
const human={id:'owner:fixture'},env={WORKBENCH_GITHUB_CONNECTION_KEY:b64url(new Uint8Array(32).fill(7)),WORKBENCH_GITHUB_CONNECTION_ORIGIN:base};
const project=(owner='alpha',repo='fixture',id='1234')=>({id:'project-1',name:'Synthetic',status:'active',identity:{provider:'github',externalId:id},sourceUrl:'https://github.com/'+owner+'/'+repo});
const j=(v,status=200,headers={})=>new Response(JSON.stringify(v),{status,headers:{'content-type':'application/json',...headers}});
const request=(p,body,headers={})=>new Request(base+p,{method:body===undefined?'GET':'POST',headers:{...body===undefined?{}:{origin:base,'content-type':'application/json'},...headers},...body===undefined?{}:{body:JSON.stringify(body)}});
function fixture({shared=false,oauth=false}={}){
 const db=new LocalDatabase(':memory:'),apps=new Map([['alpha',app()],['beta',app('beta',12)]]);let t=time,pendingBeta=true,denyAlpha=false,failRead=null,failAppRead=null,calls=[],tokenNumber=0,uninstalled=new Set(),delayDelete=false,deleteStatus=204,deleteReads=0,deletePending=new Map(),selectionRepos=[{id:912,name:'fixture-selected',full_name:'beta/fixture-selected',html_url:'https://github.com/beta/fixture-selected',owner:{login:'beta',id:112}}],catalogTokens=0;
 const state=transitionCoordination(emptyCoordination('1234'),{teamId:H('workbench-team-v1:team:project-1'),runId:H('workbench-run-v1:run-1'),seq:1,op:'work.claim',main,issueIds:['5001'],paths:['core']},{main,now,hash:H}).state;
 const records=repoID=>{const v=repoID==='1234'?state:emptyCoordination(repoID),raw=Buffer.from(JSON.stringify(v)),blob=createHash('sha1').update('blob '+raw.length+'\0').update(raw).digest('hex');return {v,raw,blob}};
 let lastRepo='1234',oauthCalls=0,oauthUser=111,oauthMembership=[211,212,213],gammaSelected=false,catalogAccount='beta';const oauthClient={client_id:'Iv1.fixtureclient',client_secret:'fictional-app-secret-1234567890'},oauthToken='ghu_fixture_access_token_0123456789',refreshToken='ghr_fixture_refresh_token_0123456789';if(oauth)apps.set('alpha',{...app(),...oauthClient,public:true});
 const fetcher=async(url,init)=>{
  const u=new URL(url),path=u.pathname,auth=new Headers(init.headers).get('authorization'),method=init.method;
  assert.equal(init.redirect,'error');if(oauth&&u.origin==='https://github.com'){assert.equal(path,'/login/oauth/access_token');assert.equal(method,'POST');const body=new URLSearchParams(init.body);assert.equal(body.get('client_id'),oauthClient.client_id);assert.equal(body.get('client_secret'),oauthClient.client_secret);if(body.get('grant_type')==='refresh_token')assert.equal(body.get('refresh_token'),refreshToken);else{assert.equal(body.get('code'),'fictional-auth-code');assert.equal(body.get('redirect_uri'),base+'/api/github-connection/oauth-callback');assert.match(body.get('code_verifier'),/^[A-Za-z0-9_-]{43}$/)}oauthCalls++;return j({access_token:oauthToken,refresh_token:refreshToken,expires_in:28800,refresh_token_expires_in:15897600,scope:'',token_type:'bearer'})}assert.equal(u.origin,'https://api.github.com');if(oauth&&path==='/user'){assert.equal(auth,'Bearer '+oauthToken);return j({id:oauthUser,login:'fixture-human'})}if(oauth&&path==='/user/installations'){assert.equal(auth,'Bearer '+oauthToken);assert.equal(u.searchParams.get('page'),'1');const installs=oauthMembership.map(id=>({id,app_id:11,account:{login:id===211?'alpha':id===212?'beta':'gamma',id:id===211?111:id===212?112:113,type:'Organization'},suspended_at:null}));return j({total_count:installs.length,installations:installs})}calls.push({path,method,catalog:path.endsWith('/access_tokens')&&method==='POST'&&!JSON.parse(init.body).repository_ids,authenticated:!!auth,token:auth?.startsWith('Bearer ghs_fixture_token_')?auth:null});
  if(path==='/installation/repositories'){assert.ok(auth?.startsWith('Bearer ghs_catalog_fixture_'));const repos=catalogAccount==='gamma'?[{id:921,name:'one',full_name:'gamma/one',html_url:'https://github.com/gamma/one',owner:{login:'gamma',id:113}},{id:922,name:'two',full_name:'gamma/two',html_url:'https://github.com/gamma/two',owner:{login:'gamma',id:113}}]:selectionRepos;return j({total_count:repos.length,repositories:repos})}
  if(path.startsWith('/app-manifests/')){assert.equal(method,'POST');assert.equal(auth,null);const a=apps.get(path.split('/')[2]);return a?j(a,201):j({},404)}
  if(path==='/app'||path.startsWith('/app/installations/')||path.endsWith('/installation')){
   if(!auth?.startsWith('Bearer '))return j({},401);
   const bits=auth.slice(7).split('.');assert.equal(bits.length,3);assert.ok(verify('RSA-SHA256',Buffer.from(bits.slice(0,2).join('.')),kp.publicKey,Buffer.from(bits[2],'base64url')));
   const data=JSON.parse(Buffer.from(bits[1],'base64url'));const a=[...apps.values()].find(a=>String(a.id)===data.iss);assert.ok(a);
   if(path==='/app'){if(failAppRead){const status=failAppRead;failAppRead=null;return j({},status)}return j(a);}
   if(/^\/app\/installations\/\d+$/.test(path)){const id=Number(path.split('/').at(-1));if(uninstalled.has(id))return j({},404);if(method==='DELETE'){if(deleteStatus>=400)return j({},deleteStatus);if(!delayDelete){if(deleteReads)deletePending.set(id,deleteReads);else uninstalled.add(id)}return new Response(null,{status:deleteStatus})}if(deletePending.has(id)){const left=deletePending.get(id);if(left===0){deletePending.delete(id);uninstalled.add(id);return j({},404)}deletePending.set(id,left-1)}}
   if(path.endsWith('/access_tokens')&&!JSON.parse(init.body).repository_ids){assert.equal(method,'POST');assert.deepEqual(JSON.parse(init.body).permissions,githubPermissions);catalogAccount=path.includes('/213/')?'gamma':'beta';return j({token:'ghs_catalog_fixture_'+String(++catalogTokens).padStart(16,'0'),expires_at:new Date(t+3600000).toISOString(),permissions:githubPermissions},201)}
   if(path.endsWith('/access_tokens')){assert.equal(method,'POST');assert.deepEqual(JSON.parse(init.body).permissions,githubPermissions);assert.equal(JSON.parse(init.body).repository_ids.length,1);const id=JSON.parse(init.body).repository_ids[0];tokenNumber++;return j({token:'ghs_fixture_token_'+String(tokenNumber).padStart(16,'0')+(tokenNumber%2===0?'.'+('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef0123456789_-'.repeat(20))+'.fictional_signature':''),expires_at:new Date(t+3600000).toISOString(),permissions:githubPermissions,repositories:[{id}]},201)}
   if(shared&&a.id===11){
    const m=path.match(/^\/(?:orgs|users)\/([^/]+)\/installation$|^\/repos\/([^/]+)\/[^/]+\/installation$/),target=m?.[1]||m?.[2]||({'/app/installations/211':'alpha','/app/installations/212':'beta','/app/installations/213':'gamma'})[path];
    if(target==='beta'&&pendingBeta||target==='alpha'&&denyAlpha||!['alpha','beta','gamma'].includes(target))return j({},404);
    if(target!=='alpha')return j({...inst(a,target==='beta'||target==='gamma'&&gammaSelected?'selected':'all'),id:target==='beta'?212:213,account:{login:target,id:target==='beta'?112:113,type:'Organization'}});
   }
   if(a.owner.login==='beta'&&pendingBeta||a.owner.login==='alpha'&&denyAlpha)return j({},404);
   return j(inst(a,a.owner.login==='alpha'?'all':'selected'));
  }
  const m=path.match(/^\/repos\/([^/]+)\/([^/]+)(.*)$/);assert.ok(m);const [,owner,repo,suffix]=m;
  const id=repo==='future'?'2345':owner==='public'?'3456':'1234';lastRepo=id;
  if(owner==='alpha'||shared&&['beta','gamma'].includes(owner))assert.ok(auth?.startsWith('Bearer ghs_fixture_token_'),'configured repo must never downgrade');
  if(owner==='public')assert.ok(auth===null||auth==='Bearer legacy-fictional','legacy explicit auth or anonymous');
  if(failRead&&failRead.path===suffix){const x=failRead;failRead=null;return j({},x.status,x.headers??{})}
  const {raw,blob}=records(id);if(!suffix)return j({id:Number(id)});
  if(suffix==='/git/ref/heads/workbench-coordination/v1')return j({ref:'refs/heads/workbench-coordination/v1',object:{type:'commit',sha:head}});
  if(suffix==='/git/ref/heads/main')return j({ref:'refs/heads/main',object:{type:'commit',sha:main}});
  if(suffix==='/git/commits/'+head)return j({sha:head,tree:{sha:tree}});
  if(suffix==='/git/trees/'+tree)return j({sha:tree,truncated:false,tree:[{path:'ledger.json',type:'blob',mode:'100644',sha:blob}]});
  if(suffix==='/git/blobs/'+blob)return j({sha:blob,encoding:'base64',content:raw.toString('base64'),size:raw.length});
  if(suffix==='/pulls/8')return j({html_url:'https://github.com/'+owner+'/'+repo+'/pull/8',state:'open',head:{sha:candidate},base:{ref:'main',repo:{id:Number(id)}}});
  if(suffix==='/compare/'+main+'...'+candidate)return j({merge_base_commit:{sha:main},behind_by:0,status:'ahead'});
  throw Error('unexpected fixture route '+suffix+' for '+lastRepo);
 };
 const provider=createAppProvider({fetcher,clock:()=>t}),route=(p,b,h=human,headers={})=>githubConnectionRoute(request('/api/github-connection'+p,b,headers),db,{env,human:h,provider,clock:()=>t});
 async function begin(account){const r=await route('/begin',{account,type:'Organization'});assert.equal(r.status,200,await r.clone().text());const v=await r.json(),url=new URL(v.action);assert.equal(url.origin,'https://github.com');assert.equal(url.pathname,'/organizations/'+account+'/settings/apps/new');assert.deepEqual(v.manifest.default_permissions,githubPermissions);assert.equal(v.manifest.public,false);assert.equal(v.manifest.hook_attributes.active,false);assert.deepEqual(v.manifest.default_events,[]);return url.searchParams.get('state')}
 async function convert(account,state){const r=await route('/manifest-callback?code='+account+'&state='+state);assert.equal(r.status,303,await r.clone().text());assert.match(r.headers.get('location'),/^https:\/\/github.com\/apps\/fixture-[a-z]+\/installations\/new\?state=/)}
 async function connect(account){const s=await begin(account);await convert(account,s);const r=await route('/installation-callback?setup_action=install&installation_id='+inst(apps.get(account)).id+'&state='+s);assert.equal(r.status,303,await r.clone().text());return s}
 const reader=(settings=env)=>createConfiguredCoordinationReader({db,env:settings,fetcher,provider,clock:()=>t});
 return {db,route,begin,convert,connect,reader,calls,state,provider,fetcher,oauthCalls:()=>oauthCalls,oauthUser:v=>{oauthUser=v},oauthMembership:v=>{oauthMembership=v},gammaSelected:()=>{gammaSelected=true},advance:ms=>{t+=ms},allowBeta:()=>{pendingBeta=false},disallowAlpha:()=>{denyAlpha=true},fail:(path,status,headers)=>{failRead={path,status,headers}},mutateApp:(account,value)=>apps.set(account,value),failApp:status=>{failAppRead=status},tokens:()=>tokenNumber,delayDelete:v=>{delayDelete=v},deleteStatus:v=>{deleteStatus=v},deleteReads:v=>{deleteReads=v},selectionRepos:v=>{selectionRepos=v},uninstalled};
}
test('real manifest/JWT key format and restricted owner-only protected connection, one-time callback, replacement does not revoke valid app',async()=>{
 const f=fixture();try{
  const jwt=await appJWT({id:11,pem:otherPem},time);assert.ok(verify('RSA-SHA256',Buffer.from(jwt.split('.').slice(0,2).join('.')),kp.publicKey,Buffer.from(jwt.split('.')[2],'base64url')));
  assert.equal((await f.route('/begin',{account:'alpha',type:'Organization'},null)).status,403);
  assert.equal((await f.route('/begin',{account:'alpha',type:'Organization'},human,{origin:'https://evil.test'})).status,403);
  assert.equal((await f.route('/begin',{account:'alpha',type:'Organization'},human,{authorization:'Bearer fictional'})).status,403);
  const state=await f.begin('alpha');
  assert.equal((await f.route('/manifest-callback?code=alpha&state='+state,undefined,{id:'other'})).status,409);
  await f.convert('alpha',state);assert.equal((await f.route('/manifest-callback?code=alpha&state='+state)).status,409);
  assert.equal((await f.route('/installation-callback?setup_action=install&installation_id=999&state='+state)).status,409);
  assert.equal((await f.route('/installation-callback?setup_action=install&installation_id=211&state='+state)).status,303);
  const replacement=await f.begin('alpha');await f.convert('alpha',replacement);assert.equal((await f.route('/installation-callback?setup_action=request&state='+replacement)).status,303);
  assert.equal((await (await f.route('')).json()).connections[0].version,1);await f.reader()(project());
  assert.equal((await f.route('/installation-callback?setup_action=install&installation_id=211&state='+replacement)).status,303);
  assert.equal((await (await f.route('')).json()).connections[0].version,2);assert.equal((await f.route('/disconnect',{account:'alpha',version:1})).status,409);
 }finally{f.db.close()}
});
test('multi-account installation proof, pending org approval and encrypted persistence, future repo plus no anonymous downgrade',async()=>{
 const f=fixture();try{
  await f.connect('alpha');const beta=await f.begin('beta');await f.convert('beta',beta);
  assert.equal((await f.route('/installation-callback?setup_action=request&state='+beta)).status,303);
  let status=await (await f.route('')).json();assert.deepEqual(status.connections.map(x=>[x.account,x.status,x.access]),[['alpha','Connected','All Repositories']]);assert.equal(status.pending[0].account,'beta');
  assert.equal((await f.route('/finish',{id:status.pending[0].id})).status,503);f.allowBeta();assert.equal((await f.route('/finish',{id:status.pending[0].id})).status,200);
  status=await (await f.route('')).json();assert.deepEqual(status.connections.map(x=>[x.account,x.access]),[['alpha','All Repositories'],['beta','Selected Repositories']]);
  assert.doesNotMatch(JSON.stringify(status),/PRIVATE KEY|fictional-unused|fixture_token_/);
  const rows=f.db.sqlite.prepare('SELECT * FROM workbench_github_connections').all();assert.doesNotMatch(JSON.stringify(rows),/PRIVATE KEY|fictional-unused|fixture_token_/);
  const reader=f.reader();const a=await reader(project(),{releaseCheck:{prUrl:'https://github.com/alpha/fixture/pull/8',candidate}});assert.equal(a.main,main);assert.equal(a.head,head);assert.deepEqual(a.state,f.state);
  assert.equal(f.tokens(),1);await reader(project());assert.equal(f.tokens(),1);
  await reader(project('alpha','future','2345'));assert.equal(f.tokens(),2);
  await reader(project('public','repo','3456'));assert.equal(f.tokens(),2);
  await f.reader({...env,WORKBENCH_COORDINATION_READ_TOKEN:'legacy-fictional'})(project('public','repo','3456'));
  f.advance(3600000);await reader(project());assert.equal(f.tokens(),3);
  f.disallowAlpha();f.advance(3600000);await assert.rejects(reader(project()),/access missing/i);
  assert.equal((await (await f.route('')).json()).connections[0].status,'Access Missing');
  assert.equal((await f.route('/disconnect',{account:'alpha',version:999})).status,409);
  assert.equal((await f.route('/disconnect',{account:'alpha',version:1})).status,200);
  assert.equal((await (await f.route('')).json()).connections.length,1);
 }finally{f.db.close()}
});
test('authenticated independent exact ledger worker start; expired token bounded refresh, transient retry and throttling no record or gate change',async()=>{
 const f=fixture();try{
  await f.connect('alpha');const reader=f.reader(),p=project(),i='issue-1',r='run-1';p.workflowTeam={version:2,id:'team:'+p.id};p.queueControl={revision:1,activeIssueId:i,activeWorkstreamId:'issue:'+i,autoImplementation:true};
  const state={schemaVersion:1,revision:0,projects:[p],issues:[{id:i,projectId:p.id,status:'open',title:'Synthetic',body:'Synthetic scope',target:{identity:p.identity,sourceUrl:p.sourceUrl},draftRevision:1,approval:{authority:'authenticated-instance-owner',draftRevision:1,title:'Synthetic',body:'Synthetic scope'},external:{provider:'github',repositoryId:'1234',externalId:'5001',state:'open',prHead:candidate},workflow:{version:2,teamId:p.workflowTeam.id,coordinationRequired:true,selectedAt:now}}],workstreams:[{id:'issue:'+i,projectId:p.id,title:'Synthetic',status:'queued',updatedAt:now}],events:[],reviews:[],captures:[],intakes:[],pmReviews:[]};
  const grant={id:'agent-fixture',label:'Synthetic agent',projects:[p.id],types:['worker.lifecycle'],workstreams:['issue:'+i]},start={type:'worker.lifecycle',projectId:p.id,taskId:i,workstreamId:'issue:'+i,runId:r,generation:1,seq:0,op:'start',reportId:'start-one',observedAt:now,summary:'Actual synthetic start'};
  f.fail('',401);const started=await applyReport(state,start,grant,{now,coordinationReader:reader});assert.equal(started.state.projects[0].worker.phase,'running');assert.equal(started.state.issues[0].workflowCoordination.work.fence,1);assert.equal(f.tokens(),2);
  f.fail('/git/commits/'+head,503);const ok=await reader(p);assert.equal(ok.main,main);assert.equal(f.calls.filter(c=>c.path.endsWith('/git/commits/'+head)).length,3);
  const before=JSON.stringify(state);f.fail('',429,{'retry-after':'120'});await assert.rejects(applyReport(state,start,grant,{now,coordinationReader:reader}),e=>e.details.reason==='github_throttled'&&e.details.retryAt&&e.details.ownerInputRequired===false);assert.equal(JSON.stringify(state),before);
  assert.equal(started.state.pmReviews.length,0);assert.deepEqual(started.state.issues[0].approval,state.issues[0].approval);
  const error=githubReadError(j({},403,{'x-ratelimit-remaining':'0','x-ratelimit-reset':String(Math.floor(time/1000)+60)}),time,true);assert.equal(error.details.reason,'github_throttled');
 }finally{f.db.close()}
});
test('hosted owner route isolated from agent credentials and synthetic preview; configured encrypted record fails closed on missing key or altered permissions',async()=>{
 const f=fixture();try{
  const worker=createWorker({verify:r=>r.headers.get('x-fixture-owner')==='yes',githubConnectionProvider:f.provider});const w=(path,body,headers={})=>worker.fetch(request('/api/github-connection'+path,body,headers),{DB:f.db,...env});
  assert.equal((await w('')).status,403);assert.equal((await w('/begin',{account:'alpha',type:'Organization'},{'x-fixture-owner':'yes',authorization:'Bearer fictional'})).status,403);
  assert.equal((await w('',undefined,{'x-fixture-owner':'yes'})).status,200);
  const preview=createWorker({verify:()=>true,githubConnectionPreview:true,githubConnectionProvider:f.provider});assert.equal((await preview.fetch(request('/api/github-connection/begin',{account:'alpha',type:'Organization'}),{DB:f.db,...env})).status,403);
  await f.connect('alpha');await assert.rejects(f.reader({})(project()),/protected.*storage/i);
  const changed=app();changed.permissions={...githubPermissions,contents:'write'};f.mutateApp('alpha',changed);assert.equal((await f.route('/renew',{account:'alpha',version:1})).status,409);
 }finally{f.db.close()}
});
test('missing, malformed or conflicting optional key never prevents local startup; existing encrypted account fails closed',async()=>{
 const {connectionEnvironment}=await import('../server/github-connection-key.mjs'),{mkdtemp,rm}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{join}=await import('node:path'),{spawn}=await import('node:child_process'),net=await import('node:net');
 const key=env.WORKBENCH_GITHUB_CONNECTION_KEY,missing='/nonexistent-synthetic-key';
 for(const e of [{WORKBENCH_GITHUB_CONNECTION_KEY_FILE:missing},{WORKBENCH_GITHUB_CONNECTION_KEY:'invalid'},{WORKBENCH_GITHUB_CONNECTION_KEY:key,WORKBENCH_GITHUB_CONNECTION_KEY_FILE:missing}]){
  const resolved=await connectionEnvironment(e,async()=>{throw Error('synthetic unavailable file')});assert.equal(resolved.WORKBENCH_GITHUB_CONNECTION_KEY,undefined);assert.equal(resolved.WORKBENCH_GITHUB_CONNECTION_KEY_FILE,undefined);
 }
 assert.equal((await connectionEnvironment({WORKBENCH_GITHUB_CONNECTION_KEY_FILE:'mock'},async()=>key+'\n')).WORKBENCH_GITHUB_CONNECTION_KEY,key);
 const f=fixture();try{await f.connect('alpha');for(const settings of [{},{WORKBENCH_GITHUB_CONNECTION_KEY:'malformed'}]){
  await assert.rejects(f.reader(settings)(project()),/protected.*storage/i);const view=await f.reader(settings)(project('public','repo','3456'));assert.equal(view.main,main);
 }}finally{f.db.close()}
 const dir=await mkdtemp(join(tmpdir(),'wb-optional-key-test-'));const sock=net.createServer();await new Promise(r=>sock.listen(0,'127.0.0.1',r));const port=sock.address().port;await new Promise(r=>sock.close(r));const child=spawn(process.execPath,['server/local.mjs','--demo','--port',String(port),'--data',join(dir,'state.json')],{env:{...process.env,WORKBENCH_LOCAL_AUTH:'0',WORKBENCH_GITHUB_CONNECTION_KEY_FILE:join(dir,'missing-secret'),WORKBENCH_GITHUB_CONNECTION_KEY:''},stdio:['ignore','pipe','pipe']});
 try{await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Local startup timed out')),10000);child.stdout.once('data',()=>{clearTimeout(timer);resolve()});child.once('exit',c=>{clearTimeout(timer);reject(Error('Local startup exited '+c))})});const res=await fetch('http://127.0.0.1:'+port+'/api/state');assert.equal(res.status,200);assert.equal((await res.json()).schemaVersion,1)}
 finally{if(child.exitCode===null){child.kill('SIGTERM');await new Promise(r=>child.once('exit',r))}await rm(dir,{recursive:true,force:true})}
});

test('documented manifest integration omits public/slug; exact signed identity and same-owner install still verified',async()=>{
 const f=fixture();try{
  const documented=app();delete documented.public;delete documented.slug;f.mutateApp('alpha',documented);
  const state=await f.begin('alpha');const out=await f.route('/manifest-callback?code=alpha&state='+state);assert.equal(out.status,303,await out.clone().text());
  assert.match(out.headers.get('location'),/^https:\/\/github.com\/apps\/fixture-alpha\/installations\/new/);
  assert.equal((await f.route('/installation-callback?setup_action=install&installation_id=211&state='+state)).status,303);
  assert.equal((await(await f.route('')).json()).connections[0].status,'Connected');
 }finally{f.db.close()}
});
test('failed single-use conversion reports owner recovery without replay, exact App PEM recovery preserves valid older connection',async()=>{
 const f=fixture();try{
  const state=await f.begin('alpha');const broken=app();broken.public=true;f.mutateApp('alpha',broken);
  const failed=await f.route('/manifest-callback?code=alpha&state='+state);assert.equal(failed.status,303);assert.equal(failed.headers.get('location'),'/github-connection.html?setup=recovery');
  assert.equal((await f.route('/manifest-callback?code=alpha&state='+state)).status,409);
  assert.equal(f.calls.filter(x=>x.path.startsWith('/app-manifests/')).length,1);
  const n=await (await f.route('')).json();assert.equal(n.recovery[0].account,'alpha');assert.equal(n.connections.length,0);assert.doesNotMatch(JSON.stringify(n),/PRIVATE KEY|fixture_token/);
  const documented=app();delete documented.public;delete documented.slug;f.mutateApp('alpha',documented);
  const payload={account:'alpha',type:'Organization',appId:11,pem};
  assert.equal((await f.route('/recover',payload,null)).status,403);
  assert.equal((await f.route('/recover',payload,human,{origin:'https://evil.test'})).status,403);
  assert.equal((await f.route('/recover',payload,human,{authorization:'Bearer fictional'})).status,403);
  assert.equal((await f.route('/recover',{...payload,account:'beta'})).status,409);
  assert.equal((await f.route('/recover',{...payload,pem:'bad'})).status,503);
  const recovered=await f.route('/recover',payload);assert.equal(recovered.status,200,await recovered.clone().text());const result=await recovered.json();assert.equal(result.status,'Connected');
  assert.equal((await(await f.route('')).json()).connections[0].status,'Connected');assert.equal((await(await f.route('')).json()).recovery.length,0);
  const forbidden=app();forbidden.permissions={...githubPermissions,contents:'write'};f.mutateApp('alpha',forbidden);assert.equal((await f.route('/recover',payload)).status,409);assert.equal((await(await f.route('')).json()).connections[0].version,1);
  assert.doesNotMatch(JSON.stringify(f.db.sqlite.prepare('SELECT * FROM workbench_github_connections').all()),/PRIVATE KEY|fictional-unused/);
 }finally{f.db.close()}
});

test('one-use conversion persists protected material before signed read; retry verifies without another provider POST',async()=>{
 const f=fixture();try{
  const state=await f.begin('alpha');f.failApp(503);const out=await f.route('/manifest-callback?code=alpha&state='+state);assert.equal(out.status,303);assert.equal(out.headers.get('location'),'/github-connection.html?setup=verify');
  const stored=f.db.sqlite.prepare('SELECT phase,cipher FROM workbench_github_connection_flows').get();assert.equal(stored.phase,'verify_app');assert.ok(stored.cipher);assert.doesNotMatch(stored.cipher,/PRIVATE KEY|fictional/);
  const first=(await(await f.route('')).json()).pending[0];assert.equal(first.status,'Verify App');assert.equal(first.installUrl,undefined);
  assert.equal((await f.route('/manifest-callback?code=alpha&state='+state)).status,409);assert.equal(f.calls.filter(x=>x.path.startsWith('/app-manifests/')).length,1);
  assert.equal((await f.route('/finish',{id:first.id})).status,200);assert.equal((await(await f.route('')).json()).connections[0].status,'Connected');
 }finally{f.db.close()}
});
test('existing App pending remains owner-bound, no App creation, no grant mutation, malformed slug/public/oversized keys refused',async()=>{
 const f=fixture();try{
  const payload={account:'beta',type:'Organization',appId:12,pem};const v=await f.route('/recover',payload);assert.equal(v.status,200);const r=await v.json();assert.equal(r.status,'Setup Needed');assert.match(r.installUrl,/^https:\/\/github.com\/apps\/fixture-beta\/installations\/new\?state=/);
  assert.equal(f.calls.filter(x=>x.path.startsWith('/app-manifests/')).length,0);const pending=(await(await f.route('')).json()).pending[0];assert.equal(pending.installUrl,r.installUrl);assert.equal((await f.route('/finish',{id:pending.id},{id:'wrong'})).status,409);
  f.allowBeta();assert.equal((await f.route('/finish',{id:pending.id})).status,200);
  for(const bad of [{...app('beta',12),public:true},{...app('beta',12),slug:'wrong'},{...app('beta',12),slug:undefined,html_url:'https://github.com.evil.test/apps/fixture-beta'},{...app('beta',12),events:['push']}]){f.mutateApp('beta',bad);assert.equal((await f.route('/recover',payload)).status,409)}
  assert.equal((await f.route('/recover',{...payload,pem:'a'.repeat(25000)})).status,413);
  const preview=createWorker({verify:()=>true,githubConnectionPreview:true,githubConnectionProvider:f.provider});assert.equal((await preview.fetch(request('/api/github-connection/recover',payload),{DB:f.db,...env})).status,403);
  assert.equal((await(await f.route('')).json()).connections[0].version,1);
 }finally{f.db.close()}
});
test('personal account recovery authenticates the exact User App and only its personal installation',async()=>{
 const f=fixture();try{
  const personal={...app('person',13),owner:{login:'person',id:113,type:'User'}};delete personal.public;delete personal.slug;f.mutateApp('person',personal);
  const v=await f.route('/recover',{account:'person',type:'User',appId:13,pem});assert.equal(v.status,200,await v.clone().text());assert.equal((await v.json()).status,'Connected');
  const summary=(await(await f.route('')).json()).connections[0];assert.deepEqual([summary.account,summary.type,summary.status],['person','User','Connected']);
  assert.ok(f.calls.some(x=>x.path==='/users/person/installation'&&x.authenticated));assert.ok(!f.calls.some(x=>x.path==='/orgs/person/installation'||x.path.startsWith('/app-manifests/')));
 }finally{f.db.close()}
});

test('single existing App explicitly enabled: same encrypted registration, distinct org installations, no new PEM or manifest and no foreign consent',async()=>{
 const f=fixture({shared:true});try{
  await f.connect('alpha');
  const old=f.db.sqlite.prepare('select cipher from workbench_github_connections where owner_login=?').get('alpha').cipher;
  assert.equal((await f.route('/enable-shared',{account:'alpha',version:1},null)).status,403);
  assert.equal((await f.route('/enable-shared',{account:'alpha',version:1})).status,200);
  assert.equal(f.db.sqlite.prepare('select cipher from workbench_github_connections where owner_login=?').get('alpha').cipher,old);
  f.mutateApp('alpha',{...app(),public:true});
  let status=await(await f.route('')).json();assert.equal(status.sharedApp.account,'alpha');assert.equal(status.sharedApp.appId,11);
  const beta=await f.route('/add-account',{account:'beta',type:'Organization'});assert.equal(beta.status,200);const b=await beta.json();assert.match(b.installUrl,/^https:\/\/github.com\/apps\/fixture-alpha\/installations\/new\?state=/);assert.doesNotMatch(JSON.stringify(b),/PRIVATE KEY|fixture_token/);
  const state=new URL(b.installUrl).searchParams.get('state');assert.equal((await f.route('/installation-callback?setup_action=install&installation_id=213&state='+state,undefined,{id:'other'})).status,409);assert.equal((await f.route('/installation-callback?setup_action=install&installation_id=213&state='+state)).status,409);
  assert.equal((await f.route('/installation-callback?setup_action=request&state='+state)).status,303);
  status=await(await f.route('')).json();assert.equal(status.connections.length,1);assert.equal(status.pending[0].account,'beta');
  assert.equal((await f.route('/finish',{id:status.pending[0].id})).status,503);
  f.allowBeta();assert.equal((await f.route('/finish',{id:status.pending[0].id})).status,200);
  assert.equal((await f.route('/finish',{id:status.pending[0].id})).status,409);
  const gamma=await(await f.route('/add-account',{account:'gamma',type:'Organization'})).json();assert.deepEqual(gamma,{status:'Connected'});
  status=await(await f.route('')).json();assert.deepEqual(status.connections.map(x=>[x.account,x.access]),[['alpha','All Repositories'],['beta','Selected Repositories'],['gamma','All Repositories']]);
  const reader=f.reader();await reader(project('alpha'));await reader(project('beta'));await reader(project('gamma','future','2345'));await reader(project('public','repo','3456'));
  assert.equal(f.calls.filter(c=>c.path.startsWith('/app-manifests/')).length,1);
  assert.deepEqual(f.calls.filter(c=>c.path.endsWith('/access_tokens')&&!c.catalog).map(c=>c.path),['/app/installations/211/access_tokens','/app/installations/212/access_tokens','/app/installations/213/access_tokens']);
  assert.equal((await f.route('/disconnect',{account:'alpha',version:1})).status,200);
  await reader(project('gamma'));assert.equal((await f.route('/forget-shared',{})).status,409);
  assert.equal((await f.route('/disconnect',{account:'beta',version:1})).status,200);
  assert.equal((await(await f.route('')).json()).connections.length,1);
  assert.equal((await f.route('/disconnect',{account:'gamma',version:1})).status,200);
  assert.equal((await f.route('/forget-shared',{})).status,200);
  assert.equal((await(await f.route('')).json()).sharedApp,null);
 }finally{f.db.close()}
});

test('shared opt-in and account additions reject stale or overprivileged App, wrong target and agent; preview never writes',async()=>{
 const f=fixture({shared:true});try{
  await f.connect('alpha');
  assert.equal((await f.route('/enable-shared',{account:'alpha',version:9})).status,409);
  assert.equal((await f.route('/enable-shared',{account:'alpha',version:1},human,{authorization:'Bearer fictional'})).status,403);
  assert.equal((await f.route('/add-account',{account:'beta',type:'Organization'})).status,409);
  assert.equal((await f.route('/enable-shared',{account:'alpha',version:1})).status,200);
  f.mutateApp('alpha',{...app(),public:true,permissions:{...githubPermissions,contents:'write'}});
  assert.equal((await f.route('/add-account',{account:'beta',type:'Organization'})).status,409);
  assert.equal(f.db.sqlite.prepare('select count(*) count from workbench_github_connection_flows').get().count,1);
  f.mutateApp('alpha',{...app(),public:true});
  assert.equal((await f.route('/add-account',{account:'beta',type:'Organization'},human,{origin:'https://evil.test'})).status,403);
  assert.equal((await f.route('/begin',{account:'beta',type:'Organization'})).status,409);
  assert.equal((await f.route('/recover',{account:'beta',type:'Organization',appId:12,pem})).status,409);
  const reader=f.reader();await reader(project());f.advance(3600000);
  f.mutateApp('alpha',{...app(),public:true,owner:{...app().owner,id:999}});
  await assert.rejects(reader(project()),/identity changed/);assert.equal((await(await f.route('')).json()).connections[0].status,'Access Missing');
  const preview=createWorker({verify:()=>true,githubConnectionPreview:true,githubConnectionProvider:f.provider});
  for(const [route,body] of [['enable-shared',{account:'alpha',version:1}],['add-account',{account:'beta',type:'Organization'}],['forget-shared',{}]])assert.equal((await preview.fetch(request('/api/github-connection/'+route,body),{DB:f.db,...env})).status,403);
  assert.equal((await f.route('/forget-shared',{})).status,409);
 }finally{f.db.close()}
});

test('guided existing App identifies owner from signed key alone, no active registration until owner confirms, account choice then exact final confirmation',async()=>{
 const f=fixture({shared:true});try{
  f.mutateApp('alpha',{...app(),public:true});
  assert.equal((await f.route('/inspect-app',{appId:11,pem,shared:true},null)).status,403);
  const r=await f.route('/inspect-app',{appId:11,pem,shared:true});assert.equal(r.status,200);const v=await r.json();
  assert.equal(v.registration.owner,'alpha');assert.equal(v.registration.type,'Organization');assert.equal(v.registration.appId,11);assert.doesNotMatch(JSON.stringify(v),/PRIVATE KEY|fixture_token/);
  assert.equal((await(await f.route('')).json()).sharedApp,null);
  assert.equal((await f.route('/confirm-app',{id:v.registration.id}, {id:'other'})).status,409);
  assert.equal((await f.route('/confirm-app',{id:v.registration.id})).status,200);
  assert.equal((await f.route('/confirm-app',{id:v.registration.id})).status,409);
  const status=await(await f.route('')).json();assert.equal(status.sharedApp.appId,11);assert.equal(status.connections.length,0);
  const started=await(await f.route('/start-installation',{})).json();const state=new URL(started.installUrl).searchParams.get('state');
  assert.equal((await f.route('/installation-callback?setup_action=install&installation_id=213&state='+state,undefined,{id:'other'})).status,409);
  assert.equal((await f.route('/installation-callback?setup_action=install&installation_id=213&state='+state)).status,303);
  let current=await(await f.route('')).json();assert.equal(current.connections.length,0);assert.equal(current.installationConfirmations[0].account,'gamma');
  assert.equal((await f.route('/confirm-installation',{id:current.installationConfirmations[0].id})).status,200);
  assert.equal((await f.route('/confirm-installation',{id:current.installationConfirmations[0].id})).status,409);
  current=await(await f.route('')).json();assert.equal(current.connections[0].account,'gamma');assert.equal(f.calls.filter(c=>c.path.startsWith('/app-manifests/')).length,0);
  await f.reader()(project('gamma'));assert.equal(f.calls.filter(c=>c.path.endsWith('/access_tokens')).at(-1).path,'/app/installations/213/access_tokens');
 }finally{f.db.close()}
});

test('guided one-click manifest, no account guessed; existing registered-account fallback verifies one exact target and explicit final consent',async()=>{
 const f=fixture({shared:true});try{
  const r=await f.route('/begin-guided',{shared:true});assert.equal(r.status,200);const v=await r.json(),u=new URL(v.action);assert.equal(u.pathname,'/settings/apps/new');assert.equal(v.manifest.public,true);assert.deepEqual(v.manifest.default_permissions,githubPermissions);assert.equal(v.manifest.request_oauth_on_install,false);
  assert.equal((await f.route('/begin-guided',{shared:true})).status,409);
  const state=u.searchParams.get('state');assert.equal((await f.route('/manifest-callback?code=alpha&state='+state,undefined,{id:'other'})).status,409);
  assert.equal((await f.route('/manifest-callback?code=alpha&state='+state)).status,303);
  assert.equal((await f.route('/manifest-callback?code=alpha&state='+state)).status,409);
  let st=await(await f.route('')).json();assert.equal(st.sharedApp,null);assert.equal(st.registrations[0].owner,'alpha');
  assert.equal((await f.route('/confirm-app',{id:st.registrations[0].id})).status,200);
  f.db.sqlite.prepare('INSERT INTO workbench_records(kind,id,ordinal,record) VALUES(?,?,?,?)').run('projects','fixture-beta',0,JSON.stringify({id:'fixture-beta',sourceUrl:'https://github.com/beta/fixture',identity:{provider:'github',externalId:'1234'}}));
  const install=await(await f.route('/start-installation',{})).json(),is=new URL(install.installUrl).searchParams.get('state');assert.equal((await f.route('/installation-callback?setup_action=request&state='+is)).status,303);
  st=await(await f.route('')).json();assert.deepEqual(st.guidedPending[0].accounts,['alpha','beta']);const id=st.guidedPending[0].id;
  const calls=f.calls.length;assert.equal((await f.route('/find-installation',{id,account:'gamma'})).status,403);assert.equal(f.calls.length,calls);
  assert.equal((await f.route('/find-installation',{id,account:'beta'})).status,503);f.allowBeta();
  assert.equal((await f.route('/find-installation',{id,account:'beta'})).status,200);st=await(await f.route('')).json();assert.equal(st.connections.length,0);assert.equal(st.installationConfirmations[0].account,'beta');
  assert.equal((await f.route('/confirm-installation',{id},human,{origin:'https://evil.test'})).status,403);
  assert.equal((await f.route('/confirm-installation',{id})).status,200);await f.reader()(project('beta'));
  assert.equal(f.calls.filter(c=>c.path.startsWith('/app-manifests/')).length,1);assert.equal(f.calls.filter(c=>c.path==='/app/installations').length,0);
 }finally{f.db.close()}
});
test('guided import rejects wrong signed App and old permission scope, synthetic and agent actions, expired draft and no registration side effect',async()=>{
 const f=fixture({shared:true});try{
  assert.equal((await f.route('/inspect-app',{appId:11,pem,shared:false})).status,400);
  f.mutateApp('alpha',{...app(),public:true,permissions:{...githubPermissions,pull_requests:'write'}});assert.equal((await f.route('/inspect-app',{appId:11,pem,shared:true})).status,409);
  f.mutateApp('alpha',{...app(),public:true});const v=await(await f.route('/inspect-app',{appId:11,pem,shared:true})).json();f.advance(3600001);
  assert.equal((await f.route('/confirm-app',{id:v.registration.id})).status,409);assert.equal((await(await f.route('')).json()).sharedApp,null);
  const preview=createWorker({verify:()=>true,githubConnectionPreview:true,githubConnectionProvider:f.provider});
  for(const [op,body] of [['begin-guided',{shared:true}],['inspect-app',{appId:11,pem,shared:true}],['confirm-app',{id:v.registration.id}],['start-installation',{}],['find-installation',{id:v.registration.id,account:'alpha'}],['confirm-installation',{id:v.registration.id}]])assert.equal((await preview.fetch(request('/api/github-connection/'+op,body),{DB:f.db,...env})).status,403);
 }finally{f.db.close()}
});

test('guided same-origin form handoff is specifically bounded, private and scoped to exact GitHub POST without widening main CSP',async()=>{
 const f=fixture({shared:true});try{
  const go=(origin=base,body='shared=true',humanIdentity=human)=>githubConnectionRoute(new Request(base+'/api/github-connection/begin-guided-page',{method:'POST',headers:{origin,'content-type':'application/x-www-form-urlencoded'},body}),f.db,{env,human:humanIdentity,provider:f.provider,clock:()=>time});
  assert.equal((await go('https://evil.test')).status,403);assert.equal((await go('null')).status,403);assert.equal((await go(base,'shared=false')).status,400);assert.equal((await go(base,'shared=true',null)).status,403);
  const r=await go();assert.equal(r.status,200);assert.match(r.headers.get('content-type'),/text\/html/);assert.equal(r.headers.get('cache-control'),'private, no-store');assert.equal(r.headers.get('referrer-policy'),'no-referrer');assert.match(r.headers.get('content-security-policy'),/form-action https:\/\/github.com;/);
  const h=await r.text();assert.match(h,/action="https:\/\/github.com\/settings\/apps\/new\?state=[A-Za-z0-9_-]{43}"/);assert.match(h,/github-redirect\.js/);assert.match(h,/&quot;public&quot;:true/);assert.doesNotMatch(h,/PRIVATE KEY|fixture_token|organizations\//);
  const assets=createWorker({verify:()=>true});for(const path of ['/','/index.html','/github-connection.html','/styles.css']){const result=await assets.fetch(new Request(base+path),{ASSETS:{fetch:()=>new Response('fixture')}});assert.equal(result.headers.get('referrer-policy'),path==='/styles.css'?'no-referrer':'same-origin');if(path==='/')assert.match(result.headers.get('content-security-policy'),/form-action 'self'$/);}
  assert.equal((await go()).status,409);
 }finally{f.db.close()}
});

test('owner dismisses exact interrupted and expired setup only, preserving all other history and connection identity',async()=>{
 const f=fixture();try{
  const a=await(await f.route('/begin',{account:'alpha',type:'Organization'})).json(),hash=H(new URL(a.action).searchParams.get('state'));
  const second=await(await f.route('/begin',{account:'beta',type:'Organization'})).json(),other=H(new URL(second.action).searchParams.get('state'));
  f.db.sqlite.prepare("UPDATE workbench_github_connection_flows SET phase='recovery',expires_at=0 WHERE state_hash=?").run(hash);
  const status=await(await f.route('')).json();assert.ok(status.partialSetups.some(x=>x.id===hash&&x.expired));assert.ok(status.partialSetups.some(x=>x.id===other&&!x.expired));
  const route=(who,body,headers={})=>githubConnectionRoute(request('/api/github-connection/dismiss-setup',body,headers),f.db,{env,human:who,provider:f.provider,clock:()=>time});
  assert.equal((await route({id:'owner:foreign'},{id:hash})).status,409);
  assert.equal((await route(human,{id:hash},{origin:'https://evil.test'})).status,403);
  const before=f.calls.length;assert.equal((await route(human,{id:hash})).status,200);assert.equal(f.calls.length,before);
  assert.equal(f.db.sqlite.prepare('SELECT phase FROM workbench_github_connection_flows WHERE state_hash=?').get(hash).phase,'cancelled');
  assert.equal(f.db.sqlite.prepare('SELECT phase FROM workbench_github_connection_flows WHERE state_hash=?').get(other).phase,'manifest');
  assert.equal((await route(human,{id:hash})).status,409);
  f.db.sqlite.prepare("UPDATE workbench_github_connection_flows SET phase='complete' WHERE state_hash=?").run(other);
  assert.equal((await route(human,{id:other})).status,409);
 }finally{f.db.close()}
});

test('fresh verified known-account callback automatically binds; uncertain account requires manual confirmation and replay cannot bind',async()=>{
 const f=fixture({shared:true});try{
  f.mutateApp('alpha',{...app(),public:true});const r=await(await f.route('/inspect-app',{appId:11,pem,shared:true})).json();await f.route('/confirm-app',{id:r.registration.id});
  f.db.sqlite.prepare('INSERT INTO workbench_records(kind,id,ordinal,record) VALUES(?,?,?,?)').run('projects','fixture-beta',0,JSON.stringify({id:'fixture-beta',sourceUrl:'https://github.com/beta/fixture',identity:{provider:'github',externalId:'1234'}}));
  f.allowBeta();const started=await(await f.route('/start-installation',{})).json(),state=new URL(started.installUrl).searchParams.get('state');
  const callback='/installation-callback?setup_action=install&installation_id=212&state='+state;
  assert.equal((await f.route(callback,undefined,{id:'other'})).status,409);
  assert.equal((await f.route(callback)).status,303);
  let st=await(await f.route('')).json();assert.equal(st.sharedApp.name,'Fixture alpha');assert.equal(st.connections[0].account,'beta');assert.equal(st.installationConfirmations.length,0);assert.deepEqual(st.connections[0].repositories,[{name:'fixture-selected',url:'https://github.com/beta/fixture-selected'}]);
  assert.equal((await f.route(callback)).status,409);
  const next=await(await f.route('/start-installation',{})).json(),state2=new URL(next.installUrl).searchParams.get('state');
  assert.equal((await f.route('/installation-callback?setup_action=install&installation_id=213&state='+state2)).status,303);st=await(await f.route('')).json();assert.equal(st.connections.length,1);assert.equal(st.installationConfirmations[0].account,'gamma');
  f.advance(600000);const stale=await(await f.route('/start-installation',{})).json(),state3=new URL(stale.installUrl).searchParams.get('state');assert.equal((await f.route('/installation-callback?setup_action=install&installation_id=211&state='+state3)).status,303);st=await(await f.route('')).json();assert.equal(st.connections.length,1);assert.ok(st.installationConfirmations.some(c=>c.account==='alpha'));
 }finally{f.db.close()}
});

test('confirmed exact uninstall validates provider absence before clearing only matching local connection',async()=>{
 const f=fixture({shared:true});try{
  await f.connect('alpha');f.allowBeta();await f.connect('beta');
  const r={account:'alpha',version:1,confirm:true};
  assert.equal((await f.route('/disconnect-installation',{...r,confirm:false})).status,400);
  assert.equal((await f.route('/disconnect-installation',{...r,version:999})).status,409);
  f.delayDelete(true);assert.equal((await f.route('/disconnect-installation',r)).status,409);
  assert.equal((await(await f.route('')).json()).connections.length,2);
  f.delayDelete(false);assert.equal((await f.route('/disconnect-installation',r)).status,200);
  const st=await(await f.route('')).json();assert.deepEqual(st.connections.map(c=>c.account),['beta']);
  assert.deepEqual([...f.uninstalled],[211]);assert.ok(f.calls.filter(c=>c.method==='DELETE').every(c=>c.path==='/app/installations/211'));
  assert.equal((await f.route('/disconnect-installation',r)).status,409);
 }finally{f.db.close()}
});

test('GitHub documented 204 and delayed 202 both require exact 404 readback, failure retains connection',async()=>{
 for(const status of [204,202,403]){const f=fixture({shared:true});try{await f.connect('alpha');f.deleteStatus(status);f.deleteReads(status===202?2:0);const r={account:'alpha',version:1,confirm:true};const result=await f.route('/disconnect-installation',r);assert.equal(result.status,status===403?503:200,await result.clone().text());assert.equal((await(await f.route('')).json()).connections.length,status===403?1:0);assert.equal(f.calls.filter(c=>c.method==='DELETE').length,1);assert.equal(f.uninstalled.has(211),status!==403)}finally{f.db.close()}}
});

test('already absent exact installation reconciles without repeating DELETE',async()=>{const f=fixture({shared:true});try{await f.connect('alpha');f.uninstalled.add(211);assert.equal((await f.route('/disconnect-installation',{account:'alpha',version:1,confirm:true})).status,200);assert.equal(f.calls.filter(c=>c.method==='DELETE').length,0);assert.equal((await(await f.route('')).json()).connections.length,0)}finally{f.db.close()}});

 test('one-time App OAuth associates fresh unknown selected one/multiple and all installations without Workbench confirmation',async()=>{
 const f=fixture({shared:true,oauth:true});try{f.allowBeta();f.gammaSelected();const begun=await(await f.route('/begin-guided',{shared:true})).json(),registrationState=new URL(begun.action).searchParams.get('state');assert.deepEqual(begun.manifest.callback_urls,[base+'/api/github-connection/oauth-callback']);assert.equal((await f.route('/manifest-callback?code=alpha&state='+registrationState)).status,303);const before=await(await f.route('')).json();assert.equal(before.registrations.length,1);const confirmed=await(await f.route('/confirm-app',{id:before.registrations[0].id})).json(),auth=new URL(confirmed.authorizationUrl);assert.equal(auth.origin,'https://github.com');assert.equal(auth.pathname,'/login/oauth/authorize');assert.equal(auth.searchParams.get('code_challenge_method'),'S256');const callback='/oauth-callback?code=fictional-auth-code&state='+auth.searchParams.get('state');assert.equal((await f.route(callback,undefined,{id:'foreign'})).status,409);assert.equal((await f.route(callback)).status,303);assert.equal((await f.route(callback)).status,409);assert.equal(f.oauthCalls(),1);assert.equal((await(await f.route('')).json()).sharedApp.oauthReady,true);
 for(const id of [211,212,213]){const started=await(await f.route('/start-installation',{})).json(),state=new URL(started.installUrl).searchParams.get('state');const cb='/installation-callback?setup_action=install&installation_id='+id+'&state='+state;assert.equal((await f.route(cb)).status,303);assert.equal((await f.route(cb)).status,409);const st=await(await f.route('')).json();assert.equal(st.installationConfirmations.length,0);assert.equal(st.connections.length,id-210);if(id===212)assert.equal(st.connections.find(c=>c.account==='beta').repositories.length,1);if(id===213)assert.equal(st.connections.find(c=>c.account==='gamma').repositories.length,2);assert.ok(!JSON.stringify(st).includes('fictional-app-secret')&&!JSON.stringify(st).includes('ghu_fixture'))}
 assert.equal(f.oauthCalls(),1);assert.equal((await f.route('/add-account',{account:'delta',type:'Organization'})).status,409);const encrypted=f.db.sqlite.prepare('SELECT cipher FROM workbench_github_shared_app').get().cipher;assert.ok(!encrypted.includes('fictional-app-secret')&&!encrypted.includes('ghu_fixture')&&!encrypted.includes('ghr_fixture'));
 }finally{f.db.close()}});
 test('OAuth association rejects user mismatch or unassociated exact installation; no silent foreign bind',async()=>{const f=fixture({shared:true,oauth:true});try{f.allowBeta();const b=await(await f.route('/begin-guided',{shared:true})).json();await f.route('/manifest-callback?code=alpha&state='+new URL(b.action).searchParams.get('state'));const p=await(await f.route('')).json(),a=await(await f.route('/confirm-app',{id:p.registrations[0].id})).json();await f.route('/oauth-callback?code=fictional-auth-code&state='+new URL(a.authorizationUrl).searchParams.get('state'));const v=await(await f.route('/start-installation',{})).json(),cb='/installation-callback?setup_action=install&installation_id=212&state='+new URL(v.installUrl).searchParams.get('state');f.oauthMembership([211]);assert.equal((await f.route(cb)).status,409);assert.equal((await(await f.route('')).json()).connections.length,0);f.oauthMembership([211,212]);f.oauthUser(999);assert.equal((await f.route(cb)).status,409);assert.equal((await(await f.route('')).json()).connections.length,0);f.oauthUser(111);assert.equal((await f.route(cb)).status,303);assert.equal((await(await f.route('')).json()).connections.length,1);f.advance(28800000);const next=await(await f.route('/start-installation',{})).json();assert.ok(next.installUrl);assert.equal(f.oauthCalls(),2);assert.equal((await(await f.route('')).json()).sharedApp.oauthReady,true)}finally{f.db.close()}});

test('expired initial authorization cannot exchange or bind; failed OAuth response stores no token and replay is blocked',async()=>{const f=fixture({shared:true,oauth:true});try{const b=await(await f.route('/begin-guided',{shared:true})).json();await f.route('/manifest-callback?code=alpha&state='+new URL(b.action).searchParams.get('state'));const p=await(await f.route('')).json(),a=await(await f.route('/confirm-app',{id:p.registrations[0].id})).json();const cb='/oauth-callback?code=fictional-auth-code&state='+new URL(a.authorizationUrl).searchParams.get('state');f.advance(600001);assert.equal((await f.route(cb)).status,409);assert.equal(f.oauthCalls(),0);const next=await(await f.route('/start-authorization',{})).json(),bad='/oauth-callback?code=bad-code&state='+new URL(next.authorizationUrl).searchParams.get('state');assert.equal((await f.route(bad)).headers.get('location'),'/github-connection.html?setup=authorization');assert.equal((await f.route(bad)).status,409);assert.equal((await(await f.route('')).json()).sharedApp.oauthReady,false)}finally{f.db.close()}});
