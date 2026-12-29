// Phase 7 dry-run only. No live importer, dispatch adapter, provider client, production write,
// or external credential access. Synthetic source receipts and append-only shadow mappings.
import {APIError} from "./state.mjs";
import {digest} from "./field-guide.mjs";
import {validateAttachment,sha256} from "./attachment-validation.mjs";
const kinds={
 projects:"projects",issues:"issues",pullRequests:"issues.external",tasks:"projects.worker",workstreams:"workstreams",
 intakes:"intakes",approvals:"pmReviews.decision / issues.approval",decisions:"reviews.decision",grades:"reviews.ratings",
 attachments:"artifactBindings / artifacts",manifests:"attachmentSets",queues:"projects.queueControl",
 automation:"projects.adapter / queueControl",attempts:"issues.materialization",receipts:"reportReceipts / issues.external.receipt",
 guides:"guideRecords",captures:"captures",events:"events",questions:"questions",visualOptions:"visualOptions"
};
export const shadowMapping=Object.freeze(kinds);
const fail=(s,c=400)=>{throw new APIError(s,c)};
const safeId=v=>typeof v==="string"&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(v);
const validSha=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const sourceIdentity=(x)=>x.provider+":"+x.externalId;
const keyFor=(kind,id)=>kind+":"+id;
const empty=owner=>({schemaVersion:1,syntheticOnly:true,ownerNamespace:owner,records:[],businessActions:[],quarantine:[]});
const historicalKinds=new Set(["approvals","decisions","grades","attempts","receipts","tasks","queues","automation","questions"]);
const actionKinds=new Set(["create_issue","merge_pr","publish_release","dispatch_worker"]);
function safeFixture(source){
 if(source?.schemaVersion!==1||source.syntheticOnly!==true||source.ownerNamespace!=="fictional-owner"||source.sourceInstance!=="fictional-project-workbench"||!Array.isArray(source.records)||source.records.length>1000)fail("Only explicitly fictional dry-run manifests are supported; no real import");
 for(const row of source.records){
   if(!row||Object.keys(row).some(k=>!["kind","id","projectId","payload","sourceRef"].includes(k))||!Object.hasOwn(kinds,row.kind)||!safeId(row.id)||!safeId(row.projectId)||!safeId(row.sourceRef)||!row.payload||typeof row.payload!=="object"||Array.isArray(row.payload)||JSON.stringify(row.payload).length>24000)fail("Invalid bounded fictional record");
   if(/"(?:token|password|secret|credential|authorizationHeader|privateKey)"\s*:/i.test(JSON.stringify(row.payload)))fail("Credential fields are prohibited in dry-run");
 }
}
const quarantine=(shadow,kind,id,reason,sourceDigest)=>{const k=kind+":"+id+":"+sourceDigest;if(!shadow.quarantine.some(q=>q.key===k))shadow.quarantine.push({key:k,kind,id,sourceDigest,status:"verification_pending",reason,actionable:false});};
const actionKey=p=>p.projectId+":"+p.businessAction+":"+p.businessActionId;
async function recordBusiness(shadow,p,sourceDigest,provenance){
 if(!actionKinds.has(p.businessAction)||!safeId(p.businessActionId)||!safeId(p.projectId)||p.outcome!=="completed"||!safeId(p.providerReceiptId)){quarantine(shadow,"receipts",p.businessActionId??"unknown","Ambiguous business-action identity or outcome",sourceDigest);return;}
 const key=actionKey(p),observed={key,projectId:p.projectId,businessAction:p.businessAction,businessActionId:p.businessActionId,providerReceiptId:p.providerReceiptId,outcome:"completed",historical:true,actionable:false,executionPermit:false};
 const transportKey=p.channel&&p.deliveryId?p.channel+":"+p.deliveryId:provenance;
 const existing=shadow.businessActions.find(r=>r.key===key);
 if(existing){if(existing.providerReceiptId!==p.providerReceiptId){quarantine(shadow,"receipts",p.businessActionId,"Conflicting receipt for same immutable business action",sourceDigest);return;}if(!existing.sources.some(x=>x.transportKey===transportKey||x.sourceDigest===sourceDigest))existing.sources.push({sourceDigest,provenance,transportKey});return;}
 shadow.businessActions.push({...observed,sources:[{sourceDigest,provenance,transportKey}]});
}
export async function shadowImport(source,prior=null){
 safeFixture(source);const shadow=prior?structuredClone(prior):empty(source.ownerNamespace);
 if(shadow.schemaVersion!==1||shadow.syntheticOnly!==true||shadow.ownerNamespace!==source.ownerNamespace||!Array.isArray(shadow.records)||!Array.isArray(shadow.businessActions)||!Array.isArray(shadow.quarantine))fail("Owner-private shadow mismatch",403);
 const projectIds=new Set();
 for(const x of shadow.records.filter(r=>r.kind==="projects"))projectIds.add(x.sourceId);
 const ordered=[...source.records].sort((a,b)=>({projects:0,attachments:1,manifests:3}[a.kind]??2)-({projects:0,attachments:1,manifests:3}[b.kind]??2));
 for(const row of ordered){
   const sourceDigest=await digest(row),recordKey=keyFor(row.kind,row.id),existing=shadow.records.find(r=>r.key===recordKey);
   if(existing){if(existing.sourceDigest!==sourceDigest)quarantine(shadow,row.kind,row.id,"Stable source ID has incompatible content; preserved original",sourceDigest);continue;}
   if(row.kind!=="projects"&&!projectIds.has(row.projectId)){quarantine(shadow,row.kind,row.id,"Project identity not independently mapped",sourceDigest);continue;}
   const p=row.payload;
   if(row.kind==="projects"&&(!safeId(p.provider)||!safeId(p.externalId)||row.projectId!==row.id)){quarantine(shadow,row.kind,row.id,"Provider-native project identity ambiguous",sourceDigest);continue;}
   if(row.kind==="projects"&&shadow.records.some(r=>r.kind==="projects"&&sourceIdentity(r.payload)===sourceIdentity(p)&&r.sourceId!==row.id)){quarantine(shadow,row.kind,row.id,"Duplicate provider-native project identity",sourceDigest);continue;}
   if(row.kind==="attachments"){try{if(!validSha(p.sha256)||!Number.isSafeInteger(p.bytes)||p.bytes<1||p.verified!==true||p.ownerNamespace!==source.ownerNamespace||typeof p.sampleBytesBase64!=="string"||p.sampleBytesBase64.length>23000)throw Error();const data=Uint8Array.from(atob(p.sampleBytesBase64),c=>c.charCodeAt(0));if(data.length!==p.bytes||await sha256(data)!==p.sha256)throw Error();await validateAttachment({name:"Fictional.jpeg",mime:p.mime,size:p.bytes,sha256:p.sha256},data);}catch{quarantine(shadow,row.kind,row.id,"Artifact bytes/hash/owner scope unverified",sourceDigest);continue;}}
   if(row.kind==="manifests"){const attached=Array.isArray(p.attachmentIds)?p.attachmentIds.map(x=>shadow.records.find(r=>r.kind==="attachments"&&r.sourceId===x&&r.projectId===row.projectId)):[];if(!validSha(p.manifestDigest)||!attached.length||attached.some(x=>!x)||await digest({projectId:row.projectId,ownerNamespace:source.ownerNamespace,attachments:attached.map(x=>({id:x.sourceId,sha256:x.payload.sha256,bytes:x.payload.bytes,mime:x.payload.mime}))})!==p.manifestDigest){quarantine(shadow,row.kind,row.id,"Manifest attachment scope or digest incomplete",sourceDigest);continue;}}
   const historical=historicalKinds.has(row.kind)||p.status==="closed"||p.status==="completed";
   const actionable=false; // Imported source material is never new authority, even pending/unknown records.
   const unresolved=p.ambiguous===true||p.status==="pending"||p.status==="paused"&&!p.supersededBy;
   if(unresolved)quarantine(shadow,row.kind,row.id,"Imported record requires separate current authority/provenance verification",sourceDigest);
   const disposition=unresolved?"verification_pending":historical?"historical":"shadow_only";
   shadow.records.push({key:recordKey,sourceId:row.id,sourceRef:row.sourceRef,sourceDigest,kind:row.kind,target:kinds[row.kind],projectId:row.projectId,ownerNamespace:shadow.ownerNamespace,disposition,actionable,executionPermit:false,payload:structuredClone(p)});
   if(row.kind==="projects")projectIds.add(row.id);
   if(row.kind==="receipts"&&p.businessAction)await recordBusiness(shadow,{...p,projectId:row.projectId},sourceDigest,row.sourceRef);
 }
 shadow.records.sort((a,b)=>a.key.localeCompare(b.key));shadow.businessActions.sort((a,b)=>a.key.localeCompare(b.key));shadow.quarantine.sort((a,b)=>a.key.localeCompare(b.key));
 return {shadow,digest:await digest(shadow),mapping:structuredClone(kinds),counts:{records:shadow.records.length,actions:shadow.businessActions.length,quarantine:shadow.quarantine.length,actionable:0,dispatches:0,providerWrites:0},liveImportAuthorized:false};
}
export async function shadowReplay(shadow,receipt){
 if(shadow.syntheticOnly!==true||shadow.ownerNamespace!=="fictional-owner"||receipt.syntheticOnly!==true||!safeId(receipt.deliveryId)||!safeId(receipt.projectId)||!["webhook","poll"].includes(receipt.channel)||!shadow.records.some(r=>r.kind==="projects"&&r.sourceId===receipt.projectId))fail("Invalid synthetic replay scope");
 const out=structuredClone(shadow),d=await digest(receipt);await recordBusiness(out,receipt,d,receipt.channel+":"+receipt.deliveryId);return {shadow:out,digest:await digest(out),executionPermit:false,providerWrites:0};
}
export async function backupShadow(shadow){if(shadow.syntheticOnly!==true||shadow.ownerNamespace!=="fictional-owner")fail("Invalid synthetic backup scope");return {schemaVersion:1,ownerNamespace:shadow.ownerNamespace,digest:await digest(shadow),snapshot:structuredClone(shadow)};}
export async function restoreShadow(backup,expectedCurrent,actualCurrent){
 if(backup?.schemaVersion!==1||backup.ownerNamespace!=="fictional-owner"||backup.snapshot?.ownerNamespace!==backup.ownerNamespace||backup.snapshot.syntheticOnly!==true||await digest(backup.snapshot)!==backup.digest||await digest(actualCurrent)!==expectedCurrent)fail("Rollback identity, integrity or revision conflict",409);
 return structuredClone(backup.snapshot);
}
