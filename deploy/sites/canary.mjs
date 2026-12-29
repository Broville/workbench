// Only an explicitly configured disposable Site may seed/reset. Never infer from URL.
import {SqlStore,actionSelectors,reportSelectors} from "../../server/store.mjs";
import {AttachmentStore} from "../../server/attachments.mjs";
import {sha256} from "../../core/attachment-validation.mjs";
import {applyAction,APIError} from "../../core/state.mjs";
import {applyReport} from "../../core/report.mjs";
const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
const fail=(m,s=409)=>{throw new APIError(m,s)};
const privateTables=["workbench_records","workbench_pipeline_records","workbench_attachment_records","workbench_structured_review_records","workbench_guide_records","workbench_upload_sets","workbench_upload_chunks","workbench_upload_verified","workbench_review_ids","workbench_meta","workbench_state"];
// Distinct authored small PNGs, verified by the same production upload processor.
const PNGS=["iVBORw0KGgoAAAANSUhEUgAAACAAAAAYCAIAAAAUMWhjAAAAJElEQVR4nGMwTZ9OU8QwasGoBaMWjFowasGoBaMWjFowNCwAAIRtmS6yh4zQAAAAAElFTkSuQmCC", "iVBORw0KGgoAAAANSUhEUgAAACAAAAAYCAIAAAAUMWhjAAAAJElEQVR4nGOIaEmlKWIYtWDUglELRi0YtWDUglELRi0YGhYAAIatwy4CmmgXAAAAAElFTkSuQmCC"];
async function fixture(db,sourceCommit){
 const store=new SqlStore(db),a=new AttachmentStore(db);let counter=0;const uuid=()=>("canary-"+String(++counter).padStart(5,"0"));
 async function act(type,payload){const action={type,payload},before=await store.readMutation(actionSelectors(action)),next=applyAction(before,{...action,revision:before.revision},{uuid});if(next!==before&&!await store.commit(before,next))fail("Synthetic fixture conflict");return store.readSnapshot()}
 const ids={};
 for(const [name,status,provider] of [["Needs Review","active","local"],["Waiting","active","local"],["Working","active","local"],["On Hold","active","local"],["Verification Pending","active","local"],["Completed","active","local"],["PM Testing","active","local"],["Shelved","active","local"],["Provider Adoption","active","github"],["Related Batch","active","github"]]){
  const v=await act("project.create",{name:"Fictional "+name,description:"Synthetic disposable Canary data only",identity:{provider,externalId:provider==="github"?(name==="Related Batch"?"999999999999998":"999999999999999"):"canary-"+name.toLowerCase().replaceAll(" ","-")},sourceUrl:provider==="github"?"https://github.com/example/fictional-"+(name==="Related Batch"?"batch":"adoption"):""});ids[name]=v.projects.find(p=>p.name==="Fictional "+name).id;
 }
 await act("project.shelf",{id:ids.Shelved});
 const root=ids["Needs Review"];
 await act("intake.request",{projectId:root,channel:"workbench",sourceId:"fixture-rich",text:"# Review Fictional Layout\n\n## Goal\nA synthetic draft with clear structure.\n\n## Acceptance Criteria\n- [ ] Confirm spacing.\n- [ ] Confirm buttons."});
 await act("capture.create",{sourceId:"fixture-note",projectId:null,text:"Fictional note for independent capture testing",channel:"workbench"});
 const now=new Date().toISOString(),grant={id:"fictional-canary",label:"Synthetic Canary Fixture",projects:Object.values(ids),types:["worker.lifecycle","question.request","pm.showcase","issue.adapter","issue.adopt"],workstreams:[]};
 async function report(payload,when=now){const p={observedAt:when,...payload},before=await store.readMutation(reportSelectors(p,grant)),r=await applyReport(before,p,grant,{now:when,uuid});if(r.state!==before&&!await store.commit(before,r.state))fail("Synthetic report conflict")}
 for(const name of ["Working","On Hold","Verification Pending","Completed","PM Testing"]){
  let state=await act("intake.request",{projectId:ids[name],channel:"workbench",sourceId:"fixture-"+name.replaceAll(" ","-"),text:"Fictional exact candidate"}),i=state.issues.find(x=>x.projectId===ids[name]);
  state=await act("issue.approve",{projectId:ids[name],issueId:i.id,draftRevision:i.draftRevision,title:i.title,body:i.body});const p=state.projects.find(p=>p.id===ids[name]),w=state.workstreams.find(w=>w.id===p.queueControl.activeWorkstreamId);grant.workstreams.push(w.id);
  const observed=name==="Verification Pending"?new Date(Date.parse(now)-600000).toISOString():now,common={type:"worker.lifecycle",projectId:ids[name],workstreamId:w.id,taskId:i.id,runId:"canary-run-"+i.id,generation:1,summary:"Synthetic fixture only"};
  await report({...common,reportId:"seed-start-"+i.id,op:"start",seq:0},observed);
  if(name==="On Hold")await report({...common,reportId:"seed-hold-"+i.id,op:"hold",seq:1,checkpointId:"canary-checkpoint",evidenceUrl:"https://example.test/fixture",holdReason:"Synthetic resource unavailable",resumeCondition:"Synthetic resource becomes available"});
  if(["Completed","PM Testing"].includes(name)){
   await report({...common,reportId:"seed-done-"+i.id,op:"success",seq:1,evidenceUrl:"https://example.test/fixture"});
   await report({type:"pm.showcase",reportId:"seed-pm-"+i.id,projectId:ids[name],issueId:i.id,revision:1,candidate:"fixture-"+i.id,title:"Fictional PM Showcase",description:"Synthetic exact candidate, no real provider.",changes:["Synthetic UI change"],whatToTest:["Check fixture content"],checks:[{label:"Synthetic fixture",status:"passed",required:true,evidenceUrl:"https://example.test/fixture"}],limitations:[],appUrl:"https://example.test/fixture",guideUrl:"",evidenceUrl:"https://example.test/fixture",artifactIds:[],mergeAfterPM:false});
   if(name==="Completed"){state=await store.readSnapshot();const r=state.pmReviews.find(r=>r.issueId===i.id);state=await act("pm.decide",{projectId:ids[name],issueId:i.id,id:r.id,revision:1,candidate:r.candidate,outcome:"approved",grade:"",notes:"Fictional approval",artifactIds:[]});const q=state.projects.find(p=>p.id===ids[name]).queueControl;await act("issue.local_close",{projectId:ids[name],issueId:i.id,queueRevision:q.revision});}
  }
 }
 // Fictional verified provider receipt shapes only: zero external calls or create permits.
 let providerNumber=100;
 async function existingScope(name,description){
  const pid=ids[name],s=await act("intake.request",{projectId:pid,channel:"workbench",sourceId:"fixture-provider-"+(++providerNumber),text:description}),i=s.issues.find(x=>x.requestId==="workbench:fixture-provider-"+providerNumber);
  const approved=await act("issue.approve",{projectId:pid,issueId:i.id,draftRevision:1,title:i.title,body:i.body}),x=approved.issues.find(v=>v.id===i.id),p=approved.projects.find(v=>v.id===pid),marker="<!-- workbench-request:"+x.id+" -->",number=providerNumber,url=p.sourceUrl+"/issues/"+number;
  await report({type:"issue.adapter",reportId:"fixture-provider-receipt-"+number,projectId:pid,issueId:x.id,op:"lookup",draftRevision:1,receipt:{provider:"github",repositoryId:p.identity.externalId,externalId:"999999999"+number,number,url,state:"open",title:x.approval.title,body:x.approval.body+"\n\n"+marker,marker,matches:1,observedAt:now,evidenceUrl:url}});
 }
 await existingScope("Related Batch","Fictional batch root");await existingScope("Related Batch","Fictional compatible follow-up A");await existingScope("Related Batch","Fictional compatible follow-up B");
 await existingScope("Provider Adoption","Fictional untouched automatic root");
 const adoptionId=ids["Provider Adoption"],aState=await act("issue.adopt_request",{projectId:adoptionId,number:199,handoffUrl:"https://example.test/stopped-fictional-work",handoffNote:"Synthetic receipt-only handoff; no actual external task.",confirmStopped:true}),adopt=aState.issues.find(i=>i.projectId===adoptionId&&i.status==="adoption_pending"),ap=aState.projects.find(p=>p.id===adoptionId),u=ap.sourceUrl+"/issues/199";
 await report({type:"issue.adopt",projectId:adoptionId,issueId:adopt.id,reportId:"fixture-adoption-receipt",receipt:{provider:"github",repositoryId:ap.identity.externalId,externalId:"999999999199",number:199,url:u,state:"open",title:"Fictional Existing Adopted Issue",body:"Synthetic existing receipt only.",marker:null,matches:1,observedAt:now,evidenceUrl:u}});
 const prepared=(await store.readSnapshot()).issues.find(i=>i.id===adopt.id);await act("issue.approve",{projectId:adoptionId,issueId:prepared.id,draftRevision:prepared.draftRevision,title:prepared.title,body:prepared.body,confirmHandoff:true});
 await report({type:"question.request",reportId:"canary-question",projectId:root,id:"canary-question",title:"Choose Fictional Workflow",prompt:"## What Is Being Asked?\nChoose a synthetic direction.",responseType:"choice",options:[{id:"a",label:"First Direction",description:"Fictional only"},{id:"b",label:"Second Direction",description:"Fictional only"}]});
 // The actual validated upload path is shared, with owner-only original bytes and exact receipt.
 const png=Uint8Array.from(atob(PNGS[0]),c=>c.charCodeAt(0)),scope={projectId:root,kind:"capture",sourceId:"fixture-photo"},files=[{name:"Fictional-Image.png",mime:"image/png",size:png.length,sha256:await sha256(png)}];
 const set=await a.prepare({key:"canary-photo",scope,files});await a.chunk({setId:set.id,fileId:set.files[0].id,index:0,base64:PNGS[0]});await a.finish({setId:set.id,fileId:set.files[0].id});const sealed=await a.seal({setId:set.id,digest:set.digest});
 await act("capture.create",{sourceId:"fixture-photo",projectId:root,text:"Fictional image note",artifactIds:sealed.files.map(f=>f.id),channel:"workbench"});
 const draftId="fixture-workshop",images=PNGS.map(b=>Uint8Array.from(atob(b),c=>c.charCodeAt(0))),manifest=await Promise.all(images.map(async (b,n)=>({name:"Fictional-Option-"+(n+1)+".png",mime:"image/png",size:b.length,sha256:await sha256(b)}))),ws=await a.prepare({key:"canary-workshop",scope:{projectId:root,kind:"review",sourceId:draftId},files:manifest});
 for(const [n,f] of ws.files.entries()){await a.chunk({setId:ws.id,fileId:f.id,index:0,base64:PNGS[n]});await a.finish({setId:ws.id,fileId:f.id})}
 const choices=await a.seal({setId:ws.id,digest:ws.digest});await act("review.workshop_save",{projectId:root,draftId,draftRevision:0,title:"Fictional Visual Workshop",description:"Choose and grade independently.",options:choices.files.map((f,n)=>({artifactId:f.id,label:"Fictional Option "+(n+1),description:"Synthetic raster"})),artifactIds:[]});await act("review.workshop_publish",{id:"workshop:"+draftId,draftRevision:1});
 return {projects:Object.keys(ids).length};
}
export async function ensureCanary(db,config,sourceCommit){
 if(!config||config.mode!=="disposable"||!Array.isArray(config.initialProjectIds))fail("Exact disposable Site configuration required",403);
 const store=new SqlStore(db),now=new Date().toISOString(),prior=await stmt(db,"SELECT * FROM workbench_canary_seed WHERE id=1").first();
 if(prior?.source_commit===sourceCommit&&prior.status==="ready"){
  const state=await store.readSnapshot(),p=state.projects.find(p=>p.name==="Fictional Working"),w=p?.worker;
  if(w?.phase==="running"&&w.reporterId==="fictional-canary"&&Date.parse(w.leaseExpiresAt)>Date.now()&&Date.now()-Date.parse(w.lastHeartbeatAt)>60000){
   const grant={id:"fictional-canary",label:"Synthetic Canary Fixture",projects:[p.id],types:["worker.lifecycle"],workstreams:[w.workstreamId]},report={type:"worker.lifecycle",projectId:p.id,workstreamId:w.workstreamId,taskId:w.taskId,runId:w.runId,generation:w.generation,seq:w.lastSeq+1,reportId:"synthetic-heartbeat-"+w.runId+"-"+(w.lastSeq+1),op:"heartbeat",observedAt:now,summary:"Synthetic fixture heartbeat only"},before=await store.readMutation(reportSelectors(report,grant));try{const result=await applyReport(before,report,grant);if(result.state!==before)await store.commit(before,result.state)}catch(e){if(!(e instanceof APIError&&e.status===409))throw e;}
  }
  return {sourceCommit,seedGeneration:prior.generation,status:"ready"};
 }
 if(prior?.status==="seeding"&&Date.now()-Date.parse(prior.started_at)<120000)fail("Canary fixture is preparing; retry shortly",503);
 const before=await store.readSnapshot(),grants=await stmt(db,"SELECT count(*) AS n FROM workbench_site_agent_grants WHERE enabled=1").first();if(grants.n)fail("Canary cannot seed a workspace with active agent grants",403);
 if(!prior&&(before.projects.some(p=>!p.name.startsWith("Fictional "))||JSON.stringify(before.projects.map(p=>p.id).sort())!==JSON.stringify([...config.initialProjectIds].sort())))fail("Canary initial exact synthetic registry does not match",403);
 const gen=sourceCommit.slice(0,12)+"-fixture-v1",guard="EXISTS(SELECT 1 FROM workbench_canary_seed WHERE id=1 AND generation=? AND status='seeding')";
 const claim=stmt(db,"INSERT INTO workbench_canary_seed(id,source_commit,generation,status,started_at) VALUES(1,?,?, 'seeding',?) ON CONFLICT(id) DO UPDATE SET source_commit=excluded.source_commit,generation=excluded.generation,status=excluded.status,started_at=excluded.started_at WHERE workbench_canary_seed.started_at=?",sourceCommit,gen,now,prior?.started_at??"");
 const plan=[claim,...privateTables.map(t=>stmt(db,"DELETE FROM "+t+" WHERE "+guard+" AND EXISTS(SELECT 1 FROM workbench_canary_seed WHERE started_at=?)",gen,now))];const claimed=await db.batch(plan);if(claimed[0].meta.changes!==1)fail("Another Canary seed is preparing",503);
 await fixture(db,sourceCommit);
 const ready=await stmt(db,"UPDATE workbench_canary_seed SET status='ready' WHERE id=1 AND generation=? AND started_at=?",gen,now).run();if(ready.meta.changes!==1)fail("Canary seed generation changed",409);
 return {sourceCommit,seedGeneration:gen,status:"ready"};
}
