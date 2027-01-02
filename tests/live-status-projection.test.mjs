import test from 'node:test';
import assert from 'node:assert/strict';
import {presentState} from '../core/status.mjs';
import {eventView} from '../web/activity.mjs';
const now='2027-01-02T03:40:00Z',before='2027-01-02T03:39:00Z',later='2027-01-02T03:41:00Z';
const project=(id,activeIssueId=null,extra={})=>({id,name:id,status:'active',queueControl:{activeIssueId,queuedCount:0,pendingDrafts:0},...extra});
const issue=(id,projectId,status='open',extra={})=>({id,projectId,title:id,status,queued:false,...extra});
const state=(projects,issues,workstreams=[],events=[])=>({projects,issues,workstreams,reviews:[],pmReviews:[],questions:[],events});
const rows=(s,key)=>s.commandDeck.statusItems.filter(x=>x.presentationStatus.key===key).map(x=>x.id).sort();
function assertMembership(s){for(const [key,n] of Object.entries(s.commandDeck.statusCounts))assert.equal(rows(s,key).length,n,key);assert.equal(new Set(s.commandDeck.statusItems.map(x=>x.id)).size,s.commandDeck.statusItems.length);}

test('reported screenshot: selected but unstarted issues are waiting, missing source receipt is blocked; all counts have exact rows',()=>{
 const s=presentState(state([project('a','a1'),project('b','b1')],[issue('a1','a'),issue('b1','b'),issue('a2','a','open',{queued:true}),issue('legacy','a','verification_pending')]),now);
 assert.equal(s.commandDeck.statusCounts.verifying,0,'unmaterialized draft must not be active verification');assert.deepEqual(rows(s,'queued'),['a1','a2','b1']);assert.deepEqual(rows(s,'blocked'),['legacy']);assert.equal(s.commandDeck.statusCounts.verifying,0);assert.equal(s.commandDeck.statusCounts.working,0);assert.equal(s.commandDeck.progress.filter(x=>x.activeEvidence).length,0);assertMembership(s);
});
test('fresh exact scoped blocker overrides unstarted selection, but not a retained live worker or another issue',()=>{
 const selected=issue('a1','a','open',{selectedAt:before});const other=issue('a2','a','open',{queued:true});const stream={id:'issue:a1',projectId:'a',title:'a1',status:'blocked',nextStep:'Waiting for verified matching product capability',evidenceUrl:'https://example.test/issues/123',reporterId:'agent',reportSource:'agent-report',updatedAt:now};
 const raw=state([project('a','a1')],[selected,other],[stream]);const s=presentState(raw,now);assert.equal(s.projects[0].presentationStatus.key,'blocked','fresh scoped dependency blocker must be visible');assert.deepEqual(rows(s,'blocked'),['a1']);assert.deepEqual(rows(s,'queued'),['a2']);assert.equal(s.projects[0].presentationStatus.reason,stream.nextStep);assert.equal(s.commandDeck.progress[0].activeEvidence,false);assertMembership(s);
 const stale={...stream,updatedAt:'2027-01-01T00:00:00Z'};assert.deepEqual(rows(presentState({...raw,workstreams:[stale]},now),'queued'),['a1','a2']);
 const live={taskId:'a1',runId:'r',generation:1,phase:'running',lastHeartbeatAt:now,leaseExpiresAt:later};raw.projects[0].worker=live;const a=presentState(raw,now);assert.deepEqual(rows(a,'working'),['a1']);assert.equal(a.commandDeck.progress[0].activeEvidence,true);const b=presentState(raw,later);assert.deepEqual(rows(b,'verifying'),['a1']);assert.equal(b.commandDeck.progress[0].activeEvidence,false);assertMembership(b);
});
test('planned batch counts one exact membership, active batch counts one, closure remains closed and historical event does not inherit live queue',()=>{
 const target={identity:{provider:'github',externalId:'123'},sourceUrl:'https://github.com/example/repo'};
 const planned=['b1','b2'].map((id,n)=>issue(id,'p','open',{queued:true,position:n+1,plannedBatchId:'plan',target,title:id,body:'body',draftRevision:1,approval:{authority:'authenticated-instance-owner',draftRevision:1,title:id,body:'body',target},external:{provider:'github',repositoryId:'123',externalId:String(200+n),state:'open'}}));
 const p=project('p','r',{...target,queueControl:{activeIssueId:'r',queuedCount:2,activeBatch:{rootIssueId:'r',issueIds:['r','r2']},plannedBatches:[{id:'plan',issueIds:['b1','b2'],target,reason:'compatible',original:planned.map(x=>({issueId:x.id,draftRevision:1,providerIssueId:x.external.externalId}))}]}});
 const ev={id:'e',projectId:'p',entityId:'r',type:'agent.issue.adapter',status:'open',summary:'Verified provider issue open; canonical identity retained',title:'r',createdAt:before,evidenceUrl:'https://example.test'};
 const raw=state([p],[issue('r','p'),issue('r2','p','open',{batchRootId:'r'}),...planned,issue('closed','p','closed')],[],[ev]);const s=presentState(raw,now);assert.equal(s.events[0].presentationStatus.label,'Issue Open','historical provider receipt is not live queued state');assert.deepEqual(rows(s,'queued'),['plan','r']);assert.deepEqual(s.commandDeck.statusItems.find(x=>x.id==='plan').issueIds,['b1','b2']);assert.deepEqual(s.commandDeck.statusItems.find(x=>x.id==='r').issueIds,['r','r2']);assert.deepEqual(rows(s,'closed'),['closed']);assert.equal(s.events[0].presentationStatus.label,'Issue Open');assert.equal(eventView(s.events[0],s).currentStep,'');assert.equal(raw.events[0].status,'open');assertMembership(s);
});

test('genuine active release/checking, pending owner gate, and waiting selected item remain distinct',()=>{
 const a=project('a','a1',{queueControl:{activeIssueId:'a1',selectedRelease:{issueId:'a1',phase:'publishing'}}});
 const b=project('b','b1',{ciMonitor:{current:{job:{status:'pending',route:{issueId:'b1'}}}}});
 const c=project('c','c1'),d=project('d','d1');const raw=state([a,b,c,d],[issue('a1','a'),issue('b1','b'),issue('c1','c','open',{pm:{id:'pm',candidate:'head',status:'pending'},external:{prHead:'head'}}),issue('d1','d')]);
 raw.pmReviews=[{id:'pm',projectId:'c',issueId:'c1',candidate:'head',status:'pending',source:{provider:'github'}}];
 const s=presentState(raw,now);assert.deepEqual(rows(s,'deploying'),['a1']);assert.deepEqual(rows(s,'verifying'),['b1']);assert.deepEqual(rows(s,'needs_review'),['c1']);assert.deepEqual(rows(s,'queued'),['d1']);assert.deepEqual(s.commandDeck.progress.filter(x=>x.activeEvidence).map(x=>x.id),['a1','b1']);assertMembership(s);
});

test('historical receipt labels never turn completed or unclassified past observations into active Verifying',()=>{const statuses=[['verified','Verified'],['recorded','Recorded'],['observed','Reported'],['merged','Merged'],['draft','Draft'],['approved','Approved'],['running','Running'],['verification_pending','Reconciliation Pending']];const events=statuses.map(([status],n)=>({id:String(n),status,type:'agent.event',summary:'Historical observation',createdAt:before}));const out=presentState(state([],[],[],events),now);assert.deepEqual(out.events.map(x=>x.presentationStatus.label),statuses.map(x=>x[1]));assert.deepEqual(events.map(x=>x.status),statuses.map(x=>x[0]));});
