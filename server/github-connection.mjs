// Separate protected connection store; never part of workspace/report/export JSON.
import {APIError} from '../core/state.mjs';
import {accountName,providerId,randomState,sha256,b64url,unb64,repositoryTarget,createAppProvider,githubPermissions} from '../core/github-app-auth.mjs';
import {createGitHubCoordinationReader} from '../core/coordinated-delivery.mjs';
const enc=new TextEncoder(),dec=new TextDecoder(),stmt=(db,sql,...a)=>db.prepare(sql).bind(...a);
const fail=(m,s=400,d={})=>{throw new APIError(m,s,d)};
const json=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'}});
const redirect=location=>new Response(null,{status:303,headers:{Location:location,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});
const exact=(v,ks)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>ks.includes(k));
export const githubConnectionPath=p=>p==='/api/github-connection'||p.startsWith('/api/github-connection/');
const statusText=e=>e?.details?.reason==='github_access'||e?.status===409||e?.status===403?'Access Missing':e?.details?.reason==='github_authentication'?'Expiring':'Setup Needed';
const schemaCache=new WeakMap();
async function schema(db){if(!schemaCache.has(db)){const p=(async()=>{await stmt(db,"CREATE TABLE IF NOT EXISTS workbench_github_connections(owner_login TEXT PRIMARY KEY,version INTEGER NOT NULL,account_type TEXT NOT NULL,installation_id INTEGER NOT NULL,selection TEXT NOT NULL,cipher TEXT NOT NULL,status TEXT NOT NULL,verified_at TEXT NOT NULL) STRICT").run();await stmt(db,"CREATE TABLE IF NOT EXISTS workbench_github_connection_flows(state_hash TEXT PRIMARY KEY,human_id TEXT NOT NULL,owner_login TEXT NOT NULL,account_type TEXT NOT NULL,prior_version INTEGER NOT NULL,phase TEXT NOT NULL,expires_at INTEGER NOT NULL,cipher TEXT) STRICT").run()})();schemaCache.set(db,p);p.catch(()=>schemaCache.delete(db));}await schemaCache.get(db)}
async function key(env){const raw=env?.WORKBENCH_GITHUB_CONNECTION_KEY;if(!raw)return null;try{const b=unb64(raw);if(b.length!==32||b64url(b)!==raw)throw Error();return await crypto.subtle.importKey('raw',b,'AES-GCM',false,['encrypt','decrypt'])}catch{return null}}
async function seal(k,label,obj){if(!k)fail('Protected GitHub connection storage is unavailable',503);const iv=crypto.getRandomValues(new Uint8Array(12)),raw=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(label)},k,enc.encode(JSON.stringify(obj)));return b64url(iv)+'.'+b64url(new Uint8Array(raw))}
async function open(k,label,value){if(!k)fail('Protected GitHub connection storage is unavailable; configured verification cannot fall back',503);try{const parts=value.split('.');if(parts.length!==2)throw Error();return JSON.parse(dec.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:unb64(parts[0]),additionalData:enc.encode(label)},k,unb64(parts[1]))))}catch{fail('Protected GitHub connection could not be verified; configured verification cannot fall back',503)}}
const label=(owner,version)=>'workbench-github-connection-v1:'+owner+':'+version;
const flowLabel=hash=>'workbench-github-flow-v1:'+hash;
const tokenCache=new WeakMap();
function cache(db){if(!tokenCache.has(db))tokenCache.set(db,new Map());return tokenCache.get(db)}
const row=(db,owner)=>stmt(db,'SELECT * FROM workbench_github_connections WHERE owner_login=?',owner).first();
const flow=(db,hash)=>stmt(db,'SELECT * FROM workbench_github_connection_flows WHERE state_hash=?',hash).first();
const originFor=(env,u)=>{const s=env?.WORKBENCH_GITHUB_CONNECTION_ORIGIN;if(!s)return null;let x;try{x=new URL(s)}catch{return null}return x.origin===s&&x.origin===u.origin&&!x.username&&!x.password&&(x.protocol==='https:'||x.protocol==='http:'&&['localhost','127.0.0.1'].includes(x.hostname))?x.origin:null};
async function setStatus(db,r,status,now){await stmt(db,'UPDATE workbench_github_connections SET status=?,verified_at=? WHERE owner_login=? AND version=?',status,new Date(now).toISOString(),r.owner_login,r.version).run()}
const summary=r=>({account:r.owner_login,type:r.account_type,access:r.selection==='all'?'All Repositories':'Selected Repositories',status:r.status,version:r.version});
export function createConfiguredCoordinationReader({db,env={},fetcher=globalThis.fetch,clock=()=>Date.now(),provider=createAppProvider({fetcher,clock})}={}){
 return async(project,options)=>{
  const target=repositoryTarget(project);await schema(db);
  const current=await row(db,target.owner);
  if(!current||current.status==='Disconnected'){
   // Existing explicit operator token and public anonymous behavior stay exact.
   return createGitHubCoordinationReader({fetcher,token:env.WORKBENCH_COORDINATION_READ_TOKEN??null,clock:()=>new Date(clock()).toISOString()})(project,options);
  }
  const k=await key(env),app=await open(k,label(target.owner,current.version),current.cipher);
  if(app.owner!==target.owner||app.installationId!==current.installation_id||app.type!==current.account_type)fail('Protected GitHub connection identity changed',503);
  const ck=target.owner+':'+current.version+':'+target.id,keys=cache(db);
  let item=keys.get(ck),token;
  try{
   if(!item||item.expires<=clock()+60000){
    for(const [id,v] of keys)if(v.expires<=clock()+60000)keys.delete(id);if(keys.size>=128)keys.delete(keys.keys().next().value);
    const p=provider.token(app,target);item={promise:p,expires:Infinity};keys.set(ck,item);
    try{const result=await p;item={...result,promise:Promise.resolve(result)};keys.set(ck,item)}catch(e){if(keys.get(ck)?.promise===p)keys.delete(ck);throw e}
   }
   token=(await item.promise).token;
   // A disconnected/replaced credential must not silently authorize a new read.
   const live=await row(db,target.owner);if(!live||live.version!==current.version||live.cipher!==current.cipher)fail('GitHub connection changed; reconcile verification',409);
   const refreshToken=async()=>{
    const active=await row(db,target.owner);if(!active||active.version!==current.version||active.cipher!==current.cipher)fail('GitHub connection changed; reconcile verification',409);
    const result=await provider.token(app,target);keys.set(ck,{...result,promise:Promise.resolve(result)});return result.token;
   };
   const result=await createGitHubCoordinationReader({fetcher,token,refreshToken,clock:()=>new Date(clock()).toISOString()})(project,options);
   const after=await row(db,target.owner);if(!after||after.version!==current.version||after.cipher!==current.cipher)fail('GitHub connection changed during verification',409);
   if(current.status!=='Connected')await setStatus(db,current,'Connected',clock());return result;
  }catch(e){
   if(e?.details?.reason==='github_authentication')keys.delete(ck);
   if(['github_access','github_authentication'].includes(e?.details?.reason)||e?.status===403||e?.status===409)await setStatus(db,current,statusText(e),clock());
   // No replay of completed verification steps and no fallback to anonymous.
   throw e;
  }
 };
}
async function readBody(request,max=4096){
 if(!request.headers.get('content-type')?.startsWith('application/json'))fail('Expected JSON',415);
 const r=request.body?.getReader();if(!r)fail('Missing JSON');let n=0,parts=[];
 for(;;){const {done,value}=await r.read();if(done)break;n+=value.length;if(n>max){await r.cancel();fail('Request too large',413)}parts.push(value)}
 const bytes=new Uint8Array(n);let at=0;for(const part of parts){bytes.set(part,at);at+=part.length}try{return JSON.parse(dec.decode(bytes))}catch{fail('Invalid JSON')}
}
function requireOwner(request,human,{callback=false}={}){
 const u=new URL(request.url),origin=request.headers.get('origin');
 if(!human||typeof human.id!=='string'||!human.id||human.id.length>160||/^Bearer\s/i.test(request.headers.get('authorization')||'')||origin&&origin!==u.origin||!callback&&(request.headers.get('sec-fetch-site')==='cross-site'||request.method!=='GET'&&origin!==u.origin))fail('Human owner authentication required',403);
}
function validHashState(s){return typeof s==='string'&&/^[A-Za-z0-9_-]{43}$/.test(s)}
async function getFlow(db,human,state,phase,clock){if(!validHashState(state))fail('Invalid GitHub authorization state',403);const hash=await sha256(state),r=await flow(db,hash);if(!r||r.human_id!==human.id||r.phase!==phase||r.expires_at<=clock())fail('GitHub authorization expired, already used, or outside this owner',409);return {hash,r}}
async function claimFlow(db,hash,phase,next){const a=await stmt(db,'UPDATE workbench_github_connection_flows SET phase=? WHERE state_hash=? AND phase=?',next,hash,phase).run();if(a.meta.changes!==1)fail('GitHub authorization already used',409)}
function appManage(app){return 'https://github.com/apps/'+app.slug+'/installations/new'}
async function activate(db,k,hash,r,app,inst,clock){
 const {setupState,...credential}=app;
 await claimFlow(db,hash,'install','activating');
 const version=r.prior_version+1,cipher=await seal(k,label(r.owner_login,version),{...credential,installationId:inst.id}),at=new Date(clock()).toISOString();
 const q=r.prior_version===0?await stmt(db,"INSERT OR IGNORE INTO workbench_github_connections VALUES(?,?,?,?,?,?,?,?)",r.owner_login,version,r.account_type,inst.id,inst.selection,cipher,'Connected',at).run():await stmt(db,"UPDATE workbench_github_connections SET version=?,account_type=?,installation_id=?,selection=?,cipher=?,status='Connected',verified_at=? WHERE owner_login=? AND version=?",version,r.account_type,inst.id,inst.selection,cipher,at,r.owner_login,r.prior_version).run();
 if(q.meta.changes!==1)fail('Connection changed during setup; current connection retained',409);
 await stmt(db,"UPDATE workbench_github_connection_flows SET phase='complete',cipher=NULL WHERE state_hash=? AND phase='activating'",hash).run();cache(db).clear();
 // Supersede only unsuccessful empty flows for this same authenticated owner
 // and account. Keep history; never erase a protected pending/active App.
 await stmt(db,"UPDATE workbench_github_connection_flows SET phase='recovered' WHERE human_id=? AND owner_login=? AND account_type=? AND phase IN ('converting','recovery') AND cipher IS NULL",r.human_id,r.owner_login,r.account_type).run();
}
async function verifyPendingApp(db,k,hash,r,provider){
 const app=await open(k,flowLabel(hash),r.cipher);
 if(r.phase==='verify_app'){await provider.verifyApp(app);await claimFlow(db,hash,'verify_app','install')}
 return app;
}
export async function githubConnectionRoute(request,db,{env={},human,preview=false,clock=()=>Date.now(),provider=createAppProvider({clock})}={}){
 try{
  const u=new URL(request.url),path=u.pathname.slice('/api/github-connection'.length),callback=['/manifest-callback','/installation-callback'].includes(path);
  requireOwner(request,human,{callback});if(preview){if(path===''&&request.method==='GET')return json({available:false,preview:true,connections:[]});fail('Synthetic Staging cannot authorize GitHub connections',403)}
  await schema(db);const k=await key(env),origin=originFor(env,u);
  if(path===''&&request.method==='GET'){
   const rs=(await stmt(db,"SELECT owner_login,version,account_type,selection,status,verified_at FROM workbench_github_connections WHERE status!='Disconnected' ORDER BY owner_login").all()).results||[];
   const pending=(await stmt(db,"SELECT state_hash,owner_login,account_type,phase,cipher FROM workbench_github_connection_flows WHERE human_id=? AND phase IN ('install','verify_app') AND expires_at>?",human.id,clock()).all()).results||[];
   const recovery=(await stmt(db,"SELECT DISTINCT owner_login,account_type FROM workbench_github_connection_flows WHERE human_id=? AND phase IN ('converting','recovery') AND cipher IS NULL ORDER BY owner_login,account_type LIMIT 8",human.id).all()).results||[];
   const waiting=[];for(const r of pending){const summary={id:r.state_hash,account:r.owner_login,type:r.account_type,status:r.phase==='verify_app'?'Verify App':'Setup Needed'};
    if(k&&r.phase==='install')try{const app=await open(k,flowLabel(r.state_hash),r.cipher);summary.installUrl=appManage(app)+(validHashState(app.setupState)?'?state='+app.setupState:'')}catch{}
    waiting.push(summary);
   }
   return json({available:!!k&&!!origin,connections:rs.map(r=>({...summary(r),...!k?{status:'Setup Needed'}:{}})),pending:waiting,recovery:recovery.map(r=>({account:r.owner_login,type:r.account_type})),legacyConfigured:!!env.WORKBENCH_COORDINATION_READ_TOKEN});
  }
  if(!k||!origin)fail('GitHub Connection setup is unavailable on this installation',503);
  if(path==='/begin'&&request.method==='POST'){
   const b=await readBody(request);if(!exact(b,['account','type'])||!accountName(b.account)||!['Organization','User'].includes(b.type))fail('Choose a GitHub organization or personal account');
   const account=b.account.toLowerCase(),prior=await row(db,account),state=randomState(),hash=await sha256(state);
   // Bounded pending state. Expired flow secret ciphertext is removed only from the transient setup table.
   await stmt(db,'DELETE FROM workbench_github_connection_flows WHERE expires_at<=?',clock()).run();
   const pending=await stmt(db,"SELECT count(*) AS count FROM workbench_github_connection_flows WHERE human_id=? AND phase IN ('manifest','converting','verify_app','install','activating')",human.id).first();
   if(pending.count>=8)fail('Finish or wait for an existing GitHub setup before starting another',429);
   await stmt(db,'INSERT INTO workbench_github_connection_flows VALUES(?,?,?,?,?,?,?,NULL)',hash,human.id,account,b.type,prior?.version??0,'manifest',clock()+3600000).run();
   const manifest={url:origin,description:'Read-only independent Workbench repository verification',public:false,hook_attributes:{url:origin+'/api/github-connection/unused-hook',active:false},redirect_url:origin+'/api/github-connection/manifest-callback',setup_url:origin+'/api/github-connection/installation-callback',setup_on_update:false,request_oauth_on_install:false,default_events:[],default_permissions:githubPermissions};
   return json({action:'https://github.com'+(b.type==='Organization'?'/organizations/'+account:'')+'/settings/apps/new?state='+state,manifest});
  }
  if(path==='/manifest-callback'&&request.method==='GET'){
   const {hash,r}=await getFlow(db,human,u.searchParams.get('state'),'manifest',clock);await claimFlow(db,hash,'manifest','converting');
   let app;
   try{
    app=await provider.conversion(u.searchParams.get('code'),r.owner_login,r.account_type);
    // The manifest exchange is a one-use POST. Persist only protected exact
    // response material before the additional signed verification can fail.
    const cipher=await seal(k,flowLabel(hash),{...app,setupState:u.searchParams.get('state')});
    const a=await stmt(db,"UPDATE workbench_github_connection_flows SET phase='verify_app',cipher=?,expires_at=? WHERE state_hash=? AND phase='converting'",cipher,clock()+7*86400000,hash).run();if(a.meta.changes!==1)fail('GitHub setup changed',409);
   }catch{
    await stmt(db,"UPDATE workbench_github_connection_flows SET phase='recovery' WHERE state_hash=? AND phase='converting' AND cipher IS NULL",hash).run();
    return redirect('/github-connection.html?setup=recovery');
   }
   try{await provider.verifyApp(app);await claimFlow(db,hash,'verify_app','install')}
   catch{return redirect('/github-connection.html?setup=verify')}
   return redirect(appManage(app)+'?state='+u.searchParams.get('state'));
  }
  if(path==='/recover'&&request.method==='POST'){
   // Exceptional existing-App recovery: owner uploads a bounded official PEM
   // file; only the exact signed App/owner/permissions is accepted. This
   // path never creates Apps or installations, and never writes provider data.
   const b=await readBody(request,24000);if(!exact(b,['account','type','appId','pem'])||!accountName(b.account)||!['Organization','User'].includes(b.type)||!providerId(b.appId)||typeof b.pem!=='string'||b.pem.length>16000)fail('Choose the existing GitHub App and its private key file');
   const account=b.account.toLowerCase(),app=await provider.recover(b.appId,account,b.type,b.pem),prior=await row(db,account),state=randomState(),hash=await sha256(state);
   const pending=(await stmt(db,"SELECT count(*) AS count FROM workbench_github_connection_flows WHERE human_id=? AND phase IN ('verify_app','install','activating') AND expires_at>?",human.id,clock()).first()).count;
   if(pending>=8)fail('Finish or wait for an existing GitHub setup before starting another',429);
   const cipher=await seal(k,flowLabel(hash),{...app,setupState:state}),r={human_id:human.id,owner_login:account,account_type:b.type,prior_version:prior?.version??0};
   await stmt(db,"INSERT INTO workbench_github_connection_flows VALUES(?,?,?,?,?,'install',?,?)",hash,r.human_id,account,b.type,r.prior_version,clock()+7*86400000,cipher).run();
   let inst;try{inst=await provider.verifyAccountInstall(app)}catch{return json({status:'Setup Needed',id:hash,installUrl:appManage(app)+'?state='+state})}
   await activate(db,k,hash,r,app,inst,clock);return json({status:'Connected'});
  }
  if(path==='/installation-callback'&&request.method==='GET'||path==='/finish'&&request.method==='POST'){
   let hash,r,id,app,inst;const fromCallback=path==='/installation-callback';
   if(fromCallback){
    const state=u.searchParams.get('state');({hash,r}=await getFlow(db,human,state,'install',clock));id=Number(u.searchParams.get('installation_id'));
    // A request/pending approval is not an installation receipt. Retain the
    // pending App, never replace an existing valid connection on this result.
    if(u.searchParams.get('setup_action')==='request')return redirect('/github-connection.html');
    if(!providerId(id)||String(id)!==u.searchParams.get('installation_id')||u.searchParams.get('setup_action')!=='install')fail('Exact GitHub installation confirmation required',409);
   }else{
    const b=await readBody(request);if(!exact(b,['id'])||typeof b.id!=='string'||! /^[a-f0-9]{64}$/.test(b.id))fail('Exact pending connection required');
    hash=b.id;r=await flow(db,hash);if(!r||r.human_id!==human.id||!['install','verify_app'].includes(r.phase)||r.expires_at<=clock())fail('Pending connection unavailable',409);
   }
   app=await verifyPendingApp(db,k,hash,r,provider);
   inst=fromCallback?await provider.verifyInstall(app,id):await provider.verifyAccountInstall(app);if(fromCallback&&inst.id!==id)fail('GitHub installation identity changed',409);id=inst.id;
   // Claim only after actual provider proof, so a pending organization approval
   // can be completed later without consuming or replacing a live credential.
   await activate(db,k,hash,r,app,inst,clock);
   return fromCallback?redirect('/github-connection.html'):json({status:'Connected'});
  }
  if(['/renew','/disconnect'].includes(path)&&request.method==='POST'){
   const b=await readBody(request);if(!exact(b,['account','version'])||!accountName(b.account)||!providerId(b.version))fail('Exact connection required');
   const account=b.account.toLowerCase(),r=await row(db,account);if(!r||r.status==='Disconnected'||r.version!==b.version)fail('Connection changed; refresh settings',409);
   if(path==='/disconnect'){
    const a=await stmt(db,"UPDATE workbench_github_connections SET status='Disconnected',version=version+1,cipher='',installation_id=0,selection='' WHERE owner_login=? AND version=?",account,b.version).run();if(a.meta.changes!==1)fail('Connection changed; refresh settings',409);cache(db).clear();return json({disconnected:true});
   }
   const app=await open(k,label(account,r.version),r.cipher);
   try{const i=await provider.verifyInstall(app,r.installation_id);if(i.id!==r.installation_id)fail('GitHub installation identity changed',409);const a=await stmt(db,"UPDATE workbench_github_connections SET selection=?,status='Connected',verified_at=? WHERE owner_login=? AND version=?",i.selection,new Date(clock()).toISOString(),account,r.version).run();if(a.meta.changes!==1)fail('Connection changed; refresh settings',409);cache(db).clear();return json({status:'Connected'})}catch(e){await setStatus(db,r,statusText(e),clock());throw e}
  }
  fail('Unknown GitHub connection operation',404);
 }catch(e){return json({error:e instanceof APIError?e.message:'GitHub connection operation failed',...(e instanceof APIError?e.details:{})},e instanceof APIError?e.status:500)}
}
