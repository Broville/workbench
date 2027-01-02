// Fictional local fixture only. Runs the same reducers/selectors as actual agent reports.
import {localStore} from "../server/local-store.mjs";
import {actionSelectors,reportSelectors} from "../server/store.mjs";
import {applyAction} from "../core/state.mjs";
import {applyReport} from "../core/report.mjs";
export async function fixtureWorkshopChat(file,projectId,reviewId){
 const store=localStore(file+".sqlite");
 const act=async(type,payload)=>{const a={type,payload},b=await store.readMutation(actionSelectors(a)),n=applyAction(b,{...a,revision:b.revision});if(n!==b&&!await store.commit(b,n))throw Error("Synthetic Workshop action conflict")};
 try{
 const s=await store.readSnapshot();if(!s.projects.some(p=>p.id===projectId&&p.name==="Workshop Fixture"))throw Error("Only exact synthetic Workshop Fixture allowed");
 const other=s.projects.find(p=>p.id!==projectId&&p.identity),project=s.projects.find(p=>p.id===projectId);
 const gr={id:"fixture-guide",label:"Fictional Guide Reporter",projects:[projectId,...other?[other.id]:[]],types:["guide.link"],workstreams:[]};
 const observe=async(p,record)=>{const q={type:"guide.link",projectId:p.id,reportId:crypto.randomUUID(),observedAt:new Date().toISOString(),expectedRevision:0,record:{identity:p.identity,sourceUrl:p.sourceUrl,...record}},b=await store.readMutation(reportSelectors(q,gr)),r=await applyReport(b,q,gr);if(!await store.commit(b,r.state))throw Error("Fictional Guide link conflict")};
 await observe(project,{status:"exists",url:"https://example.test/fictional-guide",access:"owner_verified",reason:"Fictional historical coverage",evidenceUrl:"https://example.test/fictional-guide-evidence",coverage:[{environment:"Production",release:"1.0",source:"fixture-source",status:"historical",evidenceUrl:"https://example.test/fictional-guide-evidence"}]});
 if(other&&!other.guide&&!other.guideLink)await observe(other,{status:"absent",reason:"Fictional verified absence",evidenceUrl:"https://example.test/no-guide"});

 await act("workshop.create",{projectId,sessionId:"fixture-chat-one",title:"Fictional First Conversation"});
 await act("workshop.create",{projectId,sessionId:"fixture-chat-two",title:"Fictional Second Conversation"});
 if(other)await act("workshop.create",{projectId:other.id,sessionId:"fixture-chat-other",title:"Fictional Other Project Conversation"});
 await act("workshop.message",{projectId,sessionId:"fixture-chat-one",expectedRevision:1,messageId:"fixture-owner-one",text:"Agree fictional color direction.",agreed:true,artifactIds:[]});
 }finally{store.db.close()}
 await fixtureWorkshopReply(file,projectId,"fixture-chat-one",reviewId);
}
export async function fixtureWorkshopReply(file,projectId,sessionId,reviewId=null,generation=false){
 const store=localStore(file+".sqlite");
 try{
 const s=await store.readSnapshot(),p=s.projects.find(p=>p.id===projectId),w=s.workshopSessions.find(w=>w.id===sessionId&&w.projectId===projectId);
 if(p?.name!=="Workshop Fixture"||p.identity?.externalId!=="fictional-workshop"||!w)throw Error("Only explicitly isolated synthetic Workshop session is permitted");
 const grant={id:"fictional-workshop-agent",label:"Fictional Agent",projects:[projectId],workstreams:[],types:["workshop.claim","workshop.reply","workshop.generation_claim","workshop.generated"]};
 const send=async(type,fields)=>{const r={type,projectId,sessionId,reportId:crypto.randomUUID(),observedAt:new Date().toISOString(),...fields},b=await store.readMutation(reportSelectors(r,grant)),a=await applyReport(b,r,grant,{retainedHistoryFixture:true});if(a.state!==b&&!await store.commit(b,a.state))throw Error("Synthetic agent report conflict");return a.receipt};
 const claimId=crypto.randomUUID();
 if(generation){
  const g=w.generation;if(!g)throw Error("Expected explicit synthetic generation request");
  await send("workshop.generation_claim",{expectedRevision:w.revision,generationId:g.id,claimId});
  const body="## Goal\nApply exactly the fictional agreed decisions.\n\n## Acceptance Criteria\n- [ ] Verify exact fictional change.";
  const proposal={title:"Fictional Generated Draft",body,decisionIds:g.scope==="conversation"?[g.decisionIds.at(-1)]:g.decisionIds,...g.scope==="conversation"?{sourceMessageIds:g.sourceMessageIds,decisionEvidence:"Fictional owner direction and synthetic agent confirmation; ordinary owner approval remains required."}:{}};await send("workshop.generated",{expectedRevision:w.revision+1,generationId:g.id,claimId,snapshotSequence:g.snapshotSequence,proposals:[proposal]});
 }else{
  await send("workshop.claim",{expectedRevision:w.revision,claimId});
  await send("workshop.reply",{expectedRevision:w.revision+1,claimId,messageId:crypto.randomUUID(),text:(s.workshopMessages||[]).some(m=>m.sessionId===sessionId&&m.role==="owner"&&m.agreed===undefined)?"Actual synthetic fixture agent reply. Agreed: apply only the fictional owner direction.":"Actual synthetic fixture agent reply.",artifactIds:[],...reviewId?{reviewId}:{}});
 }
 }finally{store.db.close()}
}
