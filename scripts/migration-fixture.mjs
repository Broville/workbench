import {digest} from "../core/field-guide.mjs";
import {sampleImage} from "./workshop-fixture.mjs";
import {sha256} from "../core/attachment-validation.mjs";
import {shadowImport,shadowReplay,backupShadow,restoreShadow} from "../core/migration-shadow.mjs";
import {mkdir,writeFile,readFile} from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import {pathToFileURL} from "node:url";
const pid="fixture-project",id="fictional-source";
const row=(kind,key,payload,projectId=pid)=>({kind,id:key,projectId,sourceRef:id+":"+key,payload});
const receipt={businessAction:"merge_pr",businessActionId:"fixture-merge-001",providerReceiptId:"fictional-merge-receipt",outcome:"completed"};
const artifactBytes=sampleImage(1),artifactHash=await sha256(artifactBytes),manifestHash=await digest({projectId:pid,ownerNamespace:"fictional-owner",attachments:[{id:"artifact-1",sha256:artifactHash,bytes:artifactBytes.length,mime:"image/jpeg"}]});
export const fixture={schemaVersion:1,syntheticOnly:true,ownerNamespace:"fictional-owner",sourceInstance:"fictional-project-workbench",records:[
 row("projects",pid,{provider:"github",externalId:"fictional-repository",name:"Fictional Project",status:"completed"}),
 row("intakes","intake-1",{channel:"chat",sourceId:"fictional-request",status:"materialized"}),
 row("issues","issue-1",{provider:"github",externalId:"fictional-issue",status:"closed",number:42,requestId:"intake-1"}),
 row("pullRequests","pr-1",{provider:"github",externalId:"fictional-pr",number:43,issueId:"issue-1",head:"a".repeat(40),status:"merged"}),
 row("tasks","task-paused",{status:"paused",reservationId:"reservation-old",supersededBy:"task-completed",issueId:"issue-1",checkpointId:"checkpoint-one"}),
 row("tasks","task-completed",{status:"completed",reservationId:"reservation-new",issueId:"issue-1",terminalReceiptId:"receipt-1"}),
 row("workstreams","stream-1",{status:"verified",taskId:"task-completed",summary:"Fictional verified completion"}),
 row("approvals","approval-1",{gate:"PM Testing",status:"approved",handled:true,issueId:"issue-1",prId:"pr-1",candidate:"a".repeat(40),grade:"B+",businessActionId:receipt.businessActionId}),
 row("decisions","decision-1",{status:"decided",optionId:"visual-01",grade:"F",notes:"Direction independent of grade"}),
 row("grades","grade-1",{decisionId:"decision-1",optionId:"visual-01",grade:"F"}),
 row("visualOptions","visual-01",{reviewId:"decision-1",label:"Fictional option",attachmentId:"artifact-1"}),
 row("attachments","artifact-1",{ownerNamespace:"fictional-owner",mime:"image/jpeg",bytes:artifactBytes.length,sha256:artifactHash,verified:true,sampleBytesBase64:Buffer.from(artifactBytes).toString("base64")}),
 row("manifests","manifest-1",{manifestDigest:manifestHash,attachmentIds:["artifact-1"],status:"sealed"}),
 row("queues","queue-1",{status:"completed",selectedIssue:"issue-1",oldReservation:"reservation-old",supersededBy:"reservation-new",autoOrder:true,autoImplementation:false}),
 row("automation","automation-1",{autoOrder:true,autoImplementation:false,kinds:["field_guide"],intervalMinutes:60}),
 row("attempts","attempt-1",{status:"completed",issueId:"issue-1",oneAttempt:true,receiptId:"receipt-1"}),
 row("receipts","receipt-1",{...receipt,deliveryId:"fictional-webhook-one",channel:"webhook"}),
 row("guides","guide-1",{status:"historical",manifestDigest:"d".repeat(64),version:"0.1.0",captureIds:["capture-1"]}),
 row("captures","capture-1",{status:"historical",sourceId:"fictional-capture",artifactId:"artifact-1",sha256:artifactHash}),
 row("events","event-1",{eventType:"provider.merge.completed",receiptId:"receipt-1"}),
 row("questions","question-1",{status:"answered",response:"Fictional answer"}),
 row("questions","question-ambiguous",{status:"pending",ambiguous:true,prompt:"Unverified prior authority"})
]};
export const replay={syntheticOnly:true,projectId:pid,...receipt,channel:"webhook",deliveryId:"fictional-webhook-one"};
export async function exerciseMigration(directory){
 const source=structuredClone(fixture);
 const first=await shadowImport(source),second=await shadowImport(source,first.shadow);
 assert.equal(first.digest,second.digest);assert.equal(second.counts.actions,1);assert.equal(second.counts.actionable,0);
 const one=await shadowReplay(second.shadow,replay),repeated=await shadowReplay(one.shadow,replay);
 assert.equal(one.digest,second.digest);assert.equal(one.digest,repeated.digest);
 const poll=await shadowReplay(repeated.shadow,{...replay,channel:"poll",deliveryId:"fictional-distinct-poll"});
 assert.equal(poll.shadow.businessActions.length,1);assert.equal(poll.shadow.records.filter(r=>r.kind==="approvals").length,1);
 assert.equal(poll.shadow.records.filter(r=>r.kind==="tasks"&&r.actionable).length,0);assert.equal(poll.shadow.quarantine.length,1);
 assert.equal(poll.shadow.records.find(r=>r.sourceId==="task-paused").disposition,"historical");
 const backup=await backupShadow(first.shadow);
 const bad=structuredClone(source);bad.records.find(r=>r.kind==="approvals").payload.grade="A++";const conflict=await shadowImport(bad,poll.shadow);
 assert.equal(conflict.shadow.records.find(r=>r.sourceId==="approval-1").payload.grade,"B+");assert.equal(conflict.counts.quarantine,2);
 const restored=await restoreShadow(backup,conflict.digest,conflict.shadow);assert.equal(await digest(restored),first.digest);
 if(directory){await mkdir(directory,{recursive:true,mode:0o700});const put=(name,v)=>writeFile(path.join(directory,name),JSON.stringify(v,null,2)+"\n",{mode:0o600,flag:"wx"});await put("fictional-source.json",source);await put("backup.json",backup);await put("shadow-reconciled.json",conflict.shadow);const readBack=JSON.parse(await readFile(path.join(directory,"backup.json"),"utf8"));const diskRollback=await restoreShadow(readBack,conflict.digest,JSON.parse(await readFile(path.join(directory,"shadow-reconciled.json"),"utf8")));await put("restored-shadow.json",diskRollback);assert.equal(await digest(diskRollback),first.digest);await put("report.json",{syntheticOnly:true,firstDigest:first.digest,repeatedDigest:second.digest,finalDigest:conflict.digest,rollbackDigest:await digest(diskRollback),mapping:first.mapping,counts:conflict.counts,originalWebhookReplay:"deduplicated",differentPollSameBusinessAction:"one historical receipt",supersededReservation:"historical, not actionable",ambiguousRecord:"Verification Pending",liveImportAuthorized:false});}
 return {first,second,one,poll,conflict,restored};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){const out=path.resolve(process.argv[2]||".tmp/migration-proof-"+Date.now());const result=await exerciseMigration(out);console.log(JSON.stringify({status:"PASS",out,counts:result.conflict.counts,liveImportAuthorized:false},null,2))}
