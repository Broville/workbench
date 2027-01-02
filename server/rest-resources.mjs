import {requireAgentNoteScope,validNoteScope,sameNoteScope} from "../core/agent-notes.mjs";
import {skillVersionSignal} from "../core/skill-version.mjs";
// Versioned, resource-scoped machine interface. No owner action passthrough.
import {APIError,applyAction} from '../core/state.mjs';
import {applyReport} from '../core/report.mjs';
import {SqlStore,actionSelectors,reportSelectors} from './store.mjs';
import {AttachmentStore,attachmentResponse} from './attachments.mjs';
import {workflowRead,workflowIntake,workflowReport,restIntakeSourceId} from './rest-workflow.mjs';
import {workflowActive,workflowChanges,workflowRecord} from './rest-workflow-context.mjs';
import {authenticateRest,ensureRestSchema,restAudit,projectBinding,tokenDigest,decodeRestJSON,restRate} from './rest-identity.mjs';
const stmt=(db,sql,...a)=>db.prepare(sql).bind(...a);
const fail=(message,status=400)=>{throw new APIError(message,status)};
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).every(k=>keys.includes(k));
const validId=x=>typeof x==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,159}$/.test(x);
const json=(v,status=200,extra={})=>new Response(JSON.stringify(v),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',...extra}});
const mapping={issues:['issues'],workstreams:['workstreams'],reviews:['reviews','pmReviews','questions'],notes:['captures'],attachments:['artifactBindings'],activity:['events']};
const fields={projects:['id','name','description','status','identity','sourceUrl','updatedAt'],issues:['id','projectId','title','body','status','draftRevision','queued','external','pm','createdAt','updatedAt','closedAt'],workstreams:['id','projectId','title','status','nextStep','evidenceUrl','updatedAt','reporterId'],reviews:['id','projectId','kind','title','description','status','revision','candidate','decision','options','createdAt','updatedAt'],pmReviews:['id','projectId','issueId','title','status','revision','candidate','decision','source','checks','createdAt'],questions:['id','projectId','title','status','scope','resolution','createdAt'],captures:['id','projectId','text','channel','artifactIds','createdAt','updatedAt','noteRevision','noteStatus','reporterId','reporterLabel','scope','noteArchivedAt','noteArchiveReason'],artifactBindings:['id','setId','scope','name','mime','size','sha256','width','height','verified','sealedAt'],events:['id','projectId','type','summary','createdAt','evidenceUrl','observedAt','reporterId','reporterLabel','entityId','status']};
const projectFields=p=>projected('projects',p);
function projected(kind,r){return Object.fromEntries(fields[kind].filter(k=>r[k]!==undefined).map(k=>[k,r[k]]))}
const scope=(grant,required)=>{if(!grant.scopes.includes(required))fail('Resource or action outside credential scope',403)};
const projectAllowed=(grant,p)=>grant.preset==='read_only'||grant.preset==='full_agent'||grant.preset==='legacy'&&grant.projects.some(x=>x.id===p.id&&x.key===projectBinding(p));
const nowISO=()=>new Date().toISOString();
const cursorEncode=v=>btoa(JSON.stringify(v)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
function pagination(url,context,revision){
 const q=url.searchParams;if([...q.keys()].some(k=>!['limit','cursor'].includes(k))||q.getAll('limit').length>1||q.getAll('cursor').length>1)fail('Unsupported pagination query');
 const raw=q.get('limit')??'50';if(!/^[1-9][0-9]?$|^100$/.test(raw))fail('Limit must be 1–100');const limit=Number(raw);
 let after=null;const c=q.get('cursor');if(c!==null){if(!/^[a-zA-Z0-9_-]{1,800}$/.test(c))fail('Invalid cursor');try{after=JSON.parse(atob(c.replace(/-/g,'+').replace(/_/g,'/')))}catch{fail('Invalid cursor')}if(!Array.isArray(after)||after.length!==4||after[0]!==context||!Number.isSafeInteger(after[1])||typeof after[2]!=='string'||typeof after[3]!=='string')fail('Invalid cursor');if(after[1]!==revision)fail('Workspace changed; restart pagination',409)}
 return {limit,after};
}
function paginate(rows,url,context,revision){
 const {limit,after}=pagination(url,context,revision);const cmp=(a,b)=>a<b?-1:a>b?1:0;
 rows.sort((a,b)=>cmp(a.kind,b.kind)||cmp(a.record.id,b.record.id));const filtered=after?rows.filter(x=>cmp(x.kind,after[2])>0||x.kind===after[2]&&cmp(x.record.id,after[3])>0):rows,selected=filtered.slice(0,limit),last=selected.at(-1);
 return {revision,items:selected.map(x=>projected(x.kind,x.record)),nextCursor:filtered.length>limit?cursorEncode([context,revision,last.kind,last.record.id]):null};
}
const stateRevision=s=>s.revision;
const validKey=req=>{const k=req.headers.get('idempotency-key');if(!validId(k)||k.length>100)fail('Idempotency-Key is required');return k};
function matchRevision(req){const m=(req.headers.get('if-match')||'').match(/^"(0|[1-9]\d{0,14})"$/);if(!m)fail('Exact workspace revision If-Match required',428);return Number(m[1])}
const guardFor=(g,project,at)=>({id:g.id,digest:g.digest,version:g.version,projectId:project.id,projectKey:projectBinding(project),at});
// Same exact credential revision and source identity fenced at commit. A concurrent
// rotation/revocation or project rebind cannot ride an earlier authentication.
async function currentCredential(db,g,at){const v=await stmt(db,'UPDATE workbench_rest_credentials SET last_used_at=? WHERE id=? AND digest=? AND version=? AND revoked_at IS NULL AND expires_at>?',at,g.id,g.digest,g.version,at).run();return v.meta.changes===1}
async function readScopedRows(db,store,projectId,kinds,url,context,revision){
 await store.migrate();const ids=kinds.map(()=>'?').join(','),{limit,after}=pagination(url,context,revision);
 const [m,r]=await db.batch([stmt(db,'SELECT revision,legacy_revision,(SELECT revision FROM workbench_state WHERE id=1) current_legacy_revision FROM workbench_meta WHERE id=1'),stmt(db,`SELECT kind,id,record FROM workbench_all_records_v7 WHERE kind IN (${ids}) AND (json_extract(record,'$.projectId')=? OR (kind='artifactBindings' AND json_extract(record,'$.scope.projectId')=?)) AND NOT(kind='captures' AND COALESCE(json_extract(record,'$.noteStatus'),'active')='deleted') AND NOT(kind='issues' AND COALESCE(json_extract(record,'$.status'),'')='purged') AND (? IS NULL OR kind>? OR (kind=? AND id>?)) ORDER BY kind,id LIMIT ?`,...kinds,projectId,projectId,after?.[2]??null,after?.[2]??'',after?.[2]??'',after?.[3]??'',limit+1)]);
 const meta=m.results[0];if(!meta||meta.legacy_revision!==meta.current_legacy_revision)fail('Workspace revision unavailable',503);if(meta.revision!==revision)fail('Workspace changed; retry',409);
 return {revision,rows:r.results.map(x=>({kind:x.kind,record:JSON.parse(x.record)}))};
}
async function projectState(store,id){return store.readMutation([['projects',id]])}
async function noteWrite(request,db,store,g,p,at){
 scope(g,'notes:write');const input=await decodeRestJSON(request),key=validKey(request);
 if(g.preset!=='full_agent')fail('Full Agent Access required for exact agent notes',403);
 if(!exact(input,['text','artifactIds','scope'])||!validNoteScope(input.scope)||typeof input.text!=='string'||input.text.length>4000||!input.text.trim()&&!input.artifactIds?.length||input.artifactIds!==undefined&&(!Array.isArray(input.artifactIds)||input.artifactIds.length>12||input.artifactIds.some(x=>!validId(x))))fail('Invalid note');
 const sourceId='rest:'+await tokenDigest(JSON.stringify([g.principalId,p.id,key])),bodyDigest=await tokenDigest(JSON.stringify([input.text,input.artifactIds??[],input.scope]));
 const action={type:'capture.create',payload:{projectId:p.id,sourceId,channel:'workbench',text:input.text,artifactIds:input.artifactIds??[]}};
 const before=await store.readMutation([...actionSelectors(action),["projectPipeline",p.id],["projectNotes",p.id]]),project=before.projects.find(x=>x.id===p.id);if(!project||!projectAllowed(g,project)||projectBinding(project)!==projectBinding(p))fail('Project binding changed',403);
 const prior=before.captures.find(x=>x.id==='note:'+sourceId);
 if(prior){if(prior.reporterId!==g.principalId||prior.restDigest!==bodyDigest||prior.noteStatus==='deleted'||!sameNoteScope(prior.scope,input.scope))fail('Idempotency key reused with changed note or unavailable result',409);if(prior.noteStatus!=='active')return {value:{revision:before.revision,note:{id:prior.id,noteStatus:prior.noteStatus,scope:prior.scope}},status:200};requireAgentNoteScope(before,project,input.scope,g.principalId,at);return {value:{revision:before.revision,note:projected('captures',prior)},status:200}}
 const noteScope=requireAgentNoteScope(before,project,input.scope,g.principalId,at);
 if(before.captures.filter(n=>n.projectId===p.id&&n.noteStatus==='active'&&sameNoteScope(n.scope,noteScope)).length>=64)fail('Active scoped note limit reached',409);
 if(matchRevision(request)!==before.revision)fail('Workspace changed',409);
 for(const aid of input.artifactIds??[]){const a=before.artifactBindings?.find(x=>x.id===aid);if(!a||a.scope.projectId!==p.id||a.scope.kind!=='capture'||a.scope.sourceId!==sourceId)fail('Attachment outside exact REST note source',403)}
 const next=applyAction(before,{...action,revision:before.revision}),note=next.captures.find(x=>x.id==='note:'+sourceId);note.reporterId=g.principalId;note.reporterLabel=g.reporterLabel;note.restDigest=bodyDigest;note.channel='api';note.scope=noteScope;
 const event=next.events.at(-1);event.reporterId=g.principalId;event.reporterLabel=g.reporterLabel;event.type='api.note.create';event.summary='API account saved an exact issue or batch note';event.noteScope=noteScope;
 if(!await store.commit(before,next,{apiGrant:guardFor(g,project,nowISO())}))fail('Workspace or credential changed; retry same key',409);
 return {value:{revision:next.revision,note:projected('captures',note)},status:201};
}
async function noteRead(request,db,store,g,p,at){
 scope(g,'notes:read');const url=new URL(request.url),q=url.searchParams;
 if([...q.keys()].some(k=>!['limit','cursor','issueId','externalId','batchId','members','history'].includes(k))||new Set(q.keys()).size!==[...q.keys()].length)fail('Unsupported note query');
 const history=q.get('history')==='1';if(q.has('history')&&!history)fail('Invalid history selection');
 let requested;if(q.has('issueId')&&!q.has('batchId')&&!q.has('members'))requested={kind:'issue',issueId:q.get('issueId'),externalId:q.get('externalId')};
 else if(q.has('batchId')&&!q.has('issueId')&&!q.has('externalId')){let members;try{members=JSON.parse(q.get('members'))}catch{fail('Exact batch members required')}requested={kind:'batch',batchId:q.get('batchId'),members};}
 if(!validNoteScope(requested))fail('Exact note scope is required');
 const state=await store.readMutation([['projects',p.id],['projectPipeline',p.id]]),project=state.projects.find(x=>x.id===p.id);
 if(!project||projectBinding(project)!==projectBinding(p))fail('Note project binding changed',403);
 if(!history&&g.preset!=='full_agent')fail('Active notes require the exact agent worker',403);
 requested=requireAgentNoteScope(state,project,requested,g.principalId,at,{historical:history});
 const page=new URL(url);for(const k of ['issueId','externalId','batchId','members','history'])page.searchParams.delete(k);
 const context=g.id+':'+p.id+':notes:'+await tokenDigest(JSON.stringify([requested,history]));const {limit,after}=pagination(page,context,state.revision);
 // Match exact scope and reporter before decoding any note bytes. An explicit
 // historical audit is still project/issue/batch scoped, never a routine list.
 const sqlScope=requested.kind==='issue'?"json_extract(record,'$.scope.kind')='issue' AND json_extract(record,'$.scope.issueId')=? AND json_extract(record,'$.scope.externalId')=?":"json_extract(record,'$.scope.kind')='batch' AND json_extract(record,'$.scope.batchId')=? AND json_extract(record,'$.scope.members')=?";
 const bindings=requested.kind==='issue'?[requested.issueId,requested.externalId]:[requested.batchId,JSON.stringify(requested.members)];
 const [meta,rows]=await db.batch([stmt(db,'SELECT revision FROM workbench_meta WHERE id=1'),stmt(db,`SELECT kind,id,record FROM workbench_records WHERE kind='captures' AND json_extract(record,'$.projectId')=? AND ${sqlScope} AND json_extract(record,'$.noteStatus')=? AND ( ?=1 OR json_extract(record,'$.reporterId')=? ) AND (? IS NULL OR id>?) ORDER BY id LIMIT ?`,p.id,...bindings,history?'archived':'active',history?1:0,g.principalId,after?.[3]??null,after?.[3]??'',limit+1)]);
 if(meta.results[0]?.revision!==state.revision)fail('Workspace changed; retry',409);
 return paginate(rows.results.map(x=>({kind:x.kind,record:JSON.parse(x.record)})),page,context,state.revision);
}
async function reportWrite(request,db,store,g,p,at){
 scope(g,'reports:write');const input=await decodeRestJSON(request),key=validKey(request);
 // Only attributed event observations. Generic pipeline reports can reserve
 // provider writes or manage worker/PM state and are deliberately unavailable.
 if(!exact(input,['type','summary','evidenceUrl'])||input.type!=='event')fail('Only scoped event observations are available through REST',403);
 const reportId='rest:'+await tokenDigest(JSON.stringify([g.principalId,p.id,key])),digest=await tokenDigest(JSON.stringify([input.type,input.summary,input.evidenceUrl??'']));
 const report={type:'event',reportId,projectId:p.id,observedAt:at,summary:input.summary,evidenceUrl:input.evidenceUrl??''},grant={id:g.principalId,label:g.reporterLabel,projects:[p.id],types:['event'],workstreams:[]};
 const before=await store.readMutation(reportSelectors(report,grant)),project=before.projects.find(x=>x.id===p.id);if(!project||!projectAllowed(g,project)||projectBinding(project)!==projectBinding(p))fail('Project binding changed',403);
 const prior=before.reportReceipts?.find(x=>x.reporterId===g.principalId&&x.reportId===reportId);
 if(prior){if(prior.restDigest!==digest)fail('Idempotency key reused with changed report',409);return {value:{accepted:true,duplicate:true,reportId},status:200}}
 const applied=await applyReport(before,report,grant),receipt=applied.state.reportReceipts.find(x=>x.reporterId===g.principalId&&x.reportId===reportId);receipt.restDigest=digest;
 if(!await store.commit(before,applied.state,{apiGrant:guardFor(g,project,nowISO())}))fail('Workspace or credential changed; retry same key',409);
 return {value:applied.receipt,status:201};
}

async function attachmentWrite(request,db,g,p,op,at){
 scope(g,'attachments:write');const input=await decodeRestJSON(request);const guard=guardFor(g,p,at),a=new AttachmentStore(db,{apiGrant:guard});
 const prefix='rest:'+g.id+':';
 const evidenceKinds=['request','review','pm_showcase','guide_capture','issue_draft','capture'];
 if(op==='prepare'){
  if(g.preset==='full_agent'&&input?.scope!==undefined){
   if(input.scope?.kind==='capture')fail('Use the exact issue-scoped noteKey and noteScope attachment path',403);
   if(!exact(input,['scope','key','files','intakeKey'])||!validId(input.key)||!Array.isArray(input.files)||!exact(input.scope,['projectId','kind','sourceId'])||input.scope.projectId!==p.id||!evidenceKinds.includes(input.scope.kind))fail('Exact scoped evidence manifest required');
   let scope=input.scope;
   if(scope.kind==='request'){if(!validId(input.intakeKey)||input.intakeKey.length>100||scope.sourceId!==undefined)fail('Exact intake key required for request evidence');scope={...scope,sourceId:await restIntakeSourceId(g,p,input.intakeKey)}}
   else if(input.intakeKey!==undefined||!validId(scope.sourceId))fail('Exact attachment source required');
   return a.prepare({key:prefix+await tokenDigest(JSON.stringify([p.id,input.key])),scope,files:input.files});
  }
  if(g.preset!=='full_agent'||!exact(input,['noteKey','noteScope','files'])||!validNoteScope(input.noteScope)||!validId(input.noteKey)||input.noteKey.length>100||!Array.isArray(input.files))fail('Exact note key, scope and file manifests required');
  const state=await new SqlStore(db).readMutation([['projects',p.id],['projectPipeline',p.id]]);requireAgentNoteScope(state,state.projects.find(x=>x.id===p.id),input.noteScope,g.principalId,at);
  const sourceId='rest:'+await tokenDigest(JSON.stringify([g.principalId,p.id,input.noteKey]));
  const key=prefix+await tokenDigest(JSON.stringify([p.id,input.noteKey]));
  const result=await a.prepare({key,scope:{projectId:p.id,kind:'capture',sourceId},files:input.files});return result;
 }
 if(!['chunk','finish','seal',...(g.preset==='full_agent'?['abandon']:[])].includes(op)||!validId(input?.setId))fail('Unknown attachment operation',404);
 const row=await a.row(input.setId);if(!row.request_key.startsWith(prefix)||row.manifest.scope.projectId!==p.id||(g.preset==='full_agent'?!evidenceKinds.includes(row.manifest.scope.kind):row.manifest.scope.kind!=='capture'))fail('Attachment upload outside account scope',403);
 return a[op](input);
}
export const isRestResource=pathname=>pathname.startsWith('/api/v1/')&&!pathname.startsWith('/api/v1/access');
export async function restResource(request,db,{enabled,store=new SqlStore(db),now=nowISO,coordinationReader}={}){
 if(!enabled)return json({error:'Not found'},404);
 const url=new URL(request.url),at=now();await ensureRestSchema(db);
 if(request.headers.get('origin')||request.headers.get('sec-fetch-site')==='cross-site'||request.headers.get('cookie')){if(await restRate(db,'unauthenticated',at,120))await restAudit(db,'unauthenticated',null,'resource.request','denied',at);return json({error:'Machine requests must be independent of browser sessions'},403)}
 const g=await authenticateRest(request,db,{now:()=>at});if(!g){return json({error:'REST bearer authentication required'},401)}
 if(!await restRate(db,g.id,at,120))return json({error:'Rate limit exceeded'},429,{'Retry-After':String(60-Math.floor(Date.parse(at)/1000)%60)});
 let action='resource.request';
 try{
  const segments=url.pathname.split('/').slice(3);if(segments.some(x=>!validId(x)))fail('Invalid resource',404);
  if(segments.length===1&&segments[0]==='skill-version'&&request.method==='GET'){scope(g,'projects:read');if(url.search)fail('Unsupported query');if(!await currentCredential(db,g,at))fail('Credential no longer active',401);return json(skillVersionSignal())}
  if(segments[0]!=='projects')fail('Unknown REST resource',404);
  if(!await currentCredential(db,g,at))fail('Credential no longer active',401);
  if(segments.length===1&&request.method==='GET'){
   scope(g,'projects:read');action='projects.list';const selectors=g.projects.map(x=>['projects',x.id]),s=g.preset==='legacy'?await store.readMutation(selectors):await store.readWorkspace(),ps=s.projects.filter(p=>projectAllowed(g,p));
   const out=paginate(ps.map(record=>({kind:'projects',record})),url,g.id+':projects',stateRevision(s));if(!await currentCredential(db,g,now()))fail('Credential no longer active',401);await restAudit(db,g.actorId,g.id,action,'allowed',at);return json(out);
  }
  if(segments.length<2)fail('Not found',404);
  const id=segments[1],state=await projectState(store,id),p=state.projects.find(x=>x.id===id);if(!p||!projectAllowed(g,p))fail('Project outside credential scope',403);
  const resource=segments[2];
  if(request.method!=='GET'&&g.preset==='full_agent'&&(p.status==='shelved'||p.shelfRequested&&!(resource==='workflow'&&segments.length===4&&segments[3]==='reports')))fail('Project is shelved or pending suspension',403);
  if(resource==='workflow'){
   if(request.method==='GET'&&(segments.length===4&&['active','changes'].includes(segments[3])||segments.length===6&&segments[3]==='records')){
    const op=segments[3];action='workflow.'+op;if(op==='active'&&url.search)fail('Unsupported query');
    const value=op==='active'?await workflowActive(store,g,p,at):op==='changes'?await workflowChanges(store,g,p,at,url):await workflowRecord(store,g,p,segments[4],segments[5],url);
    if(!await currentCredential(db,g,now()))fail('Credential no longer active',401);await restAudit(db,g.actorId,g.id,action,'allowed',at);return json(value);
   }
   if(url.search)fail('Unsupported query');
   if(segments.length===3&&request.method==='GET'){action='workflow.get';const value=await workflowRead(store,g,p);if(!await currentCredential(db,g,now()))fail('Credential no longer active',401);await restAudit(db,g.actorId,g.id,action,'allowed',at);return json(value)}
   if(segments.length===4&&request.method==='POST'&&['intakes','reports'].includes(segments[3])){
    action='workflow.'+segments[3];const result=segments[3]==='intakes'?await workflowIntake(request,store,g,p):await workflowReport(request,store,g,p,{coordinationReader});
    if(!await currentCredential(db,g,now()))fail('Credential no longer active',401);await restAudit(db,g.actorId,g.id,action,'allowed',at);return json(result.value,result.status);
   }fail('Unknown workflow operation',404);
  }
  if(segments.length===5&&resource==='attachments'&&segments[3]==='sets'&&request.method==='GET'){
   if(g.preset!=='full_agent'||url.search)fail('Full Agent Access required',403);action='attachments.status';
   const a=new AttachmentStore(db),row=await a.row(segments[4]);if(!row.request_key.startsWith('rest:'+g.id+':')||row.manifest.scope.projectId!==p.id)fail('Attachment upload outside account scope',403);
   const result=await a.status(row.id);if(!await currentCredential(db,g,now()))fail('Credential no longer active',401);await restAudit(db,g.actorId,g.id,action,'allowed',at);return json(result);
  }
  if(segments.length===2&&request.method==='GET'){scope(g,'projects:read');if(url.search)fail('Unsupported query');action='projects.get';if(!await currentCredential(db,g,now()))fail('Credential no longer active',401);await restAudit(db,g.actorId,g.id,action,'allowed',at);return json({revision:state.revision,project:projectFields(p)})}
  if(segments.length===3&&request.method==='GET'&&['queues','settings'].includes(resource)){scope(g,resource+':read');if(url.search)fail('Unsupported query');action=resource+'.get';const q=p.queueControl??{};const value=resource==='queues'?{activeIssueId:q.activeIssueId??null,activeBatch:q.activeBatch??null,revision:q.revision??0,autoImplementation:q.autoImplementation===true,autoOrder:q.autoOrder===true,autoBatch:q.autoBatch!==false}:{ciPolicy:p.ciPolicy??null,automation:{autoImplementation:q.autoImplementation===true,autoOrder:q.autoOrder===true,autoBatch:q.autoBatch!==false}};if(!await currentCredential(db,g,now()))fail('Credential no longer active',401);await restAudit(db,g.actorId,g.id,action,'allowed',at);return json({revision:state.revision,[resource]:value})}
  if(segments.length===3&&request.method==='GET'&&resource==='notes'){action='notes.list';const result=await noteRead(request,db,store,g,p,at);if(!await currentCredential(db,g,now()))fail('Credential no longer active',401);await restAudit(db,g.actorId,g.id,action,'allowed',at);return json(result)}
  if(segments.length===3&&request.method==='GET'&&mapping[resource]){scope(g,resource+':read');action=resource+'.list';const r=await readScopedRows(db,store,id,mapping[resource],url,g.id+':'+id+':'+resource,state.revision);if(r.revision!==state.revision)fail('Workspace changed; retry',409);const value=paginate(r.rows,url,g.id+':'+id+':'+resource,r.revision);if(!await currentCredential(db,g,now()))fail('Credential no longer active',401);await restAudit(db,g.actorId,g.id,action,'allowed',at);return json(value)}
  if(segments.length===5&&resource==='attachments'&&segments[3]==='files'&&request.method==='GET'){scope(g,'attachments:read');if(url.search)fail('Unsupported query');action='attachments.read';const row=await stmt(db,"SELECT record FROM workbench_attachment_records WHERE kind='artifactBindings' AND id=? AND json_extract(record,'$.scope.projectId')=?",segments[4],id).first();if(!row)fail('Attachment outside project scope',403);const file=await new AttachmentStore(db).readArtifact(segments[4]);if(file.meta.scope.projectId!==id||!await currentCredential(db,g,now()))fail('Attachment or credential scope changed',403);await restAudit(db,g.actorId,g.id,action,'allowed',at);return attachmentResponse(file.meta,file.bytes,true)}
  if(segments.length===4&&resource==='attachments'&&request.method==='POST'){action='attachments.'+segments[3];const result=await attachmentWrite(request,db,g,p,segments[3],at);if(!await currentCredential(db,g,now()))fail('Credential changed',401);await restAudit(db,g.actorId,g.id,action,'allowed',at);return json(result)}
  if(segments.length===3&&resource==='notes'&&request.method==='POST'){action='notes.create';const result=await noteWrite(request,db,store,g,p,at);await restAudit(db,g.actorId,g.id,action,'allowed',at);return json(result.value,result.status)}
  if(segments.length===3&&resource==='reports'&&request.method==='POST'){action='reports.event';const result=await reportWrite(request,db,store,g,p,at);await restAudit(db,g.actorId,g.id,action,'allowed',at);return json(result.value,result.status)}
  fail('REST operation unavailable; owner-only actions use the human interface',404);
 }catch(e){if(e instanceof APIError){await restAudit(db,g.actorId,g.id,action,'denied',at);const detail=e.details?.reason?.startsWith('github_')?Object.fromEntries(['reason','retryAt','retryable','ownerInputRequired'].filter(k=>e.details[k]!==undefined).map(k=>[k,e.details[k]])):{};return json({error:e.message,...detail},e.status)}throw e}
}
