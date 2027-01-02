// Server-owned GitHub App verification identity. No caller token, URL, or grant.
import {APIError} from './state.mjs';
import {createAppOAuth,oauthCredentials} from './github-app-oauth.mjs';
const enc=new TextEncoder(), dec=new TextDecoder();
const allowed=Object.freeze({metadata:'read',contents:'read',pull_requests:'read'});
export const githubPermissions=allowed;
export const accountName=x=>typeof x==='string'&&/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(x);
export const providerId=x=>typeof x==='number'&&Number.isSafeInteger(x)&&x>0;
const fail=(m,status=503,details={})=>{throw new APIError(m,status,details)};
export const b64url=b=>btoa(String.fromCharCode(...b)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
export function unb64(s){if(typeof s!=='string'||!s||! /^[A-Za-z0-9_-]+$/.test(s))throw Error('Invalid base64url');return Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-s.length%4)%4)),c=>c.charCodeAt(0))}
export const randomState=()=>b64url(crypto.getRandomValues(new Uint8Array(32)));
export async function sha256(v){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(v)))].map(x=>x.toString(16).padStart(2,'0')).join('')}
const seq=(tag,b)=>{const n=b.length,header=n<128?[tag,n]:n<256?[tag,129,n]:[tag,130,n>>8,n&255];return Uint8Array.from([...header,...b])};
async function signingKey(pem){
 if(typeof pem!=='string'||pem.length>16000)fail('GitHub App key invalid');
 const m=pem.trim().match(/^-----BEGIN (RSA PRIVATE KEY|PRIVATE KEY)-----\s+([A-Za-z0-9+/=\r\n]+)\s+-----END \1-----$/);
 if(!m)fail('GitHub App key invalid');let b;
 try{b=Uint8Array.from(atob(m[2].replace(/\s/g,'')),c=>c.charCodeAt(0));if(m[1]==='RSA PRIVATE KEY')b=seq(48,Uint8Array.from([2,1,0,48,13,6,9,42,134,72,134,247,13,1,1,1,5,0,...seq(4,b)]));return await crypto.subtle.importKey('pkcs8',b,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['sign'])}catch{fail('GitHub App key invalid')}
}
export async function appJWT(app,now=Date.now()){
 if(!providerId(app?.id))fail('GitHub App identity invalid');
 const key=await signingKey(app.pem),t=Math.floor(now/1000),head=b64url(enc.encode(JSON.stringify({alg:'RS256',typ:'JWT'}))),body=b64url(enc.encode(JSON.stringify({iat:t-60,exp:t+540,iss:String(app.id)}))),raw=head+'.'+body;
 return raw+'.'+b64url(new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',key,enc.encode(raw))));
}
export function exactReadPermissions(p){return p&&typeof p==='object'&&!Array.isArray(p)&&Object.entries(p).every(([k,v])=>allowed[k]===v)&&Object.entries(allowed).every(([k,v])=>p[k]===v)}
export function repositoryTarget(project){
 let u;try{u=new URL(project.sourceUrl)}catch{fail('Exact registered GitHub source required',403)}
 const m=u.pathname.match(/^\/([A-Za-z0-9-]+)\/([A-Za-z0-9_.-]+)\/?$/),id=Number(project.identity?.externalId);
 if(project.identity?.provider!=='github'||u.origin!=='https://github.com'||u.username||u.password||u.search||u.hash||!m||!accountName(m[1])||!providerId(id)||String(id)!==project.identity.externalId)fail('Exact registered GitHub source required',403);
 return {owner:m[1].toLowerCase(),repo:m[2],id};
}
export function githubReadError(response,now=Date.now(),authenticated=false){
 const status=response.status,retry=response.headers.get('retry-after'),remaining=response.headers.get('x-ratelimit-remaining'),reset=response.headers.get('x-ratelimit-reset');
 let at=null;if(retry&&/^\d{1,6}$/.test(retry))at=now+Number(retry)*1000;else if(retry&&Number.isFinite(Date.parse(retry)))at=Date.parse(retry);else if(remaining==='0'&&reset&&/^\d{1,12}$/.test(reset))at=Number(reset)*1000;
 if(status===429||status===403&&(remaining==='0'||retry)){
  const retryAt=new Date(Math.min(now+86400000,Math.max(now+1000,at??now+60000))).toISOString();
  return new APIError('GitHub verification throttled; retry after '+retryAt+' (no owner action needed)',503,{reason:'github_throttled',retryAt,retryable:true,ownerInputRequired:false});
 }
 if(status===401&&authenticated)return new APIError('GitHub verification authentication expired or rejected; check the configured connection',503,{reason:'github_authentication',retryable:true,ownerInputRequired:false});
 if(status===403||status===404)return new APIError(authenticated?'GitHub verification access missing for the configured repository':'GitHub repository verification unavailable; public access or authorized connection required',503,{reason:'github_access',providerStatus:status,retryable:false,ownerInputRequired:false});
 return new APIError('GitHub verification temporarily unavailable; retry the same uncompleted observation',503,{reason:'github_unavailable',retryable:true,ownerInputRequired:false});
}
async function bounded(response){const r=response.body?.getReader();if(!r)fail('GitHub response unavailable');let n=0,parts=[];for(;;){const {done,value}=await r.read();if(done)break;n+=value.length;if(n>512*1024){await r.cancel();fail('GitHub response exceeds bound')}parts.push(value)}const raw=new Uint8Array(n);let offset=0;for(const part of parts){raw.set(part,offset);offset+=part.length}try{return JSON.parse(dec.decode(raw))}catch{fail('Invalid GitHub response')}}
export function createAppProvider({fetcher=globalThis.fetch,clock=()=>Date.now()}={}){
 async function api(path,{jwt,method='GET',body,empty=false}={}){
  // Private fixed provider endpoints; no caller-provided hostname or redirects.
  if(!/^\/(?:app-manifests\/[A-Za-z0-9_-]{1,200}\/conversions|app|app\/installations\/\d+(?:\/access_tokens)?|repos\/[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+\/installation|(?:orgs|users)\/[A-Za-z0-9-]+\/installation)$/.test(path)&&!/^\/installation\/repositories\?per_page=30&page=(?:[1-9]|[1-2][0-9]|3[0-4])$/.test(path))fail('Invalid GitHub App endpoint');
  let r;try{r=await fetcher('https://api.github.com'+path,{method,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(6000),headers:{Accept:'application/vnd.github+json','User-Agent':'Workbench-Verification','X-GitHub-Api-Version':'2022-11-28',...jwt?{Authorization:'Bearer '+jwt}:{},...body?{'Content-Type':'application/json'}:{}},...body?{body:JSON.stringify(body)}:{}})}catch{fail('GitHub connection temporarily unavailable',503,{reason:'github_unavailable',retryable:true,ownerInputRequired:false})}
  if(!r.ok)throw githubReadError(r,clock(),!!jwt);if(empty){if(![202,204].includes(r.status))fail('GitHub uninstall receipt was not confirmed',409);await r.body?.cancel();return r.status}return bounded(r);
 }
 // GitHub's REST integration response schema does not declare public, and
 // slug is optional. Never treat omission as a different owner or permission
 // grant: independently authenticate the App and require its own installation.
 function appIdentity(a,owner,type,allowPublic=false){
  let canonical=null;if(typeof a?.html_url==='string'){try{const u=new URL(a.html_url),m=u.pathname.match(/^\/apps\/([a-z0-9-]{1,100})$/);if(u.origin==='https://github.com'&&!u.username&&!u.password&&!u.search&&!u.hash&&m)canonical=m[1]}catch{}}
  const slug=a?.slug===undefined?canonical:a.slug;
  if(!providerId(a?.id)||!accountName(a.owner?.login)||a.owner.login.toLowerCase()!==owner||a.owner.type!==type||!providerId(a.owner.id)||!exactReadPermissions(a.permissions)||!Array.isArray(a.events)||a.events.length||Object.hasOwn(a,'public')&&a.public!==false&&!(allowPublic&&a.public===true)||typeof slug!=='string'||! /^[a-z0-9-]{1,100}$/.test(slug)||a.html_url!==undefined&&canonical!==slug)fail('GitHub App owner or read-only permissions do not match the requested connection',409);
  return {id:a.id,owner,ownerId:a.owner.id,type,slug,name:typeof a.name==='string'&&a.name.trim()&&a.name.length<=120&&!/[\x00-\x1f\x7f]/.test(a.name)?a.name:slug};
 }
 function discoveredApp(a){if(!accountName(a?.owner?.login)||!['Organization','User'].includes(a.owner.type))fail('GitHub App owner could not be identified',409);return appIdentity(a,a.owner.login.toLowerCase(),a.owner.type,true)}
 async function inspectRegistration(id,pem){const jwt=await appJWT({id,pem},clock()),a=discoveredApp(await api('/app',{jwt}));if(a.id!==id)fail('GitHub App identity changed',409);return {...a,pem,shared:true}}
 async function conversionDiscover(code){if(typeof code!=='string'||! /^[A-Za-z0-9_-]{1,200}$/.test(code))fail('Invalid GitHub authorization code',400);const a=await api('/app-manifests/'+code+'/conversions',{method:'POST'}),id=discoveredApp(a);await appJWT({...id,pem:a.pem},clock());const oauth=oauthCredentials(a.client_id,a.client_secret);return {...id,pem:a.pem,shared:true,...oauth?{oauth}: {}}}
 async function conversion(code,owner,type){if(typeof code!=='string'||! /^[A-Za-z0-9_-]{1,200}$/.test(code))fail('Invalid GitHub authorization code',400);const a=await api('/app-manifests/'+code+'/conversions',{method:'POST'}),id=appIdentity(a,owner,type);await appJWT({...id,pem:a.pem},clock());return {...id,pem:a.pem}}
 async function describe(app){const jwt=await appJWT(app,clock()),raw=await api('/app',{jwt}),a=appIdentity(raw,app.owner,app.type,app.shared===true);if(a.id!==app.id||a.ownerId!==app.ownerId||a.slug!==app.slug||app.oauth&&raw.client_id!==undefined&&raw.client_id!==app.oauth.clientId)fail('GitHub App identity changed',409);return {jwt,name:a.name}}
 async function inspect(app){return (await describe(app)).jwt}
 async function appName(app){return (await describe(app)).name}
 async function recover(id,owner,type,pem){const jwt=await appJWT({id,pem},clock()),a=appIdentity(await api('/app',{jwt}),owner,type);if(a.id!==id)fail('GitHub App identity changed',409);return {...a,pem}}
 async function verifyApp(app){await inspect(app)}
 function targetAccount(app){return app.shared===true&&app.installationAccount?app.installationAccount:{login:app.owner,id:app.ownerId,type:app.type}}
 function installation(v,app){const target=targetAccount(app);if(!providerId(v?.id)||v.app_id!==app.id||!providerId(v.account?.id)||target.id!==undefined&&v.account.id!==target.id||v.account.login?.toLowerCase()!==target.login||v.account.type!==target.type||v.target_id!==undefined&&v.target_id!==v.account.id||v.target_type!==undefined&&v.target_type!==target.type||v.suspended_at||!exactReadPermissions(v.permissions)||!['all','selected'].includes(v.repository_selection))fail('GitHub installation owner, status or permissions do not match',409);return {id:v.id,selection:v.repository_selection,accountId:v.account.id,createdAt:v.created_at,updatedAt:v.updated_at}}
 function discoveredInstallation(v,app,expectedLogin){if(!accountName(v?.account?.login)||!['Organization','User'].includes(v.account.type)||expectedLogin&&v.account.login.toLowerCase()!==expectedLogin)fail('GitHub installation account could not be identified',409);const account={login:v.account.login.toLowerCase(),type:v.account.type,id:v.account.id};return {...installation(v,{...app,shared:true,installationAccount:account}),account}}
 async function discoverInstall(app,id){if(!providerId(id))fail('Invalid installation identity',400);const jwt=await inspect(app),v=await api('/app/installations/'+id,{jwt});if(v.id!==id)fail('GitHub installation identity changed',409);return discoveredInstallation(v,app)}
 async function verifyNamedInstall(app,login){if(!accountName(login))fail('Invalid installation account',400);const jwt=await inspect(app);let v,type='Organization';try{v=await api('/orgs/'+login+'/installation',{jwt})}catch(e){if(e.details?.reason!=='github_access'||e.details.providerStatus!==404)throw e;v=await api('/users/'+login+'/installation',{jwt});type='User'}if(v.account?.type!==type)fail('GitHub installation account type changed',409);return discoveredInstallation(v,app,login)}
 async function verifyInstall(app,id){if(!providerId(id))fail('Invalid installation identity',400);const jwt=await inspect(app);return installation(await api('/app/installations/'+id,{jwt}),app)}
 async function verifyAccountInstall(app){const jwt=await inspect(app),target=targetAccount(app);return installation(await api('/'+(target.type==='Organization'?'orgs':'users')+'/'+target.login+'/installation',{jwt}),app)}
 // Owner settings only. Verify the exact stored App and installation
 // before an uninstall; a 202 is not absence. Do not touch other installs.
 async function uninstall(app,id){
  if(!providerId(id)||app.installationId!==id)fail('Exact connected installation required',409);const jwt=await inspect(app),path='/app/installations/'+id;
  const absent=e=>e?.details?.reason==='github_access'&&e.details.providerStatus===404;
  try{const i=installation(await api(path,{jwt}),app);if(i.id!==id)fail('GitHub installation identity changed',409)}catch(e){if(absent(e))return {absent:true};throw e}
  try{await api(path,{jwt,method:'DELETE',empty:true})}catch(e){if(!absent(e))throw e}
  // GitHub documents 204. A 202 may be asynchronous; bounded exact
  // readback is required for both, and only an authenticated 404 settles.
  for(const delay of [0,250,750]){
   if(delay)await new Promise(resolve=>setTimeout(resolve,delay));
   try{const i=installation(await api(path,{jwt}),app);if(i.id!==id)fail('GitHub installation identity changed',409)}catch(e){if(absent(e))return {absent:true};throw e}
  }
  fail('GitHub uninstall is not confirmed yet. The connection was retained; try Disconnect again to reconcile.',409);
 }
 // A separate short-lived token lists only repositories already granted to
 // this exact installation. It is never used for agent verification/writes.
 async function listRepositories(app,id){
  if(!providerId(id)||app.installationId!==id)fail('Exact connected installation required',409);const jwt=await inspect(app),v=installation(await api('/app/installations/'+id,{jwt}),app);if(v.id!==id)fail('GitHub installation identity changed',409);
  if(v.selection==='all')return {selection:'all',repositories:[]};
  const t=await api('/app/installations/'+id+'/access_tokens',{jwt,method:'POST',body:{permissions:allowed}}),expires=Date.parse(t.expires_at);
  if(typeof t.token!=='string'||!/^ghs_[A-Za-z0-9_.-]{16,8188}$/.test(t.token)||!exactReadPermissions(t.permissions)||!Number.isFinite(expires)||expires<=clock()+60000||expires>clock()+7200000)fail('Invalid restricted repository catalog token');
  const owner=targetAccount(app),items=[],ids=new Set();let total=null;
  for(let page=1;page<=34;page++){
   const r=await api('/installation/repositories?per_page=30&page='+page,{jwt:t.token});
   if(!Number.isInteger(r.total_count)||r.total_count<0||r.total_count>1000||!Array.isArray(r.repositories)||r.repositories.length>30||total!==null&&total!==r.total_count)fail('Repository selection changed or exceeds display bounds',409);total=r.total_count;
   for(const x of r.repositories){
    if(!providerId(x.id)||ids.has(x.id)||!x.owner||x.owner.id!==owner.id||x.owner.login?.toLowerCase()!==owner.login||typeof x.name!=='string'||! /^[A-Za-z0-9_.-]{1,100}$/.test(x.name)||x.full_name?.toLowerCase()!==(owner.login+'/'+x.name).toLowerCase())fail('GitHub repository identity changed',409);
    const u=new URL(x.html_url);if(u.origin!=='https://github.com'||u.username||u.password||u.hash||u.search||u.pathname.toLowerCase()!==('/'+owner.login+'/'+x.name).toLowerCase())fail('Invalid GitHub repository link',409);
    ids.add(x.id);items.push({name:x.name,url:u.href})
   }
   if(items.length===total)return {selection:'selected',repositories:items.sort((a,b)=>a.name.localeCompare(b.name))};
   if(items.length>total||r.repositories.length<30)fail('Incomplete GitHub repository selection',409);
  }fail('Repository selection exceeds display bounds',409);
 }
 async function token(app,repo){
  if(repo.owner!==targetAccount(app).login)fail('Repository outside the connected GitHub installation',403);const jwt=app.shared===true?await inspect(app):await appJWT(app,clock()),v=installation(await api('/repos/'+repo.owner+'/'+repo.repo+'/installation',{jwt}),app);
  if(v.id!==app.installationId)fail('Repository outside the connected GitHub installation',403);
  const r=await api('/app/installations/'+v.id+'/access_tokens',{jwt,method:'POST',body:{repository_ids:[repo.id],permissions:allowed}}),expires=Date.parse(r.expires_at);
  if(typeof r.token!=='string'||r.token.length<20||r.token.length>8192||!/^ghs_[A-Za-z0-9_.-]+$/.test(r.token)||!exactReadPermissions(r.permissions)||!Number.isFinite(expires)||expires<=clock()+60000||expires>clock()+7200000||r.repositories!==undefined&&(!Array.isArray(r.repositories)||r.repositories.length!==1||r.repositories[0].id!==repo.id))fail('GitHub returned an invalid restricted installation token');
  return {token:r.token,expires};
 }
 return {conversion,conversionDiscover,inspectRegistration,discoverInstall,verifyNamedInstall,verifyApp,recover,verifyInstall,verifyAccountInstall,token,appName,uninstall,listRepositories,oauth:createAppOAuth({fetcher,clock})};
}
