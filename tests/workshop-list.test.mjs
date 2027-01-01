import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const fixture={
 workshopSessions:[
  {id:"chat-a",projectId:"p1",title:"Conversation A",updatedAt:"2026-12-29T01:00:00Z",responseStatus:"Agent Replied",available:true},
  {id:"chat-b",projectId:"p2",title:"Conversation B",updatedAt:"2026-12-29T03:00:00Z",responseStatus:"Waiting For Agent",available:true}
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
test("one exact, latest-first workshop list keeps legitimate visual direction accessible without duplicate standalone entry",async()=>{
 const {workshopListEntries}=await import("../web/workshop-list.mjs");
 const rows=workshopListEntries(fixture);
 assert.deepEqual(rows.map(r=>r.id),["chat-a","chat-b","standalone","cross-project"]);
 assert.deepEqual(rows[0].reviewIds,["linked-exact"]);
 assert.equal(rows[0].projectId,"p1");
 assert.match(rows[0].status,/Awaiting Visual Direction/);
 assert.match(rows[0].status,/Agent Replied/);
 assert.equal(rows[2].status,"Saved Draft");
 assert.equal(fixture.reviews.find(r=>r.id==="historic").status,"decided");
 assert.deepEqual(workshopListEntries({}),[]);
});
test("web and native render one unified projection, not redundant section or Open Workshop actions",()=>{
 const web=readFileSync(new URL("../web/app.js",import.meta.url),"utf8");
 const native=readFileSync(new URL("../mac/Sources/Views.swift",import.meta.url),"utf8");
 const list=web.slice(web.indexOf("function workshops(){"),web.indexOf("function workshopThread("));
 assert.match(list,/workshopListEntries\(data\)/);
 assert.doesNotMatch(list,/Current Visual Workshops|Open Workshop|section\('Conversations'/);
 assert.match(list,/data-workshop-id/);
 const nativeList=native.slice(native.indexOf("case .workshops:",native.indexOf("struct MiddlePane:")),native.indexOf("case .activity:",native.indexOf("struct MiddlePane:")));
 assert.match(nativeList,/m\.workshopRows/);
 assert.doesNotMatch(nativeList,/Current Visual Workshops|state\.workshopSessions|state\.reviews\.filter/);
});
