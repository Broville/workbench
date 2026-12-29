// Explicitly configured reporting-only client. No owner token or workspace read.
import {readFile} from "node:fs/promises";
const file=process.argv[2];if(!file)throw Error("Usage: node scripts/report.mjs /path/to/report.json");
const base=new URL(process.env.WORKBENCH_REPORT_URL||"");
if(base.protocol!=="https:"||base.username||base.password||base.search||base.hash||base.pathname!=="/api/report")throw Error("Set WORKBENCH_REPORT_URL to the exact HTTPS /api/report URL");
const id=process.env.WORKBENCH_REPORT_CLIENT_ID,secret=process.env.WORKBENCH_REPORT_CLIENT_SECRET;
if(!id||!secret)throw Error("Configure a report-only service credential outside the repository");
const report=await readFile(file,"utf8");
if(Buffer.byteLength(report)>65536)throw Error("Report too large");
const response=await fetch(base,{method:"POST",redirect:"error",headers:{"content-type":"application/json","accept":"application/json","Cf-Access-Client-Id":id,"Cf-Access-Client-Secret":secret},body:report,signal:AbortSignal.timeout(10000)});
if(!response.ok){let message="Report rejected (HTTP "+response.status+")";try{const err=await response.json();if(typeof err.error==="string")message+=": "+err.error.slice(0,180);}catch{}throw Error(message);}
const receipt=await response.json();if(receipt.accepted!==true||typeof receipt.reportId!=="string")throw Error("Unexpected receipt");
const out={accepted:true,duplicate:receipt.duplicate===true,reportId:receipt.reportId};
if(receipt.worker!==undefined){
 const w=receipt.worker;
 if(!w||typeof w.taskId!=="string"||typeof w.runId!=="string"||!Number.isSafeInteger(w.generation)||!Number.isSafeInteger(w.lastSeq)||!["running","paused","hold_ready","pause_requested","resume_requested","recovery_requested","cancel_requested","succeeded","failed","cancelled"].includes(w.phase))throw Error("Unexpected scoped worker receipt");
 out.worker={taskId:w.taskId,runId:w.runId,generation:w.generation,lastSeq:w.lastSeq,phase:w.phase,leaseExpiresAt:typeof w.leaseExpiresAt==="string"?w.leaseExpiresAt:null,checkpointId:typeof w.checkpointId==="string"?w.checkpointId:null,requestedAction:["pause","resume","recover","cancel"].includes(w.requestedAction)?w.requestedAction:null,controlId:typeof w.controlId==="string"?w.controlId:null,holdReason:typeof w.holdReason==="string"?w.holdReason.slice(0,300):null,resumeCondition:typeof w.resumeCondition==="string"?w.resumeCondition.slice(0,300):null,holdRequiresOwnerResume:typeof w.holdRequiresOwnerResume==="boolean"?w.holdRequiresOwnerResume:null};
}
const input=JSON.parse(report);
 if(["issue.adopt","issue.adapter","issue.order","issue.batch","issue.draft"].includes(input.type)){
  if(receipt.createPermit===true){
   if(input.op!=="reserve"||receipt.duplicate||typeof receipt.attemptId!=="string"||typeof receipt.title!=="string"||typeof receipt.body!=="string"||typeof receipt.marker!=="string"||!receipt.target?.identity)throw Error("Unexpected creation reservation");
   Object.assign(out,{createPermit:true,attemptId:receipt.attemptId,title:receipt.title,body:receipt.body,marker:receipt.marker,target:receipt.target});
  }else if(input.op==="observe"&&!receipt.duplicate){Object.assign(out,{createPermit:false,issueId:receipt.issueId,status:receipt.status,draftRevision:receipt.draftRevision,attemptId:receipt.attemptId,target:receipt.target,title:receipt.title,body:receipt.body,marker:receipt.marker});}
  else{Object.assign(out,{createPermit:false,issueId:receipt.issueId,status:receipt.status,externalId:receipt.externalId,verificationPending:receipt.verificationPending===true,ordered:receipt.ordered===true,recommended:receipt.recommended===true,draftRevision:receipt.draftRevision});}
 }
 if(input.type==="pm.evidence_scope"&&!receipt.duplicate){
  const c=receipt.closureScope;if(!c||c.projectId!==input.projectId||c.issueId!==input.issueId||c.reviewId!==input.id||c.reviewRevision!==input.revision||c.candidate!==input.candidate||receipt.executionPermit!==false||c.mergeAuthorized!==false||c.productionAuthorized!==false||c.requiresIndependentProviderChecks!==true)throw Error("Unexpected evidence closure scope receipt");
  Object.assign(out,{closureScope:c,executionPermit:false});
 }
 console.log(JSON.stringify(out));
