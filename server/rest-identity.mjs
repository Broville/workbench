// Opt-in independent REST credentials. Raw secrets are returned once; never
// placed in workspace state, owner projections, URLs, logs or exports.
import {APIError} from '../core/state.mjs';
import {SqlStore} from './store.mjs';
export const REST_SCOPES=Object.freeze(['projects:read','issues:read','queues:read','workstreams:read','reviews:read','notes:read','attachments:read','activity:read','settings:read','notes:write','reports:write','attachments:write']);
export const REST_PRESETS=Object.freeze(['read_only','full_agent']);
export const REST_NO_EXPIRY='9999-12-31T23:59:59.999Z';
const readScopes=REST_SCOPES.filter(x=>x.endsWith(':read'));
const presetScopes=p=>p==='read_only'?readScopes:p==='full_agent'?REST_SCOPES:null;
const idPattern=/^[0-9a-f]{32}$/,tokenPattern=/^wbk_([0-9a-f]{32})\.([A-Za-z0-9_-]{43})$/;
const fail=(m,s=400)=>{throw new APIError(m,s)};
const stmt=(db,sql,...a)=>db.prepare(sql).bind(...a);
const nowISO=()=>new Date().toISOString();
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).every(k=>keys.includes(k));
const hex=b=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
const randomId=()=>hex(crypto.getRandomValues(new Uint8Array(16)));
export async function tokenDigest(raw){return hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw))))}
const rawToken=id=>'wbk_'+id+'.'+btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const safeEq=(a,b)=>{if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false;let v=0;for(let n=0;n<a.length;n++)v|=a.charCodeAt(n)^b.charCodeAt(n);return v===0};
export const restEnabled=env=>env?.REST_API_ENABLED==='1';
export const projectBinding=p=>JSON.stringify([p.id,p.identity?.provider??null,p.identity?.externalId??null,p.sourceUrl??null]);
const credentialsSQL=`CREATE TABLE IF NOT EXISTS workbench_rest_credentials(
 id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, principal_id TEXT NOT NULL UNIQUE, kind TEXT NOT NULL CHECK(kind IN ('personal','service')), name TEXT NOT NULL, digest TEXT NOT NULL CHECK(length(digest)=64), projects TEXT NOT NULL CHECK(json_valid(projects)), scopes TEXT NOT NULL CHECK(json_valid(scopes)), created_at TEXT NOT NULL, expires_at TEXT NOT NULL, revoked_at TEXT, last_used_at TEXT, version INTEGER NOT NULL CHECK(version>=1), preset TEXT NOT NULL DEFAULT 'legacy' CHECK(preset IN ('legacy','read_only','full_agent'))
) STRICT`;
const auditSQL=`CREATE TABLE IF NOT EXISTS workbench_rest_audit(
 id TEXT PRIMARY KEY, credential_id TEXT, actor_id TEXT NOT NULL, action TEXT NOT NULL, outcome TEXT NOT NULL, created_at TEXT NOT NULL
) STRICT`;
// Additive, transactional SQLite/D1 column: every previously issued row
// remains the exact legacy grant, including expiry and original machine identity.
// Concurrent initializers may race only on the same additive column.
async function migratePreset(db){
 const columns=async()=> (await stmt(db,'PRAGMA table_info(workbench_rest_credentials)').all()).results.map(x=>x.name);
 if((await columns()).includes('preset'))return;
 try{await stmt(db,"ALTER TABLE workbench_rest_credentials ADD COLUMN preset TEXT NOT NULL DEFAULT 'legacy' CHECK(preset IN ('legacy','read_only','full_agent'))").run()}
 catch(error){if(!(await columns()).includes('preset'))throw error;}
}
const schemaCache=new WeakMap();
export async function ensureRestSchema(db){
 if(!schemaCache.has(db)){const work=(async()=>{await stmt(db,credentialsSQL).run();await migratePreset(db);await stmt(db,auditSQL).run();await stmt(db,'CREATE TABLE IF NOT EXISTS workbench_rest_rate(credential_id TEXT PRIMARY KEY,bucket INTEGER NOT NULL,count INTEGER NOT NULL CHECK(count>=0)) STRICT').run();await stmt(db,'CREATE INDEX IF NOT EXISTS workbench_rest_audit_actor ON workbench_rest_audit(actor_id,created_at)').run()})();schemaCache.set(db,work);work.catch(()=>schemaCache.delete(db));}
 await schemaCache.get(db);
}
const auditStatement=(db,actor,id,action,outcome,at)=>stmt(db,'INSERT INTO workbench_rest_audit VALUES(?,?,?,?,?,?)',randomId(),id??null,actor,action,outcome,at);
export const restAudit=async(db,actor,id,action,outcome,at=nowISO())=>{await ensureRestSchema(db);await auditStatement(db,actor,id,action,outcome,at).run()};
export async function restRate(db,id,at,limit=120){await ensureRestSchema(db);const bucket=Math.floor(Date.parse(at)/60000);const u=await stmt(db,`INSERT INTO workbench_rest_rate(credential_id,bucket,count) VALUES(?,?,1) ON CONFLICT(credential_id) DO UPDATE SET bucket=excluded.bucket,count=CASE WHEN workbench_rest_rate.bucket=excluded.bucket THEN workbench_rest_rate.count+1 ELSE 1 END WHERE workbench_rest_rate.bucket<>excluded.bucket OR workbench_rest_rate.count<?`,id,bucket,limit).run();return u.meta.changes===1;}

const actorId=r=>r.preset!=='legacy'&&r.kind==='personal'?r.owner_id:r.principal_id;
const noExpiry=r=>r.preset!=='legacy'&&r.kind==='service'&&r.expires_at===REST_NO_EXPIRY;
function view(r){return {id:r.id,principalId:r.principal_id,actorId:actorId(r),kind:r.kind,name:r.name,preset:r.preset,projects:JSON.parse(r.projects).map(x=>x.id),scopes:JSON.parse(r.scopes),createdAt:r.created_at,expiresAt:noExpiry(r)?null:r.expires_at,noExpiration:noExpiry(r),revokedAt:r.revoked_at,lastUsedAt:r.last_used_at,version:r.version}}
function ownerIdentity(h){if(!h||!['cloudflare','local','site'].includes(h.provider)||typeof h.id!=='string'||!h.id||h.id.length>160)fail('Human owner authentication required',403);return h.id;}
async function readCredential(db,id){return await stmt(db,'SELECT * FROM workbench_rest_credentials WHERE id=?',id).first()}
function expires(value,now){const ms=Date.parse(value);if(typeof value!=='string'||!value.endsWith('Z')||!Number.isFinite(ms)||ms<=Date.parse(now)||ms>Date.parse(now)+366*86400000)fail('Expiry must be UTC in the next year');return new Date(ms).toISOString()}
function grant(input,now,allowedProjects){
 if(!exact(input,['kind','name','preset','expiresAt','noExpiration'])||!['personal','service'].includes(input.kind)||typeof input.name!=='string'||!input.name.trim()||input.name.length>80||/[\u0000-\u001f\u007f]/.test(input.name)||!REST_PRESETS.includes(input.preset))fail('Choose one access preset and a valid credential name');
 // A restricted human session must not issue a new instance-wide grant.
 if(allowedProjects!==undefined&&allowedProjects!==null)fail('Instance owner authentication required',403);
 let expiry;if(input.kind==='service'&&input.noExpiration===true&&input.expiresAt===undefined)expiry=REST_NO_EXPIRY;
 else if(input.noExpiration===undefined||input.noExpiration===false)expiry=expires(input.expiresAt,now);
 else fail('Choose an expiration date or explicitly No Expiration for a service account');
 if(input.kind==='personal'&&input.noExpiration===true)fail('Personal API keys require expiration');
 return {kind:input.kind,name:input.name.trim(),preset:input.preset,projects:[],scopes:[...presetScopes(input.preset)].sort(),expiresAt:expiry};
}
const json=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
export function isRestManagement(path){return path==='/api/v1/access'||path.startsWith('/api/v1/access/')}
export async function decodeRestJSON(request){if(!(request.headers.get('content-type')||'').startsWith('application/json'))fail('Expected application/json',415);const reader=request.body?.getReader();if(!reader)fail('Missing body');let size=0,parts=[];for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>65536){await reader.cancel();fail('Request too large',413)}parts.push(value)}const out=new Uint8Array(size);let off=0;for(const x of parts){out.set(x,off);off+=x.length}try{return JSON.parse(new TextDecoder().decode(out))}catch{fail('Invalid JSON')}}
export async function restManagement(request,db,{enabled,human,store=new SqlStore(db),now=nowISO}={}){
 if(!enabled)return json({error:'Not found'},404);
 const u=new URL(request.url),action=u.pathname==='/api/v1/access'?'list':'manage',actor=human?.id??'unauthenticated';
 // An API bearer never acquires owner privilege, including when combined with a human cookie.
 if(!human||/^Bearer\s/i.test(request.headers.get('authorization')||'')||request.headers.get('sec-fetch-site')==='cross-site'||request.headers.get('origin')&&request.headers.get('origin')!==u.origin||request.method!=='GET'&&request.headers.get('origin')!==u.origin){const at=now();if(await restRate(db,'unauthenticated',at))await restAudit(db,actor,null,action,'denied',at);return json({error:'Human owner authentication required'},403)}
 const owner=ownerIdentity(human);await ensureRestSchema(db);const at=now();if(!await restRate(db,'management:'+owner,at,120))return json({error:'Rate limit exceeded'},429);
 try{
  if(u.pathname==='/api/v1/access'&&request.method==='GET'){
   const rows=(await stmt(db,'SELECT * FROM workbench_rest_credentials WHERE owner_id=? ORDER BY created_at DESC,id LIMIT 200',owner).all()).results;
   const state=await store.readWorkspace();return json({provider:human.provider,credentials:rows.map(view),presets:REST_PRESETS,scopes:REST_SCOPES,projects:state.projects.filter(p=>!human.projects||human.projects.includes(p.id)).map(p=>({id:p.id,name:p.name}))});
  }
  if(u.pathname==='/api/v1/access/credentials'&&request.method==='POST'){
   const input=await decodeRestJSON(request),g=grant(input,at,human.projects),id=randomId(),token=rawToken(id),digest=await tokenDigest(token),principal=g.kind+':'+id;
   // Bounded credential count; no unbounded key issuance or hidden eviction.
   const r=await db.batch([stmt(db,`INSERT INTO workbench_rest_credentials(id,owner_id,principal_id,kind,name,digest,projects,scopes,created_at,expires_at,version,preset) SELECT ?,?,?,?,?,?,?,?,?,?,1,? WHERE (SELECT count(*) FROM workbench_rest_credentials WHERE owner_id=?)<200`,id,owner,principal,g.kind,g.name,digest,JSON.stringify(g.projects),JSON.stringify(g.scopes),at,g.expiresAt,g.preset,owner),auditStatement(db,owner,id,'credential.issue','requested',at)]);
   if(r[0].meta.changes!==1)fail('Credential limit reached',409);await restAudit(db,owner,id,'credential.issue','allowed',at);return json({credential:view(await readCredential(db,id)),token},201);
  }
  const match=u.pathname.match(/^\/api\/v1\/access\/credentials\/([0-9a-f]{32})\/(rotate|revoke)$/);
  if(!match||request.method!=='POST')fail('Not found',404);
  const [,id,op]=match,input=await decodeRestJSON(request);if(!exact(input,['version'])||!Number.isSafeInteger(input.version)||input.version<1)fail('Exact credential version required',409);
  const current=await readCredential(db,id);if(!current||current.owner_id!==owner)fail('Credential outside owner scope',403);if(current.version!==input.version||current.revoked_at)fail('Credential changed; refresh',409);
  let token;
  const update=op==='rotate'?stmt(db,'UPDATE workbench_rest_credentials SET digest=?,version=version+1 WHERE id=? AND owner_id=? AND version=? AND revoked_at IS NULL AND expires_at>?',await tokenDigest(token=rawToken(id)),id,owner,input.version,at):stmt(db,'UPDATE workbench_rest_credentials SET revoked_at=?,version=version+1 WHERE id=? AND owner_id=? AND version=? AND revoked_at IS NULL',at,id,owner,input.version);
  const result=await db.batch([update,auditStatement(db,owner,id,'credential.'+op,'requested',at)]);if(result[0].meta.changes!==1)fail('Credential changed or expired; refresh',409);await restAudit(db,owner,id,'credential.'+op,'allowed',at);
  return json({credential:view(await readCredential(db,id)),...(token?{token}:{})});
 }catch(e){if(e instanceof APIError){await restAudit(db,owner,null,action,'denied:'+e.status,at);return json({error:e.message},e.status)}throw e}
}
export async function authenticateRest(request,db,{now=nowISO}={}){
 await ensureRestSchema(db);const bearer=request.headers.get('authorization')||'',match=bearer.match(/^Bearer (.+)$/i),parts=match?.[1]?.match(tokenPattern),at=now();
 const record=parts?await readCredential(db,parts[1]):null;const digest=parts?await tokenDigest(match[1]):null;
 if(!record||!safeEq(record.digest,digest)||record.revoked_at||record.expires_at<=at||record.expires_at===REST_NO_EXPIRY&&!noExpiry(record)||!['legacy',...REST_PRESETS].includes(record.preset)){if(await restRate(db,'unauthenticated',at))await restAudit(db,'unauthenticated',null,'credential.authenticate','denied',at);return null}
 // New presets are authoritative, not client-set scopes; legacy rows preserve
 // their original exact list and source bindings. Keep stable machine reporter ID.
 return {id:record.id,ownerId:record.owner_id,actorId:actorId(record),principalId:record.principal_id,kind:record.kind,name:record.name,reporterLabel:record.preset!=='legacy'&&record.kind==='personal'?'Owner · Personal API Key · '+record.name.slice(0,52):record.name,preset:record.preset,projects:JSON.parse(record.projects),scopes:record.preset==='legacy'?JSON.parse(record.scopes):[...presetScopes(record.preset)],digest:record.digest,version:record.version,expiresAt:record.expires_at};
}
