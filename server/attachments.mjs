import {apiGuardSQL,apiGuardArgs} from './rest-guard.mjs';
import {APIError} from "../core/state.mjs";
import {attachmentScope,normalizeFiles,decodeChunk,validateAttachment,sha256,CHUNK_BYTES,SET_MAX,isRaster} from "../core/attachment-validation.mjs";
import {SqlStore} from "./store.mjs";
const fail=(m,s=400)=>{throw new APIError(m,s)};
const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
const key=/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,159}$/;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const enc=new TextEncoder();
export class AttachmentStore {
 constructor(db,{apiGrant=null}={}){this.db=db;this.state=new SqlStore(db);this.apiGrant=apiGrant;}
 guard(){return this.apiGrant?apiGuardSQL:""}
 guardArgs(){return this.apiGrant?apiGuardArgs(this.apiGrant):[]}
 async sealed(id){return await stmt(this.db,"SELECT record FROM workbench_attachment_records WHERE kind='attachmentSets' AND id=?",id).first()}
 async row(id){if(typeof id!=="string"||!key.test(id))fail("Invalid attachment set ID");const r=await stmt(this.db,"SELECT * FROM workbench_upload_sets WHERE id=?",id).first();if(!r)fail("Attachment set not found",404);return {...r,manifest:JSON.parse(r.manifest)}}
 async status(id){const r=await this.row(id),seal=await this.sealed(id);const verified=await stmt(this.db,"SELECT file_id,dimensions FROM workbench_upload_verified WHERE set_id=?",id).all(),parts=await stmt(this.db,"SELECT file_id,part FROM workbench_upload_chunks WHERE set_id=? ORDER BY file_id,part",id).all();
  return {id:r.id,scope:r.manifest.scope,digest:r.digest,state:seal?"sealed":r.abandoned?"abandoned":"staged",files:r.manifest.files.map((f,n)=>{const v=verified.results.find(v=>v.file_id===f.id);return {...f,verified:!!v,...v?JSON.parse(v.dimensions):{},received:parts.results.filter(p=>p.file_id===f.id).map(p=>p.part),chunks:Math.ceil(f.size/CHUNK_BYTES)}})};
 }
 async prepare(input){
  if(!input||Object.keys(input).some(k=>!["key","scope","files"].includes(k))||typeof input.key!=="string"||!key.test(input.key))fail("Invalid idempotency key");
  const scope=attachmentScope(input.scope),files=normalizeFiles(input.files);
  const before=await this.state.readMutation([["projects",scope.projectId]]);if(!(scope.kind==="capture"&&scope.projectId==="unassigned")&&!before.projects.some(p=>p.id===scope.projectId))fail("Project not found",404);
  const id=crypto.randomUUID(),manifest={scope,files:files.map((f,n)=>({...f,id:id+"-"+n}))},fingerprint={scope,files};
  const digest=await sha256(enc.encode(JSON.stringify(manifest)));
  const existing=await stmt(this.db,"SELECT * FROM workbench_upload_sets WHERE request_key=?",input.key).first();
  if(existing){const m=JSON.parse(existing.manifest);if(!same(fingerprint,{scope:m.scope,files:m.files.map(({id,...f})=>f)}))fail("Upload key reused with changed source or files",409);return this.status(existing.id)}
  // Count only live unsealed staging sets; cap reserved bytes before accepting any chunks.
  const inserted=await stmt(this.db,`INSERT INTO workbench_upload_sets(id,request_key,manifest,digest,created_at)
    SELECT ?,?,?,?,? WHERE (SELECT count(*) FROM workbench_upload_sets u WHERE u.abandoned=0 AND NOT EXISTS(SELECT 1 FROM workbench_attachment_records a WHERE a.kind='attachmentSets' AND a.id=u.id))<20 ${this.guard()}
    ON CONFLICT(request_key) DO NOTHING`,id,input.key,JSON.stringify(manifest),digest,new Date().toISOString(),...this.guardArgs()).run();
  const r=await stmt(this.db,"SELECT * FROM workbench_upload_sets WHERE request_key=?",input.key).first();if(!r)fail("Too many unfinished uploads; cancel an unused staged set",409);
  const m=JSON.parse(r.manifest);if(!same(fingerprint,{scope:m.scope,files:m.files.map(({id,...f})=>f)}))fail("Upload key reused with changed source or files",409);
  return this.status(r.id)
 }
 async chunk(input){
  if(!input||Object.keys(input).some(k=>!["setId","fileId","index","base64"].includes(k)))fail("Invalid chunk request");
  const r=await this.row(input.setId),f=r.manifest.files.find(f=>f.id===input.fileId);if(!f)fail("Attachment not found",404);
  const index=input.index,count=Math.ceil(f.size/CHUNK_BYTES);if(!Number.isSafeInteger(index)||index<0||index>=count)fail("Invalid chunk index");
  decodeChunk(input.base64,Math.min(CHUNK_BYTES,f.size-index*CHUNK_BYTES));
  const old=await stmt(this.db,"SELECT data FROM workbench_upload_chunks WHERE set_id=? AND file_id=? AND part=?",r.id,f.id,index).first();if(old){if(old.data!==input.base64)fail("Chunk bytes are immutable",409);return {accepted:true,duplicate:true}}
  if(r.abandoned||await this.sealed(r.id))fail("Upload not staged",409);
  await stmt(this.db,`INSERT OR IGNORE INTO workbench_upload_chunks(set_id,file_id,part,data) SELECT ?,?,?,?
    WHERE EXISTS(SELECT 1 FROM workbench_upload_sets WHERE id=? AND abandoned=0)
    AND NOT EXISTS(SELECT 1 FROM workbench_upload_verified WHERE set_id=? AND file_id=?)
    AND NOT EXISTS(SELECT 1 FROM workbench_attachment_records WHERE kind='attachmentSets' AND id=?) ${this.guard()}`,r.id,f.id,index,input.base64,r.id,r.id,f.id,r.id,...this.guardArgs()).run();
  const saved=await stmt(this.db,"SELECT data FROM workbench_upload_chunks WHERE set_id=? AND file_id=? AND part=?",r.id,f.id,index).first();if(!saved||saved.data!==input.base64)fail("Chunk rejected or altered",409);return {accepted:true,duplicate:false}
 }
 async assemble(setId,f){
  const count=Math.ceil(f.size/CHUNK_BYTES),bytes=new Uint8Array(f.size),page=16;
  // Keep each D1 result bounded even for a full five MiB verified file.
  for(let start=0;start<count;start+=page){const end=Math.min(start+page,count),rows=(await stmt(this.db,"SELECT part,data FROM workbench_upload_chunks WHERE set_id=? AND file_id=? AND part>=? AND part<? ORDER BY part",setId,f.id,start,end).all()).results;
   if(rows.length!==end-start)fail("Upload incomplete; retry missing chunks",409);
   rows.forEach((r,n)=>{const i=start+n;if(r.part!==i)fail("Upload incomplete",409);bytes.set(decodeChunk(r.data,Math.min(CHUNK_BYTES,f.size-i*CHUNK_BYTES)),i*CHUNK_BYTES)});
  }return bytes
 }
 async finish(input){
  if(!input||Object.keys(input).some(k=>!["setId","fileId"].includes(k)))fail("Invalid finish request");
  const r=await this.row(input.setId),f=r.manifest.files.find(f=>f.id===input.fileId);if(!f)fail("Attachment not found",404);
  if(r.abandoned)fail("Upload abandoned",409);const old=await stmt(this.db,"SELECT dimensions FROM workbench_upload_verified WHERE set_id=? AND file_id=?",r.id,f.id).first();if(old)return {verified:true,duplicate:true,...JSON.parse(old.dimensions)};
  const bytes=await this.assemble(r.id,f),dim=await validateAttachment(f,bytes);
  await stmt(this.db,`INSERT OR IGNORE INTO workbench_upload_verified(set_id,file_id,dimensions) SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM workbench_upload_sets WHERE id=? AND abandoned=0) ${this.guard()}`,r.id,f.id,JSON.stringify(dim),r.id,...this.guardArgs()).run();
  const v=await stmt(this.db,"SELECT dimensions FROM workbench_upload_verified WHERE set_id=? AND file_id=?",r.id,f.id).first();if(!v)fail("Upload abandoned",409);return {verified:true,duplicate:false,...JSON.parse(v.dimensions)}
 }
 async seal(input){
  if(!input||Object.keys(input).some(k=>!["setId","digest"].includes(k)))fail("Invalid seal request");const r=await this.row(input.setId);
  if(input.digest!==r.digest||r.abandoned)fail("Attachment manifest changed or abandoned",409);
  const old=await this.sealed(r.id);if(old)return this.status(r.id);
  const status=await this.status(r.id);if(!status.files.every(f=>f.verified))fail("Verify every file before sealing",409);
  // Seal is a single revision-CAS transaction in the shared authoritative record store.
  // A cancel after this pre-read is fenced by the SQL guard below and cannot erase sealed bytes.
  for(let n=0;n<3;n++){
   const before=await this.state.readMutation([["projects",r.manifest.scope.projectId],["attachmentSets",r.id]]);
   if(before.attachmentSets?.length)return this.status(r.id);
   if(!(r.manifest.scope.kind==="capture"&&r.manifest.scope.projectId==="unassigned")&&!before.projects.some(p=>p.id===r.manifest.scope.projectId))fail("Attachment project unavailable",409);
   const now=new Date().toISOString(),next=structuredClone(before);
   next.artifacts=(next.artifacts||[]).concat(status.files.map(f=>({id:f.id,ownerNamespace:"instance-owner",mime:f.mime,size:f.size,sha256:f.sha256})));
   next.artifactBindings=(next.artifactBindings||[]).concat(status.files.map(f=>({id:f.id,setId:r.id,scope:r.manifest.scope,name:f.name,mime:f.mime,size:f.size,sha256:f.sha256,...isRaster(f.mime)?{width:f.width,height:f.height}:{},verified:true,sealedAt:now})));
   next.attachmentSets=[{id:r.id,scope:r.manifest.scope,digest:r.digest,artifactIds:status.files.map(f=>f.id),sealedAt:now}];next.revision++;
   if(await this.state.commit(before,next,{uploadSetId:r.id,apiGrant:this.apiGrant}))return this.status(r.id);
   if((await this.row(r.id)).abandoned)fail("Attachment set abandoned",409);
  }fail("Workspace changed; retry same seal",409)
 }
 async abandon(input){
  if(!input||Object.keys(input).some(k=>!["setId"].includes(k)))fail("Invalid cancel request");const r=await this.row(input.setId);
  if(await this.sealed(r.id))fail("Sealed attachments are immutable",409);
  await this.db.batch([stmt(this.db,`UPDATE workbench_upload_sets SET abandoned=1 WHERE id=? AND NOT EXISTS(SELECT 1 FROM workbench_attachment_records WHERE kind='attachmentSets' AND id=?)`,r.id,r.id),
  stmt(this.db,"DELETE FROM workbench_upload_chunks WHERE set_id=? AND EXISTS(SELECT 1 FROM workbench_upload_sets WHERE id=? AND abandoned=1)",r.id,r.id),
  stmt(this.db,"DELETE FROM workbench_upload_verified WHERE set_id=? AND EXISTS(SELECT 1 FROM workbench_upload_sets WHERE id=? AND abandoned=1)",r.id,r.id)]);
  if(await this.sealed(r.id))fail("Sealed attachments are immutable",409);return {abandoned:true}
 }
 async readArtifact(id){
  if(typeof id!=="string"||!key.test(id))fail("Invalid artifact ID");
  const row=await stmt(this.db,"SELECT record FROM workbench_attachment_records WHERE kind='artifactBindings' AND id=?",id).first();if(!row)fail("Attachment unavailable",404);
  const f=JSON.parse(row.record);if(!await this.sealed(f.setId)||!f.verified)fail("Attachment unsealed",404);
  const bytes=await this.assemble(f.setId,f);if(await sha256(bytes)!==f.sha256)fail("Attachment integrity mismatch",503);return {meta:f,bytes}
 }
}
export function attachmentResponse(meta,bytes,download=false){
 const inline=isRaster(meta.mime)&&!download;
 // Active documents are download-only, no inline MIME interpretation; UTF-8 filename is encoded.
 const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","Content-Security-Policy":"default-src 'none'; sandbox","Content-Type":inline?meta.mime:"application/octet-stream","Content-Length":String(bytes.length),"Content-Disposition":(inline?"inline":"attachment")+"; filename*=UTF-8''"+encodeURIComponent(meta.name).replace(/['()]/g,c=>"%"+c.charCodeAt(0).toString(16).toUpperCase())};
 return new Response(bytes,{headers});
}
export async function attachmentRoute(store,url,method,read){
 const path=url.pathname,root="/api/attachments";
 const json=obj=>new Response(JSON.stringify(obj),{headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"}});
 const op=path.slice(root.length+1);
 if(method==="POST"&&["prepare","chunk","finish","seal","abandon"].includes(op)){if(url.search)fail("Unsupported attachment query");const input=await read();if(op==="prepare"&&["capture","workshop_message"].includes(input?.scope?.kind))fail("Owner Capture and Workshop attachments are retired; use Request Issue or exact agent note evidence",410);return json(await store[op](input))}
 if(method==="GET"&&/^sets\/[a-zA-Z0-9._:-]+$/.test(op)&&!url.search)return json(await store.status(op.slice(5)));
 if(method==="GET"&&/^files\/[a-zA-Z0-9._:-]+$/.test(op)&&(!url.search||url.search==="?download=1")){const f=await store.readArtifact(op.slice(6));return attachmentResponse(f.meta,f.bytes,url.search==="?download=1")}
 fail("Attachment route not found",404)
}
