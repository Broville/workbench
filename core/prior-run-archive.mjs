// Server-generated, append-only historical plan blocks. The digest includes
// the previous pointer, so a bounded head cannot hide an omitted ancestor.
import {APIError} from "./state.mjs";
const fail=message=>{throw new APIError(message,503)};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const validRef=r=>r&&typeof r.eventId==="string"&&r.eventId.length>0&&r.eventId.length<=100&&typeof r.reporterId==="string"&&/^[a-f0-9]{64}$/.test(r.digest)&&Object.keys(r).length===3;
export async function archiveDigest(payload){
 const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(payload)));
 return Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,"0")).join("");
}
export function priorRunBlock(issue,events,ref){
 if(!validRef(ref))fail("Invalid retained prior run archive identity");
 const event=events.find(e=>e.id===ref.eventId),a=event?.priorRunArchive;
 if(event?.type!=="agent.delivery.practice"||event.projectId!==issue.projectId||event.entityId!==issue.id||event.reporterId!==ref.reporterId||a?.version!==1||!same(a.identity,ref)||!Array.isArray(a.runs)||!a.runs.length||a.previous!==null&&!validRef(a.previous))fail("Exact immutable prior run archive unavailable");
 if(a.runs.some(r=>r.scope?.target==null||typeof r.scope.worker?.reporterId!=="string"||!Number.isSafeInteger(r.scope.worker.generation)||r.scope.worker.generation<1||r.scope.worker.taskId!==issue.id||r.scope.worker.workstreamId!=="issue:"+issue.id))fail("Prior run archive scope changed");
 if(a.runs.some((r,n)=>n>0&&a.runs[n-1].scope.worker.generation>=r.scope.worker.generation))fail("Prior run archive generation order changed");
 return a;
}
export function priorRunBlocks(issue,events){
 const blocks=[],seen=new Set();let ref=issue.deliveryPractice?.priorRunArchive;
 if(ref!==undefined&&!validRef(ref))fail("Invalid retained prior run archive identity");
 const byId=new Map(events.map(e=>[e.id,e]));
 while(ref){
  if(seen.has(ref.eventId))fail("Cyclic prior run archive lineage");
  seen.add(ref.eventId);const a=priorRunBlock(issue,byId.has(ref.eventId)?[byId.get(ref.eventId)]:[],ref);blocks.push(a);ref=a.previous;
 }
 blocks.reverse();
 const runs=blocks.flatMap(a=>a.runs);
 if(runs.some((r,n)=>n>0&&runs[n-1].scope.worker.generation>=r.scope.worker.generation))fail("Prior run archive generation lineage changed");
 const firstActive=issue.deliveryPractice?.runs?.[0]?.scope?.worker?.generation;
 if(runs.length&&firstActive!==undefined&&runs.at(-1).scope.worker.generation>=firstActive)fail("Prior run archive overlaps active evidence");
 return blocks;
}
export async function verifyPriorRunArchives(issue,events){
 const blocks=priorRunBlocks(issue,events);
 for(const a of blocks)if(await archiveDigest({runs:a.runs,previous:a.previous})!==a.identity.digest)fail("Immutable prior run archive digest mismatch");
 return blocks;
}
export function archivedPriorRuns(issue,events){return priorRunBlocks(issue,events).flatMap(a=>a.runs)}
