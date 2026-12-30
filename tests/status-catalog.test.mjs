import test from "node:test";
import assert from "node:assert/strict";
import {STATUS_CATALOG,projectStatus,issueStatus} from "../core/status-catalog.mjs";
import {presentState} from "../core/status.mjs";
const now="2026-01-01T00:00:00Z", p={id:"p",status:"active",queueControl:{activeIssueId:"i",selectedPMStatus:null}}, i={id:"i",projectId:"p",status:"open",queued:false}, d={id:"d",projectId:"p",status:"draft"}; 
function state(project=p,issues=[i,d]){return {projects:[project],issues,workstreams:[],reviews:[],pmReviews:[],questions:[],events:[]}}
const status=({project=p,issues=[i,d]}={})=>projectStatus(state(project,issues),project,now,true).label;
const worker={taskId:"i",runId:"r",generation:1,phase:"running",lastHeartbeatAt:now,leaseExpiresAt:"2026-01-01T00:05:00Z"};
test("exact central vocabulary, true selected work precedes unrelated draft, counts are units and review cards separate",()=>{
 assert.deepEqual(Object.values(STATUS_CATALOG).map(x=>x.label),["Queued","Working","Verifying","Needs Review","Deploying","Blocked","On Hold","Closed","Canceled","Idle","Shelved"]);
 const working={...p,worker};const s=presentState(state(working),now);
 assert.equal(s.projects[0].presentationStatus.label,"Working");
 assert.equal(s.issues[0].presentationStatus.label,"Working");
 assert.equal(s.issues[1].presentationStatus.label,"Needs Review");
 assert.equal(s.commandDeck.attention.length,1);
 assert.equal(s.commandDeck.statusCounts.working,1);
 assert.equal(s.commandDeck.statusCounts.needs_review,1);
 assert.equal(status({project:{...p,worker:{...worker,leaseExpiresAt:now}}}),"Verifying");
});
test("release, prior success, source-only, cancellation, intentional holds and idle are truthful",()=>{
 assert.equal(status(),"Queued");
 assert.equal(status({project:{...p,worker:{...worker,phase:"paused",hold:{requiresOwnerResume:true,reason:"Owner paused"}}}}),"On Hold");
 assert.equal(status({project:{...p,worker:{...worker,phase:"failed"}}}),"Blocked");
 assert.equal(status({project:{...p,worker:{...worker,phase:"succeeded"}}}),"Verifying");
 for(const [phase,expected] of [["awaiting_merge","Deploying"],["qualified","Deploying"],["prepared","Deploying"],["publishing","Deploying"],["merged","Verifying"],["verified","Verifying"],["blocked","Blocked"],["restricted","On Hold"]]){
  const project={...p,queueControl:{...p.queueControl,selectedRelease:{issueId:"i",phase}}};assert.equal(status({project}),expected,phase);
 }
 const idle={...p,queueControl:{activeIssueId:null}};assert.equal(projectStatus(state(idle,[]),idle,now).label,"Idle");
 assert.equal(status({project:{...p,status:"shelved"}}),"Shelved");
 assert.equal(issueStatus(state(),{...i,status:"closed"},now).label,"Closed");
 assert.equal(issueStatus(state(),{...i,status:"retired"},now).label,"Canceled");
 assert.equal(issueStatus(state(),{...i,status:"verification_pending"},now).label,"Verifying");
 const project={...p,queueControl:{...p.queueControl,selectedRelease:{issueId:"i",phase:"qualified"}}};assert.equal(status({project,issues:[{...i,release:{plan:{policy:"source-only-after-pm"}}}]}),"Verifying");
});
