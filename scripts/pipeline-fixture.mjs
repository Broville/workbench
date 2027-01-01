import {markLegacyFixtureProject} from "./legacy-workflow-fixture.mjs";
// Disposable fictional owner and adapter records only. No remote provider/network operations.
import {makeLifecycleFixture} from "./lifecycle-fixture.mjs";
import {qualifyFixtureIssue} from './fixture-duplicate.mjs';
import {applyAction} from "../core/state.mjs";
import {applyReport} from "../core/report.mjs";
import {localStore} from "../server/local-store.mjs";
import {actionSelectors,reportSelectors} from "../server/store.mjs";
import {mkdir,writeFile,chmod} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import path from "node:path";
export async function seedPipelineFixture(file){
 const initial=await makeLifecycleFixture();await mkdir(path.dirname(file),{recursive:true,mode:0o700});
 await writeFile(file,JSON.stringify(initial),{flag:"wx",mode:0o600});
 const store=localStore(file+".sqlite",initial);await chmod(file+".sqlite",0o600);
 const act=async(type,payload)=>{const a={type,payload};const before=await store.readMutation(actionSelectors(a));const next=applyAction(before,{...a,revision:before.revision});markLegacyFixtureProject(before,next,type,payload);if(next!==before&&!await store.commit(before,next))throw Error("Fixture conflict")};
 const project=async(name,identity,sourceUrl="")=>{await act("project.create",{name,description:"Fictional pipeline fixture",objective:"Verify the issue lifecycle",identity,sourceUrl});return (await store.readSnapshot()).projects.find(p=>p.name===name).id};
 const local=await project("Trellis",{provider:"local",externalId:"trellis-fictional"});
 await act("queue.settings",{projectId:local,queueRevision:0,autoImplementation:false,autoOrder:false});
 const remote=await project("Orbit",{provider:"github",externalId:"87654321"},"https://github.com/example/orbit");
 const intake=async(pid,key,text,channel="workbench")=>{await act("intake.request",{projectId:pid,sourceId:key,channel,text});return (await store.readSnapshot()).issues.find(i=>i.requestId===channel+":"+key)};
 const approve=async(i)=>{await qualifyFixtureIssue(store,i.id,"draft");await act("issue.approve",{projectId:i.projectId,issueId:i.id,draftRevision:i.draftRevision,title:i.title,body:i.body});await qualifyFixtureIssue(store,i.id,"create")};
 await approve(await intake(local,"fixture-queue-a","Improve fictional board setup","chat"));
 await approve(await intake(local,"fixture-queue-b","Verify fictional team choices","voice"));
 await intake(local,"fixture-draft","Adjust fictional lobby layout","workbench");
 const pending=await intake(remote,"fixture-remote","Investigate fictional settings issue","chat");await approve(pending);
 const grant={id:"fictional-adapter",label:"Fictional Adapter",enabled:true,projects:[remote],types:["issue.adapter"],workstreams:[]};
 const report={type:"issue.adapter",reportId:"fixture-reserve",projectId:remote,issueId:pending.id,observedAt:new Date().toISOString(),op:"reserve",draftRevision:1};
 const before=await store.readMutation(reportSelectors(report,grant)),a=await applyReport(before,report,grant);if(!await store.commit(before,a.state))throw Error("Fixture reserve conflict");
 // No external POST performed. This fixture is intentionally unknown and must not silently retry.
 const lost={...report,reportId:"fixture-unknown",op:"unknown",attemptId:a.receipt.attemptId,observedAt:new Date().toISOString()};const b=await store.readMutation(reportSelectors(lost,grant));const result=await applyReport(b,lost,grant);if(!await store.commit(b,result.state))throw Error("Fixture unknown conflict");
 const retirement=await project("Fictional Retirement", {provider:"github",externalId:"87654322"},"https://github.com/example/retirement");
 const retiredRoot=await intake(retirement,"fixture-retire-old","Fictional obsolete Mac qualification"),replacement=await intake(retirement,"fixture-retire-new","Fictional web-first candidate with intentionally long similar title for narrow replacement dropdown");
 await approve(retiredRoot);await approve(replacement);
 const retiredGrant={id:"fictional-retirement",label:"Synthetic Retirement",projects:[retirement],types:["issue.adapter","worker.lifecycle"],workstreams:["issue:"+retiredRoot.id,"issue:"+replacement.id]};
 const send=async payload=>{const report={type:"issue.adapter",projectId:retirement,observedAt:new Date().toISOString(),...payload};const before=await store.readMutation(reportSelectors(report,retiredGrant)),r=await applyReport(before,report,retiredGrant);if(!await store.commit(before,r.state))throw Error("Fictional retirement fixture conflict");return r.receipt};
 for(const [n,i] of [[1,retiredRoot],[2,replacement]]){const marker="<!-- workbench-request:"+i.id+" -->",url="https://github.com/example/retirement/issues/"+n;await send({reportId:"fixture-retire-source-"+n,issueId:i.id,draftRevision:1,op:"lookup",receipt:{provider:"github",repositoryId:"87654322",externalId:"7654321"+n,number:n,url,state:"open",title:i.title,body:i.body+"\n\n"+marker,marker,matches:1,observedAt:new Date().toISOString(),evidenceUrl:url}})}
 const common={type:"worker.lifecycle",workstreamId:"issue:"+retiredRoot.id,taskId:retiredRoot.id,runId:"fictional-retirement-run",generation:1,summary:"Synthetic retirement fixture"};
 await send({...common,reportId:"fixture-retire-start",op:"start",seq:0});
 await send({...common,reportId:"fixture-retire-hold",op:"hold",seq:1,checkpointId:"fixture-retirement-checkpoint",evidenceUrl:"https://example.test/fictional-retirement-checkpoint",holdReason:"Synthetic obsolete qualification",resumeCondition:"Owner chooses direction"});
 const batchPid=await project("Fictional Batch Choice",{provider:"github",externalId:"87654323"},"https://github.com/example/batch-choice"),batchItems=[];
 const batchGrant={id:"fictional-batch-choice",label:"Synthetic Batch Choice",projects:[batchPid],types:["issue.adapter"],workstreams:[]};
 for(const [n,title] of [[1,"Fictional Current Selection"],[2,"Fictional Related Alpha"],[3,"Fictional Related Beta"]]){
  const item=await intake(batchPid,"fixture-batch-"+n,title);await approve(item);batchItems.push(item.id);
  const marker="<!-- workbench-request:"+item.id+" -->",url="https://github.com/example/batch-choice/issues/"+n,report={type:"issue.adapter",projectId:batchPid,issueId:item.id,observedAt:new Date().toISOString(),reportId:"fixture-batch-source-"+n,op:"lookup",draftRevision:1,receipt:{provider:"github",repositoryId:"87654323",externalId:"7654322"+n,number:n,url,state:"open",title:item.title,body:item.body+"\n\n"+marker,marker,matches:1,observedAt:new Date().toISOString(),evidenceUrl:url}};
  const before=await store.readMutation(reportSelectors(report,batchGrant)),out=await applyReport(before,report,batchGrant);if(!await store.commit(before,out.state))throw Error("Fictional batch fixture conflict");
 }
 store.db.close();return {local,remote,retirement,retiredRoot:retiredRoot.id,replacement:replacement.id,batchPid,batchItems};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){if(!process.argv[2])throw Error("Specify a new private fixture path");await seedPipelineFixture(path.resolve(process.argv[2]));console.log("Fictional pipeline fixture written; zero external executions.")}
