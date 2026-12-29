// Deterministic fictional adapter follow-up for native acceptance only. No network.
import {localStore} from "../server/local-store.mjs";
import {reportSelectors} from "../server/store.mjs";
import {applyReport} from "../core/report.mjs";
import {revisePMFixture} from "./pm-fixture.mjs";
const [mode,file,pid,issueId]=process.argv.slice(2);
if(!["pm-revision","guide-recovery"].includes(mode)||!file||!pid||!file.includes(".tmp/"))throw Error("Explicit isolated native fixture path and IDs required");
const store=localStore(file+".sqlite");
const state=await store.readSnapshot(),project=state.projects.find(p=>p.id===pid);
if(project?.name!=="PM Fixture"||project.identity?.externalId!=="987654321")throw Error("Not a fictional acceptance project");
if(mode==="pm-revision"){
 if(!(state.issues||[]).some(i=>i.id===issueId&&i.projectId===pid)||!(state.pmReviews||[]).some(r=>r.issueId===issueId&&r.status==="changes_requested"))throw Error("Expected native fictional feedback first");
 store.db.close();await revisePMFixture(file,{pid,issueId});console.log("Fictional provider same PR new head and revision recorded");process.exit(0);
}
const all=await store.readMutation([["projects",pid],["projectGuide",pid]]),baseline=all.guideRecords?.find(r=>r.kind==="release"&&r.key==="fictional-release-2"&&r.complete);
if(!baseline||project.guide?.availability?.Production?.status!=="historical")throw Error("Expected fictional archive rollback before recovery");
const grant={id:"synthetic-native-guide-recovery",label:"Fictional Native Guide Recovery",projects:[pid],workstreams:[],types:["guide.release","adapter.observe"]};
async function report(type,record,extra={}){const payload={type,record,projectId:pid,reportId:"native-"+type,observedAt:new Date().toISOString(),...extra},before=await store.readMutation(reportSelectors(payload,grant)),applied=await applyReport(before,payload,grant);if(!await store.commit(before,applied.state))throw Error("Native fixture conflict");return applied.receipt;}
const environment="Production",version="0.1.2",buildId="synthetic-native-recovered-build";
const proof=Object.fromEntries(baseline.captureIds.map(id=>[id,{kind:"revalidated",targetIdentity:{environment,version,immutable:buildId,buildId},fromSet:baseline.key,fromIdentity:{environment,version:baseline.version,immutable:baseline.buildId,buildId:baseline.buildId},verifiedAt:new Date().toISOString(),evidence:"Actual previously sealed fictional capture and unchanged native fixture render path",unchangedRenderPath:"Same isolated fixture screen and retained exact bytes"}]));
const receipt=await report("guide.release",{key:"fictional-native-recovery",catalogId:baseline.catalogId,environment,version,guideVersion:version,buildId,reviewEvidence:"Independent complete fictional profile inventory after pointer rollback",complete:true,baselineSet:baseline.key,reviewedChanges:{},screens:baseline.screens,set:{...baseline.set,label:"Production · 0.1.2 · Fictional Native Recovery",detail:"Synthetic native complete revalidation",note:"No deployment"},captureEvidence:proof},{expectedRevision:project.guide.revision});
await report("adapter.observe",{kind:"field_guide",status:"verified",sourceRevision:receipt.manifestDigest,reason:"Exact recovered complete fictional manifest"});
store.db.close();console.log("Fictional Guide complete recovery independently verified");
