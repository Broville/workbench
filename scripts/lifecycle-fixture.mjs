// Fictional QA only: no external provider, command execution or real account data.
import {demoState} from "../core/state.mjs";
import {applyReport} from "../core/report.mjs";
import {mkdir,writeFile} from "node:fs/promises";
import path from "node:path";
import {pathToFileURL} from "node:url";
export const fixtureGrant={id:"fixture-worker",label:"Fictional Worker",enabled:true,projects:["atlas","forge","old-fixture","held-fixture"],workstreams:["map","export","old-work","held-work"],types:["worker.lifecycle"]};
export const runParams={atlas:{projectId:"atlas",workstreamId:"map",taskId:"fixture-map",runId:"fixture-map-run",generation:1},forge:{projectId:"forge",workstreamId:"export",taskId:"fixture-export",runId:"fixture-export-run",generation:1},old:{projectId:"old-fixture",workstreamId:"old-work",taskId:"fixture-old",runId:"fixture-old-run",generation:1},hold:{projectId:"held-fixture",workstreamId:"held-work",taskId:"fixture-held",runId:"fixture-held-run",generation:1}};
export async function makeLifecycleFixture(now=new Date().toISOString()){
 let s=demoState();s.workstreams.forEach(w=>{w.status="queued";w.updatedAt=now});
 s.projects.push({id:"old-fixture",name:"Older Fixture",description:"Fictional expired lease",status:"waiting",objective:"Verify recovery",sourceUrl:"",identity:{provider:"local",externalId:"older-fixture"}});
 s.workstreams.push({id:"old-work",projectId:"old-fixture",title:"Older Work",status:"queued",nextStep:"Checkpoint",updatedAt:now,evidenceUrl:""});
 s.projects.push({id:"held-fixture",name:"Resource Hold Fixture",description:"Fictional checkpointed resource hold",status:"waiting",objective:"Verify hold reason and resume condition",sourceUrl:"",identity:{provider:"local",externalId:"held-fixture"}});
 s.workstreams.push({id:"held-work",projectId:"held-fixture",title:"Held Work",status:"queued",nextStep:"Checkpoint",updatedAt:now,evidenceUrl:""});
 for(const [name,params] of Object.entries(runParams)){
  const observed=name==="old"?new Date(Date.parse(now)-10*60*1000).toISOString():now;
  s=(await applyReport(s,{type:"worker.lifecycle",reportId:"fixture-start-"+name,...params,op:"start",seq:0,observedAt:observed,summary:"Fictional worker start"},fixtureGrant,{now:observed})).state;
 }
 s=(await applyReport(s,{type:"worker.lifecycle",reportId:"fixture-intentional-hold",...runParams.hold,op:"hold",seq:1,observedAt:now,summary:"Fictional resource hold acknowledged",checkpointId:"fixture-held-checkpoint",evidenceUrl:"https://example.com/held-checkpoint",holdReason:"Required fixture resource unavailable",resumeCondition:"Resource becomes available; confirm same checkpoint and evidence"},fixtureGrant,{now})).state;
 return s;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
 const target=process.argv[2];if(!target)throw Error("Specify a new private fixture path");
 await mkdir(path.dirname(target),{recursive:true,mode:0o700});await writeFile(target,JSON.stringify(await makeLifecycleFixture()),{flag:"wx",mode:0o600});
 console.log("Fictional lifecycle state written to new private fixture only.");
}
