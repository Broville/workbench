import test from "node:test";
import assert from "node:assert/strict";
import {patchNotes,authoredPatchNotes,patchNotesView} from "../web/patch-notes.mjs";
import {managerOffice,managerOfficeView} from "../web/manager-office.mjs";
import {fixture,base,at,now,head,main,parent,summary} from "./fixtures/patch-notes.mjs";
const project=(s,id="fictional-project")=>patchNotes(s,{connected:true,now}).projects.find(p=>p.id===id);
const group=s=>project(s).groups[0];
const deliver=f=>{f.merge();f.qualify();if(f.r.releasePlan.policy!=="source-only-after-pm")f.publish();f.verify();return f;};
test("strict authored opt-in and exact revision/candidate",()=>{
 const notes=authoredPatchNotes(summary,{revision:1,candidate:head});
 assert.deepEqual(notes.Added,["A fictional dashboard."]);assert.deepEqual(notes.Removed,["An outdated sample menu."]);assert.deepEqual(notes.Changed,[]);
 assert.equal(authoredPatchNotes(summary,{revision:2,candidate:head}),null);
 assert.equal(authoredPatchNotes({...summary,summary:"Ordinary summary\nAdded: Sample"},{revision:1,candidate:head}),null);
 assert.equal(authoredPatchNotes({...summary,summary:"Patch notes\nUnknown: Sample"},{revision:1,candidate:head}),null);
});
test("unsafe text and links, malformed lines, overflow fail entire block",()=>{
 for(const text of ["<img onerror=alert(1)>","[Link](https://evil.example)","javascript:alert(1)","https://evil.example","file:///Users/demo","/Users/demo/secret","a@b.test","bad\u202Etext","bad\u0000text","x".repeat(241)]){
  assert.equal(authoredPatchNotes({...summary,summary:"Patch notes\nAdded: safe\nFixed: "+text},{revision:1,candidate:head}),null,text);
 }
 assert.equal(authoredPatchNotes({...summary,summary:"Patch notes\nAdded: Good\nnot a category"},{revision:1,candidate:head}),null);
});
test("pending or approved candidate not shipped even with fake closed issue state",()=>{
 const f=fixture();f.i.status="closed";let g=group(f.s);assert.equal(g.status,"candidate");assert.match(g.label,/Not shipped/);
 f.r.status=f.i.pm.status="pending";delete f.r.decision;
 assert.equal(group(f.s).status,"candidate");
 assert.deepEqual(group(f.s).notes.Added,["A fictional dashboard."]);
});
test("unstructured review is evidence-only display, no raw issue or raw changes copied",()=>{
 const f=fixture();f.r.ownerSummary.summary="Ordinary prose";f.r.decision.ownerSummary=structuredClone(f.r.ownerSummary);
 const g=group(f.s);assert.deepEqual(g.notes.Added,[]);assert.equal(JSON.stringify(g).includes("RAW"),false);
});
test("immutable approved summary mismatch omits notes",()=>{
 const f=fixture();f.r.ownerSummary.summary="Patch notes\nAdded: Not approved";
 assert.deepEqual(group(f.s).notes.Added,[]);
});
test("source merge then qualification/publication not live until verification",()=>{
 const f=fixture();f.merge();assert.equal(group(f.s).status,"source_merged");
 f.qualify();assert.equal(group(f.s).status,"source_merged");f.publish();assert.equal(group(f.s).status,"source_merged");f.verify();
 const g=group(f.s);assert.equal(g.status,"live_verified");assert.match(g.detail,/Current live state and device installation are not established/);assert.match(g.rollback,/restoration not recorded/);
 assert.equal(g.version,"Source "+main.slice(0,12));
});
test("actual source-only typed observation never claims deployment or install",()=>{
 const f=deliver(fixture("source-only-after-pm")),g=group(f.s);
 assert.equal(g.status,"source_verified");assert.match(g.detail,/No live deployment or installation/);assert.equal(g.rollback,null);
});
test("actual Site typed observation is historical verified delivery, not current deployment",()=>{
 const f=deliver(fixture("current-main-after-pm"));assert.equal(group(f.s).status,"live_verified");
 assert.match(group(f.s).detail,/private target/);assert.match(group(f.s).rollback,/restoration not recorded/);
});
test("tampered live receipt cannot strengthen exact merge evidence",()=>{
 for(const patch of [{healthy:false},{dataPreserved:false},{accessPreserved:false},{rollbackReleaseId:"release-v2"},{releaseSha:head},{artifactDigest:"f".repeat(64)}]){
  const f=deliver(fixture());Object.assign(f.i.release.verification,patch);assert.equal(group(f.s).status,"source_merged");assert.equal(group(f.s).rollback,null);
 }
});
test("promotion restriction cannot count as live",()=>{
 const f=deliver(fixture());f.r.decision.promotionRestricted=true;assert.equal(group(f.s).status,"source_merged");
});
test("squash or PR closed alone does not establish exact merge",()=>{
 const f=deliver(fixture());f.i.release.merge.parents=[parent];assert.equal(group(f.s).status,"candidate");
 const g=fixture();g.i.external.state="closed";g.i.external.prMerged=true;assert.equal(group(g.s).status,"candidate");
});
test("cross project and forged target rejected",()=>{
 for(const edit of [f=>f.r.projectId="empty-project",f=>f.i.projectId="empty-project",f=>f.r.source.target.sourceUrl="https://unrelated.example",f=>f.r.source.externalId="other",f=>f.r.source.repositoryId="202"]){
  const f=fixture();edit(f);assert.equal(project(f.s).total,0);assert.equal(project(f.s,"empty-project").total,0);
 }
});
test("stale snapshots and missing release evidence do not claim unchanged",()=>{
 const f=fixture();assert.equal(patchNotes(f.s,{connected:false,now}).available,false);assert.equal(patchNotes(f.s,{connected:true,now:now+120001}).available,false);
 f.s.observedAt=at(31);assert.equal(patchNotes(f.s,{connected:true,now}).available,false);
 f.s.observedAt=at(30);f.s.pmReviews=[];assert.equal(project(f.s).total,0);
});
test("evidence-only review cannot become patch notes or a release",()=>{
 const f=fixture();f.r.candidateType="evidence_only";assert.equal(group(f.s).status,"evidence_only");assert.deepEqual(group(f.s).notes.Added,[]);
});
test("superseded candidate excluded; historical verified record retained",()=>{
 const f=fixture();f.i.pm.id="replacement";assert.equal(project(f.s).total,0);
 const h=deliver(fixture());h.i.pm.id="replacement";assert.equal(group(h.s).status,"live_verified");
});
test("same exact release identity groups duplicate reviewed sources and deduplicates notes",()=>{
 const f=deliver(fixture()),i=structuredClone(f.i),r=structuredClone(f.r);
 i.id="issue-2";i.pm.id="review-2";i.release.reviewId="review-2";r.id="review-2";r.issueId=i.id;
 f.s.issues.push(i);f.s.pmReviews.push(r);
 assert.equal(project(f.s).total,1);assert.equal(group(f.s).reviewIds.length,2);assert.deepEqual(group(f.s).notes.Added,["A fictional dashboard."]);
});
test("batch root collects only bound explicit member notes, not companion issue text",()=>{
 const f=fixture(),member={...structuredClone(f.i),id:"companion",batchRootId:f.i.id,draftRevision:2};member.external.externalId="external-2";delete member.pm;
 f.s.issues.push(member);
 f.r.batchIssues=[{issueId:f.i.id,draftRevision:1,externalId:f.i.external.externalId,ownerSummary:{...summary,draftRevision:1}},{issueId:member.id,draftRevision:2,externalId:member.external.externalId,ownerSummary:{...summary,draftRevision:2,summary:"Patch notes\nAdded: A fictional dashboard.\nChanged: A sample label."}}];
 assert.equal(project(f.s).total,1);assert.deepEqual(group(f.s).notes.Added,["A fictional dashboard."]);assert.deepEqual(group(f.s).notes.Changed,["A sample label."]);
 member.projectId="empty-project";assert.deepEqual(group(f.s).notes.Changed,[]);
});
test("duplicate IDs suppress ambiguous ownership and no project crossing",()=>{
 const f=fixture();f.s.pmReviews.push(structuredClone(f.r));assert.equal(project(f.s).total,0);
});
test("future release observation cannot establish historical status",()=>{
 const f=deliver(fixture());f.i.release.observedAt=at(31);assert.equal(group(f.s).status,"candidate");
});
test("projection reads existing owner snapshot without mutation or automatic extra scan",()=>{
 const f=deliver(fixture()),copy=structuredClone(f.s);
 assert.equal(managerOffice(f.s,{connected:true,now}).patchNotes,undefined);
 const m=managerOffice(f.s,{connected:true,now,includePatchNotes:true});assert.equal(m.patchNotes.available,true);assert.deepEqual(f.s,copy);
});
test("view only uses readonly local selector and internal review links; no raw text or hidden action",()=>{
 const f=deliver(fixture()),model=patchNotes(f.s,{connected:true,now});let changed;
 const node=(tag,attrs,...children)=>({tag,attrs,children:children.flat(Infinity).filter(Boolean)});
 const view=patchNotesView(model,{el:node,section:(name,c)=>node("section",{name},c),empty:(a,b)=>node("p",{a,b}),routeHref:(kind,id)=>"#manager/detail/"+kind+"/"+encodeURIComponent(id),selectedProject:"fictional-project",onProjectChange:x=>changed=x});
 const nodes=[];(function walk(v){if(v&&typeof v==="object"&&v.tag){nodes.push(v);v.children.forEach(walk)}})(view);
 assert.ok(nodes.some(n=>n.tag==="h4"&&n.attrs.text==="Added"));assert.ok(nodes.some(n=>n.tag==="h4"&&n.attrs.text==="Removed"));
 assert.ok(nodes.filter(n=>n.tag==="a").every(n=>n.attrs.href.startsWith("#manager/detail/reviews/")));
 assert.equal(nodes.some(n=>["form","button","script","iframe","img"].includes(n.tag)),false);
 const select=nodes.find(n=>n.tag==="select");select.attrs.onChange({target:{value:"empty-project"}});assert.equal(changed,"empty-project");
 assert.equal(JSON.stringify(view).includes("RAW"),false);
});
test("skill-aligned credential, path, markup and nonprintable safeguards",()=>{
 const forbidden=["Bearer fictional-example","ghp_fictional_credential","sk-example12345678","AKIAABCDEFGHIJKLMNOP","token: fictional","password = fictional","folder/example/other","C:\\demo\\file","[sample]","{sample}","\x60sample\x60","trailing ","nonbreaking\u00a0space"];
 for(const text of forbidden)assert.equal(authoredPatchNotes({...summary,summary:"Patch notes\nFixed: "+text},{revision:1,candidate:head}),null,text);
 const valid=authoredPatchNotes({...summary,summary:"Patch notes\nSecurity: Improved ordinary authentication checks."},{revision:1,candidate:head});
 assert.deepEqual(valid.Security,["Improved ordinary authentication checks."]);
});
test("same outcome in two categories fails authored block; cross-record conflicts withheld",()=>{
 assert.equal(authoredPatchNotes({...summary,summary:"Patch notes\nAdded: Same outcome.\nFixed: same outcome."},{revision:1,candidate:head}),null);
 const same=authoredPatchNotes({...summary,summary:"Patch notes\nAdded: Same outcome.\nAdded: same outcome."},{revision:1,candidate:head});
 assert.deepEqual(same.Added,["Same outcome."]);
 const f=deliver(fixture()),i=structuredClone(f.i),r=structuredClone(f.r);
 i.id="issue-2";i.pm.id="review-2";i.release.reviewId="review-2";r.id="review-2";r.issueId=i.id;
 r.ownerSummary.summary="Patch notes\nFixed: A fictional dashboard.";r.decision.ownerSummary=structuredClone(r.ownerSummary);
 f.s.issues.push(i);f.s.pmReviews.push(r);
 assert.equal(group(f.s).notesConflict,true);assert.deepEqual(group(f.s).notes.Added,[]);
 assert.ok(!group(f.s).notes.Fixed.includes("A fictional dashboard."));
});

test("Patch Notes leads with its own heading and provenance; other Manager views keep metrics",()=>{
 const f=deliver(fixture()),m=managerOffice(f.s,{connected:true,now,includePatchNotes:true});
 const el=(tag,attrs,...children)=>({tag,attrs,children:children.flat(Infinity).filter(Boolean)});
 const helpers={el,head:(title,sub)=>el("header",{title,sub}),section:(title,content)=>el("section",{title},content),empty:(title,copy)=>el("div",{title,copy}),link:()=>null,routeHref:(kind,id)=>"#manager/detail/"+kind+"/"+id,onProjectChange:()=>{}};
 const patch=managerOfficeView(m,{...helpers,view:"patchNotes"});
 assert.equal(patch[0].attrs.title,"Patch notes");
 assert.match(patch[1].attrs.text,/Owner snapshot/);
 assert.ok(!patch.some(n=>n.attrs.class==="manager-header"));
 const today=managerOfficeView(m,{...helpers,view:"today"});
 assert.equal(today[0].attrs.title,"Manager’s Office");
 assert.ok(today.some(n=>n.attrs.class==="manager-header"));
 const stale=managerOfficeView({available:false,reason:"stale"},{...helpers,view:"patchNotes"});
 assert.equal(stale[0].attrs.title,"Patch notes");assert.equal(stale[1].attrs.title,"Status unavailable");
});
