import {fixtureAction} from '../tests/fixtures/duplicate-qualified.mjs';
import {demoState} from "../core/state.mjs";
import {applyReport} from "../core/report.mjs";
const now=new Date().toISOString(),prior=new Date(Date.now()-240000).toISOString(),base="https://github.com/example/atlas",head="a".repeat(40),tree="b".repeat(40),merged="c".repeat(40),parent="d".repeat(40),guide="https://guide.example.test";
const act=(s,type,payload,at=now)=>fixtureAction(s,{revision:s.revision,type,payload},{now:at});
const grant={id:"fixture",label:"Fictional Reporter",projects:["atlas"],types:["issue.adapter","worker.lifecycle","delivery.guide","delivery.practice"],workstreams:[]};
const receipt=(i,state="open",extra={})=>({provider:"github",repositoryId:"101",externalId:"999",number:1,url:base+"/issues/1",state,title:i.approval.title,body:i.approval.body+"\n\n<!-- workbench-request:"+i.id+" -->",marker:"<!-- workbench-request:"+i.id+" -->",observedAt:now,evidenceUrl:base+"/issues/1",matches:1,prUrl:base+"/pull/2",prNumber:2,prIssueId:"999",prHead:head,checksUrl:base+"/pull/2/checks",checksHead:head,...extra});
const send=(s,x)=>applyReport(s,{observedAt:now,...x},grant,{now});
export async function setup(){
 let s=demoState(),p=s.projects[0];p.identity={provider:"github",externalId:"101"};p.sourceUrl=base;
 s=act(s,"intake.request",{projectId:"atlas",channel:"chat",sourceId:"fixture",text:"Fix fictional state",scopes:[{title:"Fix fictional state",body:"## Acceptance Criteria\n- [ ] Verify fictional output."}]},prior);let i=s.issues[0];
 s=act(s,"issue.approve",{projectId:"atlas",issueId:i.id,draftRevision:1,title:i.title,body:i.body},prior);
 s=(await send(s,{type:"issue.adapter",reportId:"open",projectId:"atlas",issueId:i.id,draftRevision:1,op:"lookup",receipt:receipt(s.issues[0])})).state;
 s=act(s,"queue.start",{projectId:"atlas",issueId:i.id,queueRevision:s.projects[0].queueControl.revision});
 grant.workstreams=["issue:"+i.id];const w={type:"worker.lifecycle",projectId:"atlas",workstreamId:"issue:"+i.id,taskId:i.id,runId:"fictional-work",generation:1,summary:"Fictional test"};
 s=(await send(s,{...w,op:"start",seq:0,reportId:"start"})).state;s=(await send(s,{...w,op:"success",seq:1,reportId:"success",evidenceUrl:base+"/pull/2"})).state;
 i=s.issues[0];p=s.projects[0];p.guideLink={revision:1,known:{identity:p.identity,sourceUrl:base,url:guide},observation:{identity:p.identity,sourceUrl:base,url:guide,status:"exists",access:"public_verified",observedAt:now,coverage:[{environment:"Production",release:"1.0",source:head,tree,deploymentId:"dep1",status:"current",evidenceUrl:guide}]}};
 i.guideDelivery={status:"candidate_verified",candidateProof:{status:"verified",candidate:head,candidateTree:tree,prUrl:i.external.prUrl,worker:{runId:p.worker.runId,generation:p.worker.generation}}};
 return s;
}
const facts={tree,mergeSha:merged,parents:[parent,head],mergedAt:new Date(Date.parse(now)-120000).toISOString(),releaseSource:head,deploymentId:"dep1",deployedAt:new Date(Date.parse(now)-60000).toISOString(),healthy:true,dataPreserved:true,accessPreserved:true,qualificationUrl:base+"/pull/2/checks",releaseUrl:"https://app.example.test",mergeUrl:base+"/commit/"+merged,checks:[{label:"Exact checks",candidate:head,status:"passed",required:true,evidenceUrl:base+"/pull/2/checks"}],priorApproval:{channel:"chat",sourceId:"fictional-actual-prior-decision",approvedAt:new Date(Date.parse(now)-180000).toISOString(),quote:"I approve exact fictional candidate."}};
export function observe(s,x={},extra={},id="recovery"){const i=s.issues[0];return send(s,{type:"issue.adapter",op:"recover_observe",reportId:id,projectId:"atlas",issueId:i.id,draftRevision:1,receipt:receipt(i,"closed",{stateReason:"completed",...extra}),recovery:{...facts,...x}})}
export function confirm(s,extra={}){const i=s.issues[0],p=s.projects[0];return {projectId:"atlas",issueId:i.id,queueRevision:p.queueControl.revision,draftRevision:1,candidate:head,sourceId:facts.priorApproval.sourceId,confirm:true,...extra};}
