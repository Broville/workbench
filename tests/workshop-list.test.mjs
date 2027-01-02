import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const fixture={
 workshopSessions:[
  {id:"chat-a",projectId:"p1",title:"Conversation A",updatedAt:"2026-12-29T01:00:00Z",revision:3,sequence:2,generated:[],generationHistory:[],replyClaim:{reporterId:"fixture-private",expiresAt:"2026-12-29T07:00:00Z"}},
  {id:"chat-b",projectId:"p2",title:"Conversation B",updatedAt:"2026-12-29T03:00:00Z",revision:1,sequence:0,generated:[],generationHistory:[]}
 ],
 reviews:[
  {id:"linked-exact",projectId:"p1",title:"Actual linked visual",mode:"workshop",status:"pending",updatedAt:"2026-12-29T04:00:00Z"},
  {id:"standalone",projectId:"p1",title:"Standalone visual",mode:"workshop",status:"draft",updatedAt:"2026-12-29T02:00:00Z"},
  {id:"cross-project",projectId:"p2",title:"Same title as A",mode:"workshop",status:"pending",updatedAt:"2026-12-29T00:00:00Z"},
  {id:"historic",projectId:"p1",title:"Recorded direction",mode:"workshop",status:"decided",updatedAt:"2026-12-29T05:00:00Z"},
  {id:"not-workshop",projectId:"p1",title:"Ordinary review",status:"pending",updatedAt:"2026-12-29T05:00:00Z"}
 ],
 workshopMessages:[
  {sessionId:"chat-a",projectId:"p1",reviewId:"linked-exact"},
  {sessionId:"chat-a",projectId:"p1",reviewId:"linked-exact"},
  {sessionId:"chat-a",projectId:"p1",reviewId:"cross-project"},
  {sessionId:"nonexistent",projectId:"p1",reviewId:"standalone"},
  {sessionId:"chat-b",projectId:"p1",reviewId:"standalone"},
  {sessionId:"chat-a",projectId:"p1",reviewId:"historic"}
 ]
};
test("legacy conversation list is no longer an active projection; genuine visual reviews are uniquely actionable",async()=>{
 const {emptyState}=await import('../core/state.mjs'),{presentState}=await import('../core/status.mjs'),{pendingReviewEntries}=await import('../web/activity.mjs'),{reviewHistoryIndex}=await import('../core/review-history.mjs');
 const state={...emptyState(),...structuredClone(fixture),projects:['p1','p2'].map(id=>({id,name:id,status:'active'}))};
 const active=presentState(state,'2026-12-29T06:00:00Z');
 assert.deepEqual(active.workshopSessions,[]);assert.deepEqual(active.workshopMessages,[]);
 const rows=pendingReviewEntries(active);
 assert.deepEqual(rows.map(r=>r.targetId).sort(),['cross-project','linked-exact','not-workshop']);
 assert.ok(rows.every(r=>r.kind==='visual'));assert.equal(new Set(rows.map(r=>r.targetId)).size,rows.length);
 const hist=presentState(state,'2026-12-29T06:00:00Z',{history:true});
 assert.deepEqual(hist.workshopSessions.map(({id,projectId,title,revision,sequence,generated,generationHistory,available,responseStatus,newDecisions,newDiscussion})=>({id,projectId,title,revision,sequence,generated,generationHistory,available,responseStatus,newDecisions,newDiscussion})),state.workshopSessions.map(({id,projectId,title,revision,sequence,generated,generationHistory})=>({id,projectId,title,revision,sequence,generated,generationHistory,available:false,responseStatus:"Historical Conversation",newDecisions:0,newDiscussion:0})));
 assert.ok(hist.workshopSessions.every(w=>!Object.hasOwn(w,"replyClaim")&&!Object.hasOwn(w,"liveResponse")&&!Object.hasOwn(w,"liveHistory")));assert.deepEqual(hist.workshopMessages,state.workshopMessages);assert.deepEqual(state.workshopSessions,fixture.workshopSessions);
 assert.ok(reviewHistoryIndex(hist).some(h=>h.recordId==='historic'&&h.kind==='visual'));
 assert.equal(state.reviews.find(r=>r.id==='historic').status,'decided');
});
test("web and native expose visual preferences and legacy routes, not a standalone Workshop",()=>{
 const web=readFileSync(new URL('../web/app.js',import.meta.url),'utf8');
 const native=readFileSync(new URL('../mac/Sources/Store.swift',import.meta.url),'utf8');
 const views=readFileSync(new URL('../mac/Sources/Views.swift',import.meta.url),'utf8');
 assert.doesNotMatch(web,/function workshops\(|workshopListEntries\(data\)|workshop-composer|data-workshop-id/);
 assert.match(web,/Historical Workshop/);assert.match(web,/Review Details/);
 assert.doesNotMatch(native.split('\n').find(x=>x.startsWith('enum Section:')),/workshops|capture/);
 assert.match(native,/case "workshops":selectLegacyWorkshop/);
 assert.match(views,/Request Issue/);
});
