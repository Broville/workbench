import test from "node:test";import assert from "node:assert/strict";
import {LocalDatabase} from "../server/local-store.mjs";import {reviewIdentifiers,lookupReview} from "../server/review-ids.mjs";
test("review references globally unique, collision-safe, retained across concurrent reads and revisions; never approval authority",async()=>{
 const d=new LocalDatabase(":memory:"),s={issues:[{id:"a",projectId:"p",draftRevision:1,title:"Same Title",status:"draft"}],reviews:[{id:"b",projectId:"q",title:"Other",status:"pending"}],questions:[{id:"c",projectId:"p",title:"Same Title",status:"pending"}]};let n=0;const pick=()=>Math.floor(n++/2);
 const [a,b]=await Promise.all([reviewIdentifiers(d,s,pick),reviewIdentifiers(d,s,pick)]);assert.deepEqual(a,b);const codes=[a.issues[0].displayId,a.reviews[0].displayId,a.questions[0].displayId];assert.equal(new Set(codes).size,3);for(const c of codes)assert.match(c,/^[A-Z]{3}-\d{4}$/);
 assert.equal((await lookupReview(d,s,"p",codes[0].toLowerCase())).id,"a");await assert.rejects(lookupReview(d,s,"p",codes[1]),/not found/);await assert.rejects(lookupReview(d,s,"p","Same Title"),/Ambiguous/);
 const changed=structuredClone(s);changed.issues[0].draftRevision=2;const next=await reviewIdentifiers(d,changed,pick);assert.notEqual(next.issues[0].displayId,codes[0]);assert.equal((await lookupReview(d,changed,"p",codes[0])).historical,true);assert.equal((await lookupReview(d,changed,"p",next.issues[0].displayId)).revision,2);d.close();
});
