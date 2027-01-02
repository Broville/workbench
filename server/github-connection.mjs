// Separate protected connection store; never part of workspace/report/export JSON.
import {APIError} from '../core/state.mjs';
import {accountName,providerId,randomState,sha256,b64url,unb64,repositoryTarget,createAppProvider,githubPermissions} from '../core/github-app-auth.mjs';
import {oauthAuthorize} from '../core/github-app-oauth.mjs';
import {createGitHubCoordinationReader} from '../core/coordinated-delivery.mjs';
const enc=new TextEncoder(),dec=new TextDecoder(),stmt=(db,sql,...a)=>db.prepare(sql).bind(...a);
const fail=(m,s=400,d={})=>{throw new APIError(m,s,d)};
const json=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'}});
const redirect=location=>new Response(null,{status:303,headers:{Location:location,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});
const exact=(v,ks)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>ks.includes(k));
export const githubConnectionPath=p=>p==='/api/github-connection'||p.startsWith('/api/github-connection/');
const statusText=e=>e?.details?.reason==='github_access'||e?.status===409||e?.status===403?'Access Missing':e?.details?.reason==='github_authentication'?'Expiring':'Setup Needed';
const schemaCache=new WeakMap();
async function schema(db){if(!schemaCache.has(db)){const p=(async()=>{await stmt(db,"CREATE TABLE IF NOT EXISTS workbench_github_connections(owner_login TEXT PRIMARY KEY,version INTEGER NOT NULL,account_type TEXT NOT NULL,installation_id INTEGER NOT NULL,selection TEXT NOT NULL,cipher TEXT NOT NULL,status TEXT NOT NULL,verified_at TEXT NOT NULL) STRICT").run();await stmt(db,"CREATE TABLE IF NOT EXISTS workbench_github_connection_flows(state_hash TEXT PRIMARY KEY,human_id TEXT NOT NULL,owner_login TEXT NOT NULL,account_type TEXT NOT NULL,prior_version INTEGER NOT NULL,phase TEXT NOT NULL,expires_at INTEGER NOT NULL,cipher TEXT) STRICT").run();await stmt(db,"CREATE TABLE IF NOT EXISTS workbench_github_shared_app(singleton INTEGER PRIMARY KEY CHECK(singleton=1),source_login TEXT NOT NULL,source_version INTEGER NOT NULL,app_id INTEGER NOT NULL,cipher TEXT NOT NULL) STRICT").run()})();schemaCache.set(db,p);p.catch(()=>schemaCache.delete(db));}await schemaCache.get(db)}
async function key(env){const raw=env?.WORKBENCH_GITHUB_CONNECTION_KEY;if(!raw)return null;try{const b=unb64(raw);if(b.length!==32||b64url(b)!==raw)throw Error();return await crypto.subtle.importKey('raw',b,'AES-GCM',false,['encrypt','decrypt'])}catch{return null}}
async function seal(k,label,obj){if(!k)fail('Protected GitHub connection storage is unavailable',503);const iv=crypto.getRandomValues(new Uint8Array(12)),raw=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(label)},k,enc.encode(JSON.stringify(obj)));return b64url(iv)+'.'+b64url(new Uint8Array(raw))}
async function open(k,label,value){if(!k)fail('Protected GitHub connection storage is unavailable; configured verification cannot fall back',503);try{const parts=value.split('.');if(parts.length!==2)throw Error();return JSON.parse(dec.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:unb64(parts[0]),additionalData:enc.encode(label)},k,unb64(parts[1]))))}catch{fail('Protected GitHub connection could not be verified; configured verification cannot fall back',503)}}
const label=(owner,version)=>'workbench-github-connection-v1:'+owner+':'+version;
const flowLabel=hash=>'workbench-github-flow-v1:'+hash;
const tokenCache=new WeakMap();
function cache(db){if(!tokenCache.has(db))tokenCache.set(db,new Map());return tokenCache.get(db)}
// Bounded owner Settings metadata cache. Never stores/returns a token or PEM.
const settingsMetadata=new WeakMap(),uninstalling=new WeakMap();
function metadata(db){if(!settingsMetadata.has(db))settingsMetadata.set(db,new Map());return settingsMetadata.get(db)}
async function cachedSetting(db,id,clock,reader){const m=metadata(db),old=m.get(id);if(old&&old.until>clock())return old.value;const value=await reader();if(m.size>=64)m.delete(m.keys().next().value);m.set(id,{value,until:clock()+120000});return value}
function activeUninstalls(db){if(!uninstalling.has(db))uninstalling.set(db,new Set());return uninstalling.get(db)}
const row=(db,owner)=>stmt(db,'SELECT * FROM workbench_github_connections WHERE owner_login=?',owner).first();
const flow=(db,hash)=>stmt(db,'SELECT * FROM workbench_github_connection_flows WHERE state_hash=?',hash).first();
const sharedRoot=db=>stmt(db,'SELECT * FROM workbench_github_shared_app WHERE singleton=1').first();
// The owner explicitly opts in an exact already-connected registration. Its
// existing encrypted blob is copied byte-exact, retaining legacy personal
// connection compatibility; all additional installs store only encrypted
// references to this independently retained registration, never another PEM.
async function sharedRegistration(db,k,ref){const anchor=await sharedRoot(db);if(!anchor||ref&&(anchor.source_login!==ref.account||anchor.source_version!==ref.version||anchor.app_id!==ref.appId))fail('Shared GitHub App changed; reconnect the account',409);const app=await open(k,label(anchor.source_login,anchor.source_version),anchor.cipher);if(app.id!==anchor.app_id||app.owner!==anchor.source_login)fail('Shared GitHub App identity changed',409);return {anchor,app:{...app,shared:true}}}
const sharedRef=a=>({account:a.source_login,version:a.source_version,appId:a.app_id});
async function openConnection(db,k,r){
 const saved=await open(k,label(r.owner_login,r.version),r.cipher);
 if(saved.sharedRef){const {app}=await sharedRegistration(db,k,saved.sharedRef);if(saved.installationAccount?.login!==r.owner_login||saved.installationAccount?.type!==r.account_type||!providerId(saved.installationAccount?.id)||saved.installationId!==r.installation_id)fail('Protected shared installation identity changed',503);return {...app,sharedRef:saved.sharedRef,installationAccount:saved.installationAccount,installationId:saved.installationId}}
 const anchor=await sharedRoot(db);return anchor&&anchor.source_login===r.owner_login&&anchor.source_version===r.version&&anchor.cipher===r.cipher?{...saved,shared:true}:saved;
}
async function openPending(db,k,hash,r){const saved=await open(k,flowLabel(hash),r.cipher);if(!saved.sharedRef){if(await sharedRoot(db))fail('Use Add Account with your existing shared App',409);return saved}const {app}=await sharedRegistration(db,k,saved.sharedRef);if(saved.installationAccount?.login!==r.owner_login||saved.installationAccount?.type!==r.account_type)fail('Protected shared setup identity changed',503);return {...app,...saved,shared:true}}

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
  const k=await key(env),app=await openConnection(db,k,current);
  if((app.installationAccount?.login??app.owner)!==target.owner||app.installationId!==current.installation_id||(app.installationAccount?.type??app.type)!==current.account_type)fail('Protected GitHub connection identity changed',503);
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
async function activate(db,k,hash,r,app,inst,clock,expectedPhase='install'){
 const {setupState,...ordinaryCredential}=app;
 const credential=app.sharedRef?{sharedRef:app.sharedRef,installationAccount:{...app.installationAccount,id:inst.accountId}}:ordinaryCredential;
 if(app.sharedRef&&!providerId(inst.accountId))fail('Exact installation account identity required',409);
 await claimFlow(db,hash,expectedPhase,'activating');
 const version=r.prior_version+1,cipher=await seal(k,label(r.owner_login,version),{...credential,installationId:inst.id}),at=new Date(clock()).toISOString();
 const q=r.prior_version===0?await stmt(db,"INSERT OR IGNORE INTO workbench_github_connections VALUES(?,?,?,?,?,?,?,?)",r.owner_login,version,r.account_type,inst.id,inst.selection,cipher,'Connected',at).run():await stmt(db,"UPDATE workbench_github_connections SET version=?,account_type=?,installation_id=?,selection=?,cipher=?,status='Connected',verified_at=? WHERE owner_login=? AND version=?",version,r.account_type,inst.id,inst.selection,cipher,at,r.owner_login,r.prior_version).run();
 if(q.meta.changes!==1){if(expectedPhase==='guided_install_confirm')await stmt(db,"UPDATE workbench_github_connection_flows SET phase='superseded',cipher=NULL WHERE state_hash=? AND phase='activating'",hash).run();fail('Connection changed during setup; current connection retained',409)}
 await stmt(db,"UPDATE workbench_github_connection_flows SET phase='complete',cipher=NULL WHERE state_hash=? AND phase='activating'",hash).run();cache(db).clear();
 // Supersede only unsuccessful empty flows for this same authenticated owner
 // and account. Keep history; never erase a protected pending/active App.
 await stmt(db,"UPDATE workbench_github_connection_flows SET phase='recovered' WHERE human_id=? AND owner_login=? AND account_type=? AND phase IN ('converting','recovery') AND cipher IS NULL",r.human_id,r.owner_login,r.account_type).run();
}
const dismissibleSetupPhases=['oauth_pending','oauth_failed','manifest','converting','recovery','verify_app','install','guided_manifest','guided_converting','guided_recovery','guided_verify','guided_confirm','guided_setup','guided_install_confirm'];
const registrationSummary=(id,app,phase)=>({id,appId:app.id,owner:app.owner,type:app.type,slug:app.slug,name:app.name||app.slug,phase});
async function knownInstallationAccounts(db,app){
 const names=new Set([app.owner]);const rs=(await stmt(db,"SELECT json_extract(record,'$.sourceUrl') sourceUrl,json_extract(record,'$.identity.provider') provider,json_extract(record,'$.identity.externalId') externalId FROM workbench_records WHERE kind='projects' ORDER BY ordinal LIMIT 500").all()).results||[];
 for(const p of rs)try{const t=repositoryTarget({sourceUrl:p.sourceUrl,identity:{provider:p.provider,externalId:p.externalId}});names.add(t.owner)}catch{}
 return [...names].sort();
}
async function ownGuided(db,human,id,phases,clock){
 if(typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id))fail('Exact setup confirmation required',400);const r=await flow(db,id);if(!r||r.human_id!==human.id||!phases.includes(r.phase)||r.expires_at<=clock())fail('Setup expired, already used, or outside this owner',409);return r;
}
async function guidedInstallationPreview(db,k,hash,r,saved,inst,clock){
 if(!providerId(inst.id)||!providerId(inst.account?.id)||!accountName(inst.account?.login)||!['User','Organization'].includes(inst.account.type))fail('Exact installation identity required',409);
 const account=inst.account.login.toLowerCase(),prior=await row(db,account);if(prior&&prior.status!=='Disconnected')fail('This account is already connected; use Verify Connection',409);
 const protectedPreview={...saved,installationAccount:{login:account,type:inst.account.type,id:inst.account.id},installationId:inst.id,selection:inst.selection},cipher=await seal(k,flowLabel(hash),protectedPreview);
 const a=await stmt(db,"UPDATE workbench_github_connection_flows SET owner_login=?,account_type=?,prior_version=?,phase='guided_install_confirm',cipher=? WHERE state_hash=? AND human_id=? AND phase='guided_setup' AND expires_at>?",account,inst.account.type,prior?.version??0,cipher,hash,r.human_id,clock()).run();if(a.meta.changes!==1)fail('Setup changed; refresh Workbench',409);
 return {id:hash,account,type:inst.account.type,access:inst.selection==='all'?'All Repositories':'Selected Repositories'};
}
// A separate owner-bound flow protects the one-time authorization code and PKCE.
const oauthCallbackPath='/api/github-connection/oauth-callback';
async function beginOAuth(db,k,human,anchor,app,origin,clock){
 if(!app.oauth)fail('GitHub user authorization is not configured',409);
 const state=randomState(),hash=await sha256(state),verifier=randomState(),challenge=b64url(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(verifier)))),saved={sharedRef:sharedRef(anchor),verifier},cipher=await seal(k,flowLabel(hash),saved);
 await stmt(db,"UPDATE workbench_github_connection_flows SET phase='cancelled',cipher=NULL WHERE human_id=? AND phase='oauth_pending'",human.id).run();
 const a=await stmt(db,"INSERT INTO workbench_github_connection_flows SELECT ?,?,?,'Pending',0,'oauth_pending',?,? FROM workbench_github_shared_app WHERE singleton=1 AND source_login=? AND source_version=? AND app_id=? AND cipher=?",hash,human.id,'',clock()+600000,cipher,anchor.source_login,anchor.source_version,anchor.app_id,anchor.cipher).run();if(a.meta.changes!==1)fail('GitHub App changed during authorization',409);
 return oauthAuthorize(app.oauth.clientId,origin+oauthCallbackPath,state,challenge);
}
async function storeOAuth(db,k,anchor,app){const cipher=await seal(k,label(anchor.source_login,anchor.source_version),app);const r=await stmt(db,'UPDATE workbench_github_shared_app SET cipher=? WHERE singleton=1 AND source_login=? AND source_version=? AND app_id=? AND cipher=?',cipher,anchor.source_login,anchor.source_version,anchor.app_id,anchor.cipher).run();if(r.meta.changes!==1)fail('GitHub App authorization changed; retry safely',409);return {...anchor,cipher}}
async function ownerOAuthGrant(db,k,anchor,app,human,provider,clock){
 let grant=app.oauthGrant;if(!grant||grant.human!==human.id||grant.appId!==app.id||!providerId(grant.user?.id)||grant.refreshing)fail('Authorize GitHub again to verify this account',409);
 if(grant.accessExpires>clock()+60000)return grant;
 if(grant.refreshExpires<=clock()+60000)fail('Authorize GitHub again to verify this account',409);
 // Fence one rotating refresh before sending it; uncertain exchange is not replayed.
 const marker={...grant,refreshing:true},claimed=await storeOAuth(db,k,anchor,{...app,oauthGrant:marker});
 try{const next=await provider.oauth.refresh(app.oauth,grant.refreshToken),user=await provider.oauth.user(next.accessToken);if(user.id!==grant.user.id)fail('GitHub user identity changed',409);grant={...next,user,human:human.id,appId:app.id};await storeOAuth(db,k,claimed,{...app,oauthGrant:grant});return grant}catch{fail('Authorize GitHub again to verify this account',409)}
}
async function verifyPendingApp(db,k,hash,r,provider){
 const app=await openPending(db,k,hash,r);
 if(r.phase==='verify_app'){await provider.verifyApp(app);await claimFlow(db,hash,'verify_app','install')}
 return app;
}
export async function githubConnectionRoute(request,db,{env={},human,preview=false,clock=()=>Date.now(),provider=createAppProvider({clock})}={}){
 try{
  const u=new URL(request.url),path=u.pathname.slice('/api/github-connection'.length),callback=['/manifest-callback','/installation-callback','/oauth-callback'].includes(path);
  requireOwner(request,human,{callback});if(preview){if(path===''&&request.method==='GET')return json(u.searchParams.get('preview')==='guided'?{available:false,preview:true,connections:[],registrations:[{id:'a'.repeat(64),appId:12345,owner:'fixture-owner',type:'User',slug:'fixture-workbench',phase:'guided_confirm'}]}:u.searchParams.get('preview')==='shared'?{available:false,preview:true,connections:[{account:'fixture-owner',type:'User',access:'All Repositories',status:'Connected',version:1}],sharedApp:{account:'fixture-owner',type:'User',appId:12345,name:'Fixture Workbench',settingsUrl:'https://github.com/settings/apps/fixture-workbench'},guidedPending:[{id:'c'.repeat(64),installUrl:'https://github.com/apps/fixture-workbench/installations/new?state='+'s'.repeat(43),accounts:['fixture-org','fixture-owner']}],installationConfirmations:[{id:'b'.repeat(64),account:'fixture-org',type:'Organization',access:'Selected Repositories'}]}:{available:false,preview:true,connections:[]});fail('Synthetic Staging cannot authorize GitHub connections',403)}
  await schema(db);const k=await key(env),origin=originFor(env,u);
  if(path===''&&request.method==='GET'){
   const rs=(await stmt(db,"SELECT owner_login,version,account_type,selection,status,verified_at FROM workbench_github_connections WHERE status!='Disconnected' ORDER BY owner_login").all()).results||[];
   const pending=(await stmt(db,"SELECT state_hash,owner_login,account_type,phase,cipher FROM workbench_github_connection_flows WHERE human_id=? AND phase IN ('install','verify_app') AND expires_at>?",human.id,clock()).all()).results||[];
   const recovery=(await stmt(db,"SELECT DISTINCT owner_login,account_type FROM workbench_github_connection_flows WHERE human_id=? AND phase IN ('converting','recovery') AND cipher IS NULL ORDER BY owner_login,account_type LIMIT 8",human.id).all()).results||[];
   const waiting=[];for(const r of pending){const summary={id:r.state_hash,account:r.owner_login,type:r.account_type,status:r.phase==='verify_app'?'Verify App':'Setup Needed'};
    if(k&&r.phase==='install')try{const app=await openPending(db,k,r.state_hash,r);summary.installUrl=appManage(app)+(validHashState(app.setupState)?'?state='+app.setupState:'')}catch{}
    waiting.push(summary);
   }
   const anchor=await sharedRoot(db);let sharedApp=null;if(anchor&&k)try{const {app}=await sharedRegistration(db,k);sharedApp={account:app.owner,type:app.type,appId:app.id,oauthAvailable:!!app.oauth,oauthReady:!!app.oauthGrant&&!app.oauthGrant.refreshing&&app.oauthGrant.refreshExpires>clock()+60000&&app.oauthGrant.human===human.id,name:app.name||await cachedSetting(db,'app:'+anchor.app_id+':'+anchor.source_version,clock,()=>provider.appName(app)).catch(()=>app.slug),settingsUrl:'https://github.com'+(app.type==='Organization'?'/organizations/'+app.owner:'')+'/settings/apps/'+app.slug}}catch{}
   const registrations=[],guidedPending=[],installationConfirmations=[];const guidedRegistrationWaiting=((await stmt(db,"SELECT state_hash,phase FROM workbench_github_connection_flows WHERE human_id=? AND phase IN ('guided_manifest','guided_converting','guided_recovery') AND expires_at>? ORDER BY expires_at LIMIT 8",human.id,clock()).all()).results||[]).map(r=>({id:r.state_hash,phase:r.phase}));
   if(k){const active=(await stmt(db,"SELECT * FROM workbench_github_connection_flows WHERE human_id=? AND phase IN ('guided_verify','guided_confirm','guided_setup','guided_install_confirm') AND expires_at>? ORDER BY expires_at LIMIT 16",human.id,clock()).all()).results||[];
    for(const r of active)try{const saved=await open(k,flowLabel(r.state_hash),r.cipher);if(['guided_verify','guided_confirm'].includes(r.phase))registrations.push(registrationSummary(r.state_hash,saved,r.phase));else{const {app}=await sharedRegistration(db,k,saved.sharedRef);if(r.phase==='guided_setup')guidedPending.push({id:r.state_hash,installUrl:appManage(app)+'?state='+saved.setupState,accounts:await knownInstallationAccounts(db,app)});else installationConfirmations.push({id:r.state_hash,account:r.owner_login,type:r.account_type,access:saved.selection==='all'?'All Repositories':'Selected Repositories'})}}catch{}
   }
   const partialSetups=((await stmt(db,"SELECT state_hash,owner_login,phase,expires_at FROM workbench_github_connection_flows WHERE human_id=? AND phase IN ("+dismissibleSetupPhases.map(()=>"?").join(",")+") ORDER BY expires_at LIMIT 64",human.id,...dismissibleSetupPhases).all()).results||[]).map(r=>({id:r.state_hash,account:r.owner_login||null,phase:r.phase,expired:r.expires_at<=clock()}));
   const connections=await Promise.all(rs.map(async r=>{
    const base={...summary(r),...!k?{status:'Setup Needed'}:{}};if(!k||r.selection!=='selected'||r.status!=='Connected')return base;
    try{const exact=await row(db,r.owner_login);if(!exact||exact.version!==r.version||exact.status!=='Connected')return base;const app=await openConnection(db,k,exact);const list=await cachedSetting(db,'repos:'+r.owner_login+':'+r.version,clock,()=>provider.listRepositories(app,exact.installation_id));const current=await row(db,r.owner_login);if(!current||current.version!==r.version||current.cipher!==exact.cipher||current.status!=='Connected')return base;return {...base,access:list.selection==='all'?'All Repositories':'Selected Repositories',repositories:list.repositories};}catch{return base}
   }));
   return json({available:!!k&&!!origin,sharedApp,registrations,guidedRegistrationWaiting,guidedPending,installationConfirmations,partialSetups,connections,pending:waiting,recovery:recovery.map(r=>({account:r.owner_login,type:r.account_type})),legacyConfigured:!!env.WORKBENCH_COORDINATION_READ_TOKEN});
  }
  if(path==='/dismiss-setup'&&request.method==='POST'){
   const b=await readBody(request);if(!exact(b,['id'])||typeof b.id!=='string'||!/^[a-f0-9]{64}$/.test(b.id))fail('Exact setup required');
   const r=await flow(db,b.id);if(!r||r.human_id!==human.id||!dismissibleSetupPhases.includes(r.phase))fail('Setup changed or unavailable',409);
   // Keep the historical setup row, destroy only the selected unfinished
   // flow's transient secret. A callback that won the CAS is not eligible.
   const q=await stmt(db,"UPDATE workbench_github_connection_flows SET phase='cancelled',cipher=NULL WHERE state_hash=? AND human_id=? AND phase=?",b.id,human.id,r.phase).run();if(q.meta.changes!==1)fail('Setup changed',409);
   return json({dismissed:true});
  }
  if(!k||!origin)fail('GitHub Connection setup is unavailable on this installation',503);
  if(['/begin-guided','/begin-guided-page'].includes(path)&&request.method==='POST'){
   const page=path.endsWith('-page');let b;if(page){if(!request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded'))fail('Invalid App setup form',415);const reader=request.body?.getReader(),chunks=[];let n=0;if(!reader)fail('Invalid App setup form');for(;;){const {done,value}=await reader.read();if(done)break;if((n+=value.length)>128){await reader.cancel();fail('Invalid App setup form',413)}chunks.push(value)}const bytes=new Uint8Array(n);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length}const form=new URLSearchParams(dec.decode(bytes));if([...form].length!==1||form.get('shared')!=='true')fail('Choose the one-App read-only setup');b={shared:true}}else b=await readBody(request);
   if(!exact(b,['shared'])||b.shared!==true)fail('Choose the one-App read-only setup');
   if(await sharedRoot(db))fail('Use Add Account with your existing App',409);
   const pending=await stmt(db,"SELECT count(*) AS n FROM workbench_github_connection_flows WHERE human_id=? AND phase IN ('guided_manifest','guided_converting','guided_recovery','guided_verify','guided_confirm') AND expires_at>?",human.id,clock()).first();if(pending.n)fail('Finish or cancel the current App setup',409);
   const state=randomState(),hash=await sha256(state);await stmt(db,"INSERT INTO workbench_github_connection_flows VALUES(?,?,?,'Pending',0,'guided_manifest',?,NULL)",hash,human.id,'',clock()+3600000).run();
   const manifest={name:'Workbench-'+[...crypto.getRandomValues(new Uint8Array(5))].map(x=>x.toString(16).padStart(2,'0')).join(''),url:origin,description:'Read-only independent Workbench repository verification',public:true,hook_attributes:{url:origin+'/api/github-connection/unused-hook',active:false},redirect_url:origin+'/api/github-connection/manifest-callback',setup_url:origin+'/api/github-connection/installation-callback',callback_urls:[origin+oauthCallbackPath],setup_on_update:false,request_oauth_on_install:false,default_events:[],default_permissions:githubPermissions};
   const action='https://github.com/settings/apps/new?state='+state;
   if(page){const esc=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Continue To GitHub · Workbench</title><link rel="stylesheet" href="/styles.css"><main><h1>Continue To GitHub</h1><form id="github-manifest-form" method="POST" action="'+esc(action)+'"><input type="hidden" name="manifest" value="'+esc(JSON.stringify(manifest))+'"><button type="submit" class="primary">Continue To GitHub</button></form></main><script type="module" src="/github-redirect.js"></script></html>',{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; form-action https://github.com; frame-ancestors 'none'; base-uri 'none'"}})}
   return json({action,manifest});
  }
  if(path==='/inspect-app'&&request.method==='POST'){
   const b=await readBody(request,24000);if(!exact(b,['appId','pem','shared'])||b.shared!==true||!providerId(b.appId)||typeof b.pem!=='string'||b.pem.length>16000)fail('Choose the App ID and its downloaded private key file');
   if(await sharedRoot(db))fail('Use Add Account with your existing App',409);
   const app=await provider.inspectRegistration(b.appId,b.pem),state=randomState(),hash=await sha256(state),cipher=await seal(k,flowLabel(hash),app);
   const pending=await stmt(db,"SELECT count(*) AS n FROM workbench_github_connection_flows WHERE human_id=? AND phase IN ('guided_verify','guided_confirm') AND expires_at>?",human.id,clock()).first();if(pending.n)fail('Finish or cancel the current App preview',409);
   await stmt(db,"INSERT INTO workbench_github_connection_flows VALUES(?,?,?,?,0,'guided_confirm',?,?)",hash,human.id,app.owner,app.type,clock()+3600000,cipher).run();return json({registration:registrationSummary(hash,app,'guided_confirm')});
  }
  if(path==='/verify-guided-app'&&request.method==='POST'){
   const b=await readBody(request);if(!exact(b,['id']))fail('Exact App preview required');const r=await ownGuided(db,human,b.id,['guided_verify'],clock),app=await open(k,flowLabel(b.id),r.cipher);await provider.verifyApp(app);await claimFlow(db,b.id,'guided_verify','guided_confirm');return json({registration:registrationSummary(b.id,app,'guided_confirm')});
  }
  if(path==='/confirm-app'&&request.method==='POST'){
   const b=await readBody(request);if(!exact(b,['id']))fail('Exact App preview required');const r=await ownGuided(db,human,b.id,['guided_confirm'],clock);if(await sharedRoot(db))fail('A shared App is already configured',409);
   const app=await open(k,flowLabel(b.id),r.cipher);if(app.owner!==r.owner_login||app.type!==r.account_type||app.shared!==true)fail('Verified App identity changed',409);await provider.verifyApp(app);
   const version=Number.parseInt(b.id.slice(0,13),16)+100000,cipher=await seal(k,label(app.owner,version),app);await claimFlow(db,b.id,'guided_confirm','activating');const a=await stmt(db,'INSERT OR IGNORE INTO workbench_github_shared_app VALUES(1,?,?,?,?)',app.owner,version,app.id,cipher).run();if(a.meta.changes!==1){await stmt(db,"UPDATE workbench_github_connection_flows SET phase='superseded',cipher=NULL WHERE state_hash=? AND phase='activating'",b.id).run();fail('A shared App was already configured',409)}
   await stmt(db,"UPDATE workbench_github_connection_flows SET phase='complete',cipher=NULL WHERE state_hash=? AND phase='activating'",b.id).run();cache(db).clear();const anchor=await sharedRoot(db);return json({enabled:true,...app.oauth?{authorizationUrl:await beginOAuth(db,k,human,anchor,app,origin,clock)}:{}});
  }
  if(path==='/start-authorization'&&request.method==='POST'){const b=await readBody(request);if(!exact(b,[]))fail('Invalid GitHub authorization');const {anchor,app}=await sharedRegistration(db,k);await provider.verifyApp(app);return json({authorizationUrl:await beginOAuth(db,k,human,anchor,app,origin,clock)});}
  if(path==='/oauth-callback'&&request.method==='GET'){const {hash,r}=await getFlow(db,human,u.searchParams.get('state'),'oauth_pending',clock),saved=await open(k,flowLabel(hash),r.cipher),{anchor,app}=await sharedRegistration(db,k,saved.sharedRef);if(!app.oauth||!provider.oauth)fail('GitHub App authorization unavailable',409);await claimFlow(db,hash,'oauth_pending','oauth_exchanging');try{const next=await provider.oauth.exchangeCode(app.oauth,u.searchParams.get('code'),origin+oauthCallbackPath,saved.verifier),user=await provider.oauth.user(next.accessToken);if(app.type==='User'&&user.id!==app.ownerId||app.oauthGrant?.user&&app.oauthGrant.user.id!==user.id)fail('GitHub user identity changed',409);await storeOAuth(db,k,anchor,{...app,oauthGrant:{...next,user,human:human.id,appId:app.id}});await stmt(db,"UPDATE workbench_github_connection_flows SET phase='complete',cipher=NULL WHERE state_hash=? AND phase='oauth_exchanging'",hash).run();return redirect('/github-connection.html')}catch{await stmt(db,"UPDATE workbench_github_connection_flows SET phase='oauth_failed',cipher=NULL WHERE state_hash=? AND phase='oauth_exchanging'",hash).run();return redirect('/github-connection.html?setup=authorization')} }
  if(path==='/start-installation'&&request.method==='POST'){
   const b=await readBody(request);if(!exact(b,[]))fail('Invalid account setup');let {anchor,app}=await sharedRegistration(db,k);await provider.verifyApp(app);if(app.oauth){try{const grant=await ownerOAuthGrant(db,k,anchor,app,human,provider,clock),user=await provider.oauth.user(grant.accessToken);if(user.id!==grant.user.id)fail('GitHub user identity changed',409)}catch(e){if(e.status!==409)throw e;({anchor,app}=await sharedRegistration(db,k));return json({authorizationUrl:await beginOAuth(db,k,human,anchor,app,origin,clock)})}({anchor,app}=await sharedRegistration(db,k))}
   const pending=await stmt(db,"SELECT count(*) AS n FROM workbench_github_connection_flows WHERE human_id=? AND phase IN ('guided_setup','guided_install_confirm') AND expires_at>?",human.id,clock()).first();if(pending.n>=8)fail('Finish or cancel an existing account setup',409);
   const state=randomState(),hash=await sha256(state),saved={sharedRef:sharedRef(anchor),setupState:state,startedAt:clock(),accounts:await knownInstallationAccounts(db,app)},cipher=await seal(k,flowLabel(hash),saved);
   const a=await stmt(db,"INSERT INTO workbench_github_connection_flows SELECT ?,?,?,'Pending',0,'guided_setup',?,? FROM workbench_github_shared_app WHERE singleton=1 AND source_login=? AND source_version=? AND app_id=? AND cipher=?",hash,human.id,'',clock()+7*86400000,cipher,anchor.source_login,anchor.source_version,anchor.app_id,anchor.cipher).run();if(a.meta.changes!==1)fail('Shared App changed during setup',409);return json({installUrl:appManage(app)+'?state='+state});
  }
  if(path==='/find-installation'&&request.method==='POST'){
   const b=await readBody(request);if(!exact(b,['id','account'])||!accountName(b.account))fail('Choose a registered account');const r=await ownGuided(db,human,b.id,['guided_setup'],clock),saved=await open(k,flowLabel(b.id),r.cipher),{anchor,app}=await sharedRegistration(db,k,saved.sharedRef),account=b.account.toLowerCase();
   if(!(await knownInstallationAccounts(db,app)).includes(account))fail('Choose an already registered Workbench account',403);const inst=await provider.verifyNamedInstall(app,account);if(app.oauth){const grant=await ownerOAuthGrant(db,k,anchor,app,human,provider,clock);if((await provider.oauth.user(grant.accessToken)).id!==grant.user.id||!await provider.oauth.includesInstallation(grant.accessToken,app.id,inst))fail('GitHub user does not have access to this installation',409)}return json({installation:await guidedInstallationPreview(db,k,b.id,r,saved,inst,clock)});
  }
  if(path==='/confirm-installation'&&request.method==='POST'){
   const b=await readBody(request);if(!exact(b,['id']))fail('Exact installation confirmation required');const r=await ownGuided(db,human,b.id,['guided_install_confirm'],clock),saved=await open(k,flowLabel(b.id),r.cipher),{anchor,app}=await sharedRegistration(db,k,saved.sharedRef),target=saved.installationAccount;
   if(target?.login!==r.owner_login||target?.type!==r.account_type||!providerId(target?.id)||!providerId(saved.installationId))fail('Protected installation identity changed',409);
   const prior=await row(db,r.owner_login);if(prior&&prior.status!=='Disconnected'||(prior?.version??0)!==r.prior_version)fail('Account connection changed; refresh Workbench',409);
   const exactApp={...app,...saved},inst=await provider.verifyInstall(exactApp,saved.installationId);if(inst.id!==saved.installationId||inst.accountId!==target.id)fail('Installation identity changed; reconnect the account',409);if(app.oauth){const grant=await ownerOAuthGrant(db,k,anchor,app,human,provider,clock);if((await provider.oauth.user(grant.accessToken)).id!==grant.user.id||!await provider.oauth.includesInstallation(grant.accessToken,app.id,{...inst,account:target}))fail('GitHub user does not have access to this installation',409)}if(inst.selection!==saved.selection){const cipher=await seal(k,flowLabel(b.id),{...saved,selection:inst.selection});await stmt(db,"UPDATE workbench_github_connection_flows SET cipher=? WHERE state_hash=? AND phase='guided_install_confirm' AND cipher=?",cipher,b.id,r.cipher).run();fail('GitHub repository selection changed. Refresh and confirm the updated selection.',409)}
   await activate(db,k,b.id,r,exactApp,inst,clock,'guided_install_confirm');return json({status:'Connected'});
  }
  if(path==='/cancel-guided'&&request.method==='POST'){
   const b=await readBody(request);if(!exact(b,['id']))fail('Exact setup required');const r=await ownGuided(db,human,b.id,['guided_manifest','guided_converting','guided_recovery','guided_verify','guided_confirm','guided_setup','guided_install_confirm'],clock);const a=await stmt(db,"UPDATE workbench_github_connection_flows SET phase='cancelled',cipher=NULL WHERE state_hash=? AND human_id=? AND phase=?",b.id,human.id,r.phase).run();if(a.meta.changes!==1)fail('Setup changed',409);return json({cancelled:true});
  }
  if(path==='/enable-shared'&&request.method==='POST'){
   const b=await readBody(request);if(!exact(b,['account','version'])||!accountName(b.account)||!providerId(b.version))fail('Choose an exact existing App connection');
   const account=b.account.toLowerCase(),r=await row(db,account);if(!r||r.status!=='Connected'||r.version!==b.version)fail('Connection changed; refresh settings',409);
   const existing=await sharedRoot(db);if(existing){if(existing.source_login===account&&existing.source_version===r.version&&existing.cipher===r.cipher)return json({enabled:true});fail('A shared App is already configured',409)}
   const app=await open(k,label(account,r.version),r.cipher);if(app.owner!==account||app.type!==r.account_type||app.installationId!==r.installation_id||!providerId(app.id))fail('Choose the original connected App',409);
   // Explicit owner opt-in permits a public unlisted registration, but it
   // cannot authorize any installation. Fresh signed App identity and existing
   // installation must both still pass the exact read-only verification.
   await provider.verifyApp({...app,shared:true});const i=await provider.verifyInstall({...app,shared:true},r.installation_id);if(i.id!==r.installation_id)fail('GitHub installation identity changed',409);
   const a=await stmt(db,"INSERT OR IGNORE INTO workbench_github_shared_app SELECT 1,owner_login,version,?,cipher FROM workbench_github_connections WHERE owner_login=? AND version=? AND cipher=? AND status='Connected'",app.id,account,r.version,r.cipher).run();if(a.meta.changes!==1)fail('Connection changed during shared App setup',409);cache(db).clear();return json({enabled:true})
  }
  if(path==='/add-account'&&request.method==='POST'){
   const b=await readBody(request);if(!exact(b,['account','type'])||!accountName(b.account)||!['Organization','User'].includes(b.type))fail('Choose a GitHub organization or personal account');
   const account=b.account.toLowerCase(),prior=await row(db,account);if(prior&&prior.status!=='Disconnected')fail('This account is already connected; use Verify Connection',409);
   const {anchor,app}=await sharedRegistration(db,k);await provider.verifyApp(app);if(app.oauth)fail('Use Add Connection with GitHub user authorization',409);
   const count=await stmt(db,"SELECT count(*) AS count FROM workbench_github_connection_flows WHERE human_id=? AND phase IN ('verify_app','install','activating') AND expires_at>?",human.id,clock()).first();if(count.count>=8)fail('Finish an existing GitHub setup before starting another',429);
   const samePending=await stmt(db,"SELECT count(*) AS count FROM workbench_github_connection_flows WHERE human_id=? AND owner_login=? AND phase IN ('verify_app','install','activating') AND expires_at>?",human.id,account,clock()).first();if(samePending.count)fail('Finish the existing setup for this account',409);
   const state=randomState(),hash=await sha256(state),ref=sharedRef(anchor),saved={sharedRef:ref,installationAccount:{login:account,type:b.type},setupState:state},cipher=await seal(k,flowLabel(hash),saved);
   const insert=await stmt(db,"INSERT INTO workbench_github_connection_flows SELECT ?,?,?,?,?,'install',?,? FROM workbench_github_shared_app WHERE singleton=1 AND source_login=? AND source_version=? AND app_id=? AND cipher=?",hash,human.id,account,b.type,prior?.version??0,clock()+7*86400000,cipher,anchor.source_login,anchor.source_version,anchor.app_id,anchor.cipher).run();if(insert.meta.changes!==1)fail('Shared App changed during setup',409);
   // Open official consent for this same App; GitHub account chooser and
   // installation permissions remain entirely under the target owner's control.
   let inst;try{inst=await provider.verifyAccountInstall({...app,...saved})}catch(e){if(e?.details?.reason!=='github_access')throw e;return json({status:'Setup Needed',installUrl:appManage(app)+'?state='+state})}
   await activate(db,k,hash,{human_id:human.id,owner_login:account,account_type:b.type,prior_version:prior?.version??0},{...app,...saved},inst,clock);return json({status:'Connected'});
  }
  if(path==='/forget-shared'&&request.method==='POST'){
   const b=await readBody(request);if(!exact(b,[]))fail('Invalid shared App request');
   // Require every configured account to be disconnected and all protected
   // pending setup settled/expired before forgetting a signing registration.
   // This guarded delete races safely with add-account's guarded INSERT.
   const q=await stmt(db,"DELETE FROM workbench_github_shared_app WHERE singleton=1 AND NOT EXISTS (SELECT 1 FROM workbench_github_connections WHERE status!='Disconnected') AND NOT EXISTS (SELECT 1 FROM workbench_github_connection_flows WHERE phase IN ('verify_app','install','activating','guided_setup','guided_install_confirm','oauth_pending','oauth_exchanging') AND expires_at>?)",clock()).run();if(q.meta.changes!==1)fail('Disconnect the accounts and finish pending setup before forgetting the App',409);cache(db).clear();return json({forgotten:true})
  }
  if(path==='/begin'&&request.method==='POST'){
   if(await sharedRoot(db))fail('Use Add Account with your existing shared App',409);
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
   const state=u.searchParams.get('state');
   if(validHashState(state)){const hash=await sha256(state),r=await flow(db,hash);if(r?.phase==='guided_manifest'){
    await ownGuided(db,human,hash,['guided_manifest'],clock);if(await sharedRoot(db))fail('A shared App is already configured',409);await claimFlow(db,hash,'guided_manifest','guided_converting');
    let app;try{app=await provider.conversionDiscover(u.searchParams.get('code'));const cipher=await seal(k,flowLabel(hash),app);const a=await stmt(db,"UPDATE workbench_github_connection_flows SET owner_login=?,account_type=?,phase='guided_verify',cipher=?,expires_at=? WHERE state_hash=? AND phase='guided_converting'",app.owner,app.type,cipher,clock()+3600000,hash).run();if(a.meta.changes!==1)fail('GitHub setup changed',409)}catch{await stmt(db,"UPDATE workbench_github_connection_flows SET phase='guided_recovery' WHERE state_hash=? AND phase='guided_converting' AND cipher IS NULL",hash).run();return redirect('/github-connection.html?setup=recovery')}
    try{await provider.verifyApp(app);await claimFlow(db,hash,'guided_verify','guided_confirm')}catch{}return redirect('/github-connection.html');
   }}
   if(await sharedRoot(db))fail('Use Add Account with your existing shared App',409);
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
   if(await sharedRoot(db))fail('Use Add Account with your existing shared App',409);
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
  if(path==='/installation-callback'&&request.method==='GET'){
   const state=u.searchParams.get('state');if(validHashState(state)){const hash=await sha256(state),r=await flow(db,hash);if(r?.phase==='guided_setup'){
    await ownGuided(db,human,hash,['guided_setup'],clock);if(u.searchParams.get('setup_action')==='request')return redirect('/github-connection.html');
    const id=Number(u.searchParams.get('installation_id'));if(!providerId(id)||String(id)!==u.searchParams.get('installation_id')||!['install','update'].includes(u.searchParams.get('setup_action')))fail('Exact GitHub installation confirmation required',409);
    const saved=await open(k,flowLabel(hash),r.cipher),{anchor,app}=await sharedRegistration(db,k,saved.sharedRef);let inst;try{inst=await provider.discoverInstall(app,id)}catch(e){if(e?.details?.reason==='github_access')return redirect('/github-connection.html?setup=pending');throw e}
    const proof=u.searchParams.get('setup_action')==='install'?inst.createdAt:inst.updatedAt,at=Date.parse(proof);
    // A public App callback is not itself consent proof. The exact one-use
    // owner flow, known account snapshot and fresh signed provider timestamp
    // together establish the normal automatic path. All other cases retain
    // manual confirmation; no arbitrary installation is silently bound.
    const freshTime=Number.isFinite(saved.startedAt)&&Number.isFinite(at)&&at>=saved.startedAt-5000&&at<=clock()+5000&&clock()-saved.startedAt<=1800000;let fresh=!app.oauth&&Array.isArray(saved.accounts)&&saved.accounts.includes(inst.account?.login)&&freshTime&&at>=clock()-300000;
    if(app.oauth&&freshTime){const grant=await ownerOAuthGrant(db,k,anchor,app,human,provider,clock);const user=await provider.oauth.user(grant.accessToken);if(user.id!==grant.user.id||!await provider.oauth.includesInstallation(grant.accessToken,app.id,inst))fail('GitHub user does not have access to this installation',409);if(inst.selection==='selected')await provider.listRepositories({...app,installationId:inst.id,installationAccount:inst.account},inst.id);fresh=true}
    await guidedInstallationPreview(db,k,hash,r,saved,inst,clock);
    if(fresh){const selected=await ownGuided(db,human,hash,['guided_install_confirm'],clock),protectedSelection=await open(k,flowLabel(hash),selected.cipher);const {app:verifiedApp}=await sharedRegistration(db,k,protectedSelection.sharedRef);await activate(db,k,hash,selected,{...verifiedApp,...protectedSelection},inst,clock,'guided_install_confirm')}
    return redirect('/github-connection.html');
   }}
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
  if(path==='/disconnect-installation'&&request.method==='POST'){
   const b=await readBody(request);if(!exact(b,['account','version','confirm'])||b.confirm!==true||!accountName(b.account)||!providerId(b.version))fail('Explicit exact GitHub uninstall confirmation required');
   const account=b.account.toLowerCase(),r=await row(db,account);if(!r||r.status==='Disconnected'||r.version!==b.version)fail('Connection changed; refresh settings',409);
   const app=await openConnection(db,k,r),lock=account+':'+r.version,locks=activeUninstalls(db);if(locks.has(lock))fail('Disconnect already in progress',409);
   if((app.installationAccount?.login??app.owner)!==account||(app.installationAccount?.type??app.type)!==r.account_type||app.installationId!==r.installation_id)fail('Exact connected installation required',409);
   locks.add(lock);try{
    const before=await row(db,account);if(!before||before.version!==r.version||before.cipher!==r.cipher||before.status==='Disconnected')fail('Connection changed; refresh settings',409);
    const receipt=await provider.uninstall(app,r.installation_id);if(receipt?.absent!==true)fail('GitHub uninstall was not confirmed; connection retained',409);
    const q=await stmt(db,"UPDATE workbench_github_connections SET status='Disconnected',version=version+1,cipher='',installation_id=0,selection='' WHERE owner_login=? AND version=? AND cipher=? AND installation_id=?",account,r.version,r.cipher,r.installation_id).run();if(q.meta.changes!==1)fail('Connection changed during uninstall; refresh settings',409);
    cache(db).clear();metadata(db).clear();return json({disconnected:true});
   }finally{locks.delete(lock)}
  }
  if(['/renew','/disconnect'].includes(path)&&request.method==='POST'){
   const b=await readBody(request);if(!exact(b,['account','version'])||!accountName(b.account)||!providerId(b.version))fail('Exact connection required');
   const account=b.account.toLowerCase(),r=await row(db,account);if(!r||r.status==='Disconnected'||r.version!==b.version)fail('Connection changed; refresh settings',409);
   if(path==='/disconnect'){
    const a=await stmt(db,"UPDATE workbench_github_connections SET status='Disconnected',version=version+1,cipher='',installation_id=0,selection='' WHERE owner_login=? AND version=?",account,b.version).run();if(a.meta.changes!==1)fail('Connection changed; refresh settings',409);cache(db).clear();return json({disconnected:true});
   }
   const app=await openConnection(db,k,r);
   try{const i=await provider.verifyInstall(app,r.installation_id);if(i.id!==r.installation_id)fail('GitHub installation identity changed',409);const a=await stmt(db,"UPDATE workbench_github_connections SET selection=?,status='Connected',verified_at=? WHERE owner_login=? AND version=?",i.selection,new Date(clock()).toISOString(),account,r.version).run();if(a.meta.changes!==1)fail('Connection changed; refresh settings',409);cache(db).clear();return json({status:'Connected'})}catch(e){await setStatus(db,r,statusText(e),clock());throw e}
  }
  fail('Unknown GitHub connection operation',404);
 }catch(e){return json({error:e instanceof APIError?e.message:'GitHub connection operation failed',...(e instanceof APIError?e.details:{})},e instanceof APIError?e.status:500)}
}
