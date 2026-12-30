import {fixtureWorkshopReply} from "./workshop-chat-fixture.mjs";
// Deterministic fictional adapter follow-up for native acceptance only. No network.
import {localStore} from "../server/local-store.mjs";
import {reportSelectors} from "../server/store.mjs";
import {applyReport} from "../core/report.mjs";
import {revisePMFixture,satisfyOwnerFixture} from "./pm-fixture.mjs";
const [mode,file,pid,issueId]=process.argv.slice(2);
if(!["pm-revision","guide-recovery","guide-multi","retirement-complete","owner-ci-ready","workshop-reply","workshop-generate"].includes(mode)||!file||!pid||!file.includes(".tmp/"))throw Error("Explicit isolated native fixture path and IDs required");
const store=localStore(file+".sqlite");
const state=await store.readSnapshot(),project=state.projects.find(p=>p.id===pid);
if(mode==="workshop-reply"||mode==="workshop-generate"){store.db.close();await fixtureWorkshopReply(file,pid,issueId,null,mode==="workshop-generate");process.exit(0);}
if(mode==="owner-ci-ready"){store.db.close();await satisfyOwnerFixture(file,pid,issueId);console.log("Exact fictional owner question obsolete; no response or lease");process.exit(0);}
if(mode==="retirement-complete"){
 if(project?.name!=="Fictional Retirement"||project.identity?.externalId!=="87654322"||project.sourceUrl!=="https://github.com/example/retirement"||project.queueControl?.activeIssueId!==issueId||project.worker?.phase!=="cancel_requested")throw Error("Not the exact fictional retained retirement project");
 const i=state.issues.find(v=>v.id===issueId&&v.projectId===pid),w=project.worker;
 if(!i?.retirement||i.retirement.authority!=="authenticated-instance-owner"||i.external.externalId!=="76543211")throw Error("Expected actual fictional owner retirement decision first");
 const grant={id:"fictional-retirement",label:"Synthetic Retirement",projects:[pid],types:["issue.adapter","worker.lifecycle"],workstreams:["issue:"+i.id]};
 const send=async payload=>{const r={projectId:pid,observedAt:new Date().toISOString(),...payload},before=await store.readMutation(reportSelectors(r,grant)),applied=await applyReport(before,r,grant);if(applied.state!==before&&!await store.commit(before,applied.state))throw Error("Native synthetic retirement conflict");return applied.receipt};
 await send({type:"worker.lifecycle",reportId:"native-retirement-stop",workstreamId:"issue:"+i.id,taskId:i.id,runId:w.runId,generation:w.generation,op:"cancel_ack",seq:w.lastSeq+1,controlId:w.control.id,summary:"Synthetic stopped worker",evidenceUrl:"https://example.test/native-fictional-stop"});
 const marker=i.external.receipt.marker,receipt={provider:"github",repositoryId:project.identity.externalId,externalId:i.external.externalId,number:i.external.number,url:i.external.url,state:"open",title:i.title,body:i.body+"\n\n"+marker,marker,matches:1,observedAt:new Date().toISOString(),evidenceUrl:i.external.url};
 const base={type:"issue.adapter",issueId:i.id,draftRevision:i.draftRevision,retirementId:i.retirement.id};
 const scope=await send({...base,reportId:"native-retirement-reserve",op:"retire_scope",receipt});
 if(scope.retirementPermit!==true||scope.stateReason!=="not_planned")throw Error("Missing exact fictional retirement permit");
 const closed=await send({...base,reportId:"native-retirement-lookup",op:"retire_lookup",attemptId:scope.attemptId,receipt:{...receipt,state:"closed",stateReason:"not_planned",observedAt:new Date().toISOString()}});
 if(closed.status!=="retired")throw Error("Synthetic retirement did not reconcile");
 store.db.close();console.log("Fictional native worker stop, not_planned receipt and next selection verified; zero external calls");process.exit(0);
}
if(project?.name!=="PM Fixture"||project.identity?.externalId!=="987654321")throw Error("Not a fictional acceptance project");
if(mode==="pm-revision"){
 if(!(state.issues||[]).some(i=>i.id===issueId&&i.projectId===pid)||!(state.pmReviews||[]).some(r=>r.issueId===issueId&&r.status==="changes_requested"))throw Error("Expected native fictional feedback first");
 store.db.close();await revisePMFixture(file,{pid,issueId});console.log("Fictional provider same PR new head and revision recorded");process.exit(0);
}
if(mode==="guide-multi"){
 const all=await store.readMutation([["projects",pid],["projectGuide",pid]]),prior=all.guideRecords?.find(r=>r.kind==="release"&&r.key==="fictional-native-recovery"&&r.complete);
 if(!prior||project.guide?.availability?.Production?.status!=="verified"||project.guide.environments.length!==1)throw Error("Expected exact fictional recovered single Guide");
 const grant={id:"synthetic-native-guide-multi",label:"Fictional Native Guide Multi",projects:[pid],workstreams:[],types:["guide.inventory","guide.release"]};
 async function report(type,record,expectedRevision){const payload={type,record,projectId:pid,reportId:"native-multi-"+type,observedAt:new Date().toISOString(),expectedRevision},before=await store.readMutation(reportSelectors(payload,grant)),applied=await applyReport(before,payload,grant);if(!await store.commit(before,applied.state))throw Error("Native fixture conflict");return applied.receipt;}
 const buildId="synthetic-native-canary",version="0.1.3",environment="Canary",inventory=await report("guide.inventory",{key:"native-multi",identity:project.identity,environments:[{name:"Production",status:"observed",buildId:prior.buildId,reason:"Retained verified synthetic Production",evidenceUrl:"https://example.test/native-production"},{name:environment,status:"observed",buildId,reason:"Synthetic native Canary",evidenceUrl:"https://example.test/native-canary"}]},project.guide.revision);
 const proof=Object.fromEntries(prior.captureIds.map(id=>[id,{kind:"revalidated",targetIdentity:{environment,version,immutable:buildId,buildId},fromSet:prior.key,fromIdentity:{environment:"Production",version:prior.version,immutable:prior.buildId,buildId:prior.buildId},verifiedAt:new Date().toISOString(),evidence:"Actual isolated unchanged fixture render and retained exact synthetic capture",unchangedRenderPath:"Same isolated fixture and native capture path"}]));
 await report("guide.release",{key:"fictional-native-canary",catalogId:prior.catalogId,environment,version,guideVersion:version,buildId,reviewEvidence:"Independent fictional Canary full profile review",complete:true,baselineSet:null,reviewedChanges:{},screens:prior.screens,set:{...prior.set,label:"Canary · 0.1.3 · Fictional Native Fixture"},captureEvidence:proof},inventory.guideRevision);
 store.db.close();console.log("Fictional native Guide now covers both current environments");process.exit(0);
}
const all=await store.readMutation([["projects",pid],["projectGuide",pid]]),baseline=all.guideRecords?.find(r=>r.kind==="release"&&r.key==="fictional-release-2"&&r.complete);
if(!baseline||project.guide?.availability?.Production?.status!=="historical")throw Error("Expected fictional archive rollback before recovery");
const grant={id:"synthetic-native-guide-recovery",label:"Fictional Native Guide Recovery",projects:[pid],workstreams:[],types:["guide.inventory","guide.release","adapter.observe"]};
async function report(type,record,extra={}){const payload={type,record,projectId:pid,reportId:"native-"+type,observedAt:new Date().toISOString(),...extra},before=await store.readMutation(reportSelectors(payload,grant)),applied=await applyReport(before,payload,grant);if(!await store.commit(before,applied.state))throw Error("Native fixture conflict");return applied.receipt;}
const environment="Production",version="0.1.2",buildId="synthetic-native-recovered-build";
const inventory=await report("guide.inventory",{key:"native-recovery-inventory",identity:project.identity,environments:[{name:environment,status:"observed",buildId,reason:"Actual native synthetic fixture recovery topology",evidenceUrl:"https://example.test/native-guide-recovery"}]},{expectedRevision:project.guide.revision});
const proof=Object.fromEntries(baseline.captureIds.map(id=>[id,{kind:"revalidated",targetIdentity:{environment,version,immutable:buildId,buildId},fromSet:baseline.key,fromIdentity:{environment,version:baseline.version,immutable:baseline.buildId,buildId:baseline.buildId},verifiedAt:new Date().toISOString(),evidence:"Actual previously sealed fictional capture and unchanged native fixture render path",unchangedRenderPath:"Same isolated fixture screen and retained exact bytes"}]));
const receipt=await report("guide.release",{key:"fictional-native-recovery",catalogId:baseline.catalogId,environment,version,guideVersion:version,buildId,reviewEvidence:"Independent complete fictional profile inventory after pointer rollback",complete:true,baselineSet:baseline.key,reviewedChanges:{},screens:baseline.screens,set:{...baseline.set,label:"Production · 0.1.2 · Fictional Native Recovery",detail:"Synthetic native complete revalidation",note:"No deployment"},captureEvidence:proof},{expectedRevision:inventory.guideRevision});
await report("adapter.observe",{kind:"field_guide",status:"verified",sourceRevision:receipt.manifestDigest,reason:"Exact recovered complete fictional manifest"});
store.db.close();console.log("Fictional Guide complete recovery independently verified");
