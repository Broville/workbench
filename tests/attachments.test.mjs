import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {deflateSync} from "node:zlib";
import jpeg from "jpeg-js";
import {validateAttachment,normalizeFiles,sha256,CHUNK_BYTES} from "../core/attachment-validation.mjs";
import {AttachmentStore} from "../server/attachments.mjs";
import {LocalDatabase} from "../server/local-store.mjs";
import {SqlStore,actionSelectors} from "../server/store.mjs";
import {createWorker} from "../server/worker.mjs";
import {applyAction,demoState} from "../core/state.mjs";
import {decisionInbox} from "../core/decisions.mjs";
const crc=b=>{let c=0xffffffff;for(const x of b){c^=x;for(let n=0;n<8;n++)c=c&1?(c>>>1)^0xedb88320:c>>>1}return (c^0xffffffff)>>>0};
function chunk(name,data){const x=Buffer.concat([Buffer.from(name),data]),n=Buffer.alloc(4),c=Buffer.alloc(4);n.writeUInt32BE(data.length);c.writeUInt32BE(crc(x));return Buffer.concat([n,x,c])}
function png(w=4,h=3,color=33,filter=0){const head=Buffer.alloc(13);head.writeUInt32BE(w,0);head.writeUInt32BE(h,4);head[8]=8;head[9]=2;const raw=Buffer.alloc((w*3+1)*h,color);for(let y=0;y<h;y++)raw[y*(w*3+1)]=filter;return new Uint8Array(Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",head),chunk("IDAT",deflateSync(raw)),chunk("IEND",Buffer.alloc(0))]))}
const file=async(name,mime,b)=>({name,mime,size:b.length,sha256:await sha256(b)});
const source=(projectId,kind,sourceId)=>({projectId,kind,sourceId});
const base=()=>{const s=demoState();s.projects[0].identity={provider:"local",externalId:"fictional-atlas"};s.projects[1].identity={provider:"local",externalId:"fictional-forge"};return s};
function setup(){const db=new LocalDatabase(":memory:");db.seedLegacy(base());return {db,store:new SqlStore(db),attachments:new AttachmentStore(db)}}
async function upload(a,key,scope,inputs){const files=await Promise.all(inputs.map(async([n,m,b])=>file(n,m,b))),p=await a.prepare({key,scope,files});for(let j=0;j<p.files.length;j++){const f=p.files[j],bytes=inputs[j][2];for(let i=0;i<f.chunks;i++)await a.chunk({setId:p.id,fileId:f.id,index:i,base64:Buffer.from(bytes.subarray(i*CHUNK_BYTES,(i+1)*CHUNK_BYTES)).toString("base64")});await a.finish({setId:p.id,fileId:f.id})}return a.seal({setId:p.id,digest:p.digest})}
async function action(store,type,payload){const a={type,payload};const s=await store.readMutation(actionSelectors(a));const n=applyAction(s,{...a,revision:s.revision});if(n!==s)assert.ok(await store.commit(s,n));return store.readSnapshot()}
test("PNG CRC, decompressed rows and actual baseline/progressive JPEG pixel decoding; MIME/size/active PDF/text denial",async()=>{
 const p=png();assert.deepEqual(await validateAttachment(await file("sample.png","image/png",p),p),{width:4,height:3});
 const bad=p.slice();bad[30]^=1;await assert.rejects(validateAttachment(await file("bad.png","image/png",bad),bad),/checksum/);
 const badFilter=png(4,3,1,7);await assert.rejects(validateAttachment(await file("bad.png","image/png",badFilter),badFilter),/row filter/);
 const rgb=Buffer.alloc(12*8*4,128),j=new Uint8Array(jpeg.encode({data:rgb,width:12,height:8},80).data);
 const progressive=new Uint8Array(await readFile(new URL("./fixtures/fictional-progressive.jpg",import.meta.url)));for(const b of [j,progressive]){assert.deepEqual(await validateAttachment(await file("fixture.jpg","image/jpeg",b),b),{width:12,height:8});const t=b.slice(0,-2);await assert.rejects(validateAttachment(await file("bad.jpg","image/jpeg",t),t),/JPEG/)}
 await assert.rejects(validateAttachment(await file("lie.jpg","image/jpeg",p),p),/JPEG/);
 const t=new TextEncoder().encode("fictional text\n");assert.deepEqual(await validateAttachment(await file("memo.md","text/markdown",t),t),{});
 const invalid=new Uint8Array([0,1,255]);await assert.rejects(validateAttachment(await file("bad.txt","text/plain",invalid),invalid));
 const pdf=new TextEncoder().encode("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\nxref\n0 2\n0000000000 65535 f\n0000000009 00000 n\ntrailer\n<< /Root 1 0 R >>\nstartxref\n48\n%%EOF\n");assert.deepEqual(await validateAttachment(await file("document.pdf","application/pdf",pdf),pdf),{});
 const active=new TextEncoder().encode(new TextDecoder().decode(pdf).replace("/Catalog","/Catalog /#4aavaScript (x)"));await assert.rejects(validateAttachment(await file("active.pdf","application/pdf",active),active),/Active/);
 assert.throws(()=>normalizeFiles([{name:"bad.svg",mime:"image/svg+xml",size:5,sha256:"a".repeat(64)}]),/Unsupported/);
 assert.throws(()=>normalizeFiles(Array.from({length:6},()=>({name:"x.txt",mime:"text/plain",size:1,sha256:"a".repeat(64)}))),/1–5/);
 assert.throws(()=>normalizeFiles([{name:"x.txt",mime:"text/plain",size:5*1024*1024+1,sha256:"a".repeat(64)}]),/size/);
});
test("legacy bounded JPEG padding, extended sequential, EXIF raw dimensions and exact private bytes",async()=>{
 const raw=Buffer.alloc(12*8*4,128),baseline=Buffer.from(jpeg.encode({data:raw,width:12,height:8},80).data),progressive=Buffer.from(await readFile(new URL("./fixtures/fictional-progressive.jpg",import.meta.url)));
 const extended=Buffer.from(baseline);extended[extended.indexOf(Buffer.from([255,192]))+1]=193;
 // Valid little-endian EXIF orientation 6, raw 12×8 pixels remain unchanged, preview rotates to 8×12.
 const app1=Buffer.from("ffe1002245786966000049492a0008000000010012010300010000000600000000000000","hex"),rotated=Buffer.concat([baseline.subarray(0,2),app1,baseline.subarray(2)]);
 for(const input of [baseline,progressive,extended,rotated]){
  for(const pad of [Buffer.alloc(0),Buffer.alloc(7),Buffer.concat([Buffer.alloc(4096),Buffer.alloc(64,255)]),Buffer.alloc(65536,255)]){
   const bytes=Buffer.concat([input,pad]);assert.deepEqual(await validateAttachment(await file("accepted.jpg","image/jpeg",bytes),bytes),{width:12,height:8});
  }
 }
 const fake=Buffer.from(baseline),sos=fake.indexOf(Buffer.from([255,218]));fake.fill(0,sos+2+fake.readUInt16BE(sos+2),fake.length-2);
 for(const rejected of [fake,Buffer.concat([baseline,Buffer.alloc(65537)]),Buffer.concat([baseline,Buffer.from("script")]),Buffer.concat([baseline,progressive]),baseline.subarray(0,-2),Buffer.concat([baseline.subarray(0,-70),Buffer.from([255,217])])]){
  await assert.rejects(validateAttachment(await file("rejected.jpg","image/jpeg",rejected),rejected),/JPEG/);
 }
 const {db,store,attachments:a}=setup(),padded=Buffer.concat([rotated,Buffer.alloc(7)]),scope=source("atlas","request","workbench:legacy-jpeg");
 const invalid=Buffer.concat([baseline,Buffer.from([0,255,1])]),invalidSet=await a.prepare({key:"invalid-trailer",scope:source("atlas","request","workbench:invalid-trailer"),files:[await file("invalid.jpg","image/jpeg",invalid)]});
 await a.chunk({setId:invalidSet.id,fileId:invalidSet.files[0].id,index:0,base64:invalid.toString("base64")});await assert.rejects(a.finish({setId:invalidSet.id,fileId:invalidSet.files[0].id}),/JPEG/);await assert.rejects(a.seal({setId:invalidSet.id,digest:invalidSet.digest}),/Verify every/);assert.equal((await a.status(invalidSet.id)).state,"staged");
 const uploaded=await upload(a,"legacy-jpeg",scope,[["rotated.jpg","image/jpeg",padded],["progressive.jpg","image/jpeg",Buffer.concat([progressive,Buffer.alloc(65536)])]]);
 let s=await action(store,"intake.request",{projectId:"atlas",channel:"workbench",sourceId:"legacy-jpeg",text:"Synthetic padded request",artifactIds:uploaded.files.map(f=>f.id)}),issue=s.issues.find(x=>x.requestId==="workbench:legacy-jpeg");
 assert.equal(s.artifactBindings.find(x=>x.id===uploaded.files[0].id).sha256,await sha256(padded));
 assert.deepEqual(Buffer.from((await a.readArtifact(uploaded.files[0].id)).bytes),padded);
 const feedback=await upload(a,"padded-feedback",source("atlas","issue_feedback",issue.id+":1"),[["feedback.jpg","image/jpeg",Buffer.concat([progressive,Buffer.alloc(123)])]]);
 s=await action(store,"issue.feedback",{projectId:"atlas",issueId:issue.id,draftRevision:1,feedback:"Revise fictional scope",artifactIds:[feedback.files[0].id]});assert.deepEqual(s.issues.find(x=>x.id===issue.id).feedbackArtifacts,[feedback.files[0].id]);
 s=await action(store,"issue.revise",{projectId:"atlas",issueId:issue.id,draftRevision:1,title:"Revised",body:"Fictional exact approved scope"});issue=s.issues.find(x=>x.id===issue.id);
 s=await action(store,"issue.approve",{projectId:"atlas",issueId:issue.id,draftRevision:issue.draftRevision,title:issue.title,body:issue.body});
 assert.equal(s.issues.find(x=>x.id===issue.id).status,"open");assert.deepEqual(s.intakes.find(x=>x.id===issue.requestId).input.artifactIds,uploaded.files.map(f=>f.id));assert.deepEqual(Buffer.from((await a.readArtifact(feedback.files[0].id)).bytes),Buffer.concat([progressive,Buffer.alloc(123)]));db.close();
});
test("private attachment chunks exact, resumption, sealing, owner reader isolation, abandon only staged and source binding",async()=>{
 const {db,store,attachments:a}=setup(),raw=new TextEncoder().encode("sample ".repeat(20000)),f=await file("large.txt","text/plain",raw),scope=source("atlas","request","chat:fixture-1");
 let set=await a.prepare({key:"request-a",scope,files:[f]});
 assert.equal(set.files[0].chunks,Math.ceil(raw.length/CHUNK_BYTES));let fId=set.files[0].id;
 await assert.rejects(a.seal({setId:set.id,digest:set.digest}),/Verify every/);
 await assert.rejects(a.readArtifact(fId),/unavailable/);
 const first={setId:set.id,fileId:fId,index:0,base64:Buffer.from(raw.subarray(0,CHUNK_BYTES)).toString("base64")};
 assert.equal((await a.chunk(first)).duplicate,false);assert.equal((await a.chunk(first)).duplicate,true);
 const altered=Buffer.from(raw.subarray(0,CHUNK_BYTES));altered[0]^=1;await assert.rejects(a.chunk({...first,base64:altered.toString("base64")}),/immutable/);
 await assert.rejects(a.finish({setId:set.id,fileId:fId}),/incomplete/);
 const replay=await a.prepare({key:"request-a",scope,files:[f]});assert.equal(replay.id,set.id);assert.deepEqual(replay.files[0].received,[0]);await assert.rejects(a.prepare({key:"request-a",scope:source("forge","request","chat:fixture-1"),files:[f]}),/changed source/);
 for(let n=1;n<set.files[0].chunks;n++)await a.chunk({...first,index:n,base64:Buffer.from(raw.subarray(n*CHUNK_BYTES,(n+1)*CHUNK_BYTES)).toString("base64")});
 assert.equal((await a.finish({setId:set.id,fileId:fId})).verified,true);assert.equal((await a.finish({setId:set.id,fileId:fId})).duplicate,true);
 const before=await store.currentRevision(),sealed=await a.seal({setId:set.id,digest:set.digest});assert.equal(sealed.state,"sealed");assert.equal(await store.currentRevision(),before+1);assert.equal((await a.seal({setId:set.id,digest:set.digest})).state,"sealed");assert.equal(await store.currentRevision(),before+1);
 assert.deepEqual((await a.readArtifact(fId)).bytes,raw);await assert.rejects(a.abandon({setId:set.id}),/immutable/);
 const snapshot=await store.readSnapshot();assert.equal(snapshot.artifactBindings[0].scope.sourceId,"chat:fixture-1");assert.equal(JSON.stringify(snapshot).includes(first.base64),false);
 await assert.rejects(action(store,"intake.request",{projectId:"forge",channel:"chat",sourceId:"fixture-1",text:"wrong",artifactIds:[fId]}),/another source/);
 const s=await action(store,"intake.request",{projectId:"atlas",channel:"chat",sourceId:"fixture-1",text:"- One\n- Two",artifactIds:[fId]});assert.equal(s.issues.length,2);assert.deepEqual(s.intakes[0].input.artifactIds,[fId]);
 const other=await a.prepare({key:"abandoned",scope,files:[f]});const c={...first,setId:other.id,fileId:other.files[0].id};await a.chunk(c);assert.equal((await a.abandon({setId:other.id})).abandoned,true);assert.equal((await a.status(other.id)).state,"abandoned");await assert.rejects(a.chunk(c),/not staged/);
 await assert.rejects(store.rollbackSnapshot(),/Cannot downgrade/);
 db.close();
});
test("private routes enforce existing owner auth, no cross-origin writes or preseal byte reads; immutable exact download",async()=>{
 const {db}=setup(),w=createWorker({verify:async r=>r.headers.get("x-role")==="owner",reporter:async r=>r.headers.get("x-role")==="reporter"?{projects:["atlas"],types:["progress"],workstreams:[],id:"fictional",label:"Fixture"}:null});
 const req=(path,role,body,origin)=>new Request("https://example.com"+path,{method:body?"POST":"GET",headers:{"x-role":role,...body?{"content-type":"application/json"}:{},...origin?{origin}:{}},body:body?JSON.stringify(body):undefined}),go=(path,role,body,origin)=>w.fetch(req(path,role,body,origin),{DB:db});
 const bytes=png(),meta=await file("sample.png","image/png",bytes),input={key:"web-1",scope:source("atlas","review","fixture-review"),files:[meta]};
 for(const role of ["anonymous","reporter","reader"])assert.equal((await go("/api/attachments/prepare",role,input)).status,403);
 assert.equal((await go("/api/attachments/prepare","owner",input,"https://other.example")).status,403);
 const s=await(await go("/api/attachments/prepare","owner",input)).json(),fid=s.files[0].id;
 assert.equal((await go("/api/attachments/files/"+fid,"owner")).status,404);
 assert.equal((await go("/api/attachments/chunk","owner",{setId:s.id,fileId:fid,index:0,base64:Buffer.from(bytes).toString("base64")})).status,200);
 assert.equal((await go("/api/attachments/finish","owner",{setId:s.id,fileId:fid})).status,200);
 assert.equal((await go("/api/attachments/seal","owner",{setId:s.id,digest:s.digest})).status,200);
 for(const role of ["anonymous","reporter","reader"])assert.equal((await go("/api/attachments/files/"+fid,role)).status,403);
 const image=await go("/api/attachments/files/"+fid,"owner");assert.equal(image.headers.get("content-type"),"image/png");assert.equal(image.headers.get("cache-control"),"private, no-store");assert.deepEqual(new Uint8Array(await image.arrayBuffer()),bytes);
 const download=await go("/api/attachments/files/"+fid+"?download=1","owner");assert.equal(download.headers.get("content-type"),"application/octet-stream");assert.match(download.headers.get("content-disposition"),/^attachment/);assert.deepEqual(new Uint8Array(await download.arrayBuffer()),bytes);
 db.close();
});
test("workshop draft resumption, immutable global visual IDs, grades independent of choice and history/reader projection",async()=>{
 const {db,store,attachments:a}=setup(),draftId="design-fixture",scope=source("atlas","review",draftId),set=await upload(a,"art-set",scope,[["a.png","image/png",png(4,3,11)],["b.png","image/png",png(4,3,99)]]);
 const opts=set.files.map((f,n)=>({artifactId:f.id,label:"Direction "+(n+1),description:"Fictional original raster"}));
 let s=await action(store,"review.workshop_save",{projectId:"atlas",draftId,draftRevision:0,title:"Compare fixture",description:"Choose direction",options:opts});
 let r=s.reviews.find(x=>x.mode==="workshop");assert.equal(r.status,"draft");const ids=r.options.map(o=>o.id);assert.equal(new Set(ids).size,2);assert.ok(ids.every(id=>id.startsWith("V-")));
 s=await action(store,"review.workshop_save",{projectId:"atlas",draftId,draftRevision:1,title:"Compare fixture",description:"Updated draft",options:opts});r=s.reviews.find(x=>x.id===r.id);assert.deepEqual(r.options.map(o=>o.id),ids);
 await assert.rejects(action(store,"review.workshop_save",{projectId:"forge",draftId:"other",draftRevision:0,title:"Wrong project",options:opts}),/another source/);
 s=await action(store,"review.workshop_publish",{id:r.id,draftRevision:2});
 const ratings=[{optionId:ids[0],grade:"A++",notes:"High rating"},{optionId:ids[1],grade:"F",notes:"Intentional chosen direction"}];
 s=await action(store,"review.workshop_rate",{id:r.id,draftRevision:2,ratingRevision:0,ratings,optionId:ids[1],notes:"Draft note"});assert.equal(s.reviews.find(x=>x.id===r.id).status,"pending");
 await assert.rejects(action(store,"review.workshop_decide",{id:r.id,draftRevision:2,ratingRevision:0,optionId:ids[1],ratings}),/ratings changed/);
 s=await action(store,"review.workshop_decide",{id:r.id,draftRevision:2,ratingRevision:1,optionId:ids[1],ratings,notes:"Chosen independent of grade"});
 r=s.reviews.find(x=>x.id===r.id);assert.equal(r.decision.optionId,ids[1]);assert.equal(r.decision.grade,"F");assert.equal(r.decision.ratings.length,2);
 const feed=decisionInbox(s,{projects:["atlas"]},new URL("https://example.com/api/decisions"));assert.equal(feed.decisions.find(d=>d.reviewId===r.id).grade,"F");assert.equal(JSON.stringify(feed).includes("artifact"),false);assert.equal(JSON.stringify(feed).includes("High rating"),false);
 s=await action(store,"review.workshop_save",{projectId:"atlas",draftId:"iter-2",previousReviewId:r.id,draftRevision:0,title:"Compare revision",options:opts});
 const next=s.reviews.find(x=>x.previousReviewId===r.id);assert.equal(next.iteration,2);assert.ok(next.options.every(o=>!ids.includes(o.id)));assert.equal(s.reviews.find(x=>x.id===r.id).decision.grade,"F");
 assert.equal(s.visualOptions.length,4);assert.equal(s.reviews.find(x=>x.id==="style").options[0].id,"a");
 await assert.rejects(action(store,"review.workshop_decide",{id:r.id,draftRevision:2,ratingRevision:1,optionId:ids[0],ratings}),/already decided/);db.close()
});
test("feedback and draft attachment bindings preserve prior evidence on issue revision",async()=>{
 const {db,store,attachments:a}=setup();let s=await action(store,"intake.request",{projectId:"atlas",channel:"workbench",sourceId:"feedback-fixture",text:"Fictional work"}),i=s.issues[0];
 const f=await upload(a,"feedback-file",source("atlas","issue_feedback",i.id+":1"),[["memo.txt","text/plain",new TextEncoder().encode("Fictional feedback")]]);
 s=await action(store,"issue.feedback",{projectId:"atlas",issueId:i.id,draftRevision:1,feedback:"Revise draft",artifactIds:[f.files[0].id]});
 await assert.rejects(action(store,"issue.revise",{projectId:"atlas",issueId:i.id,draftRevision:1,title:"Revised",body:"Revised fixture",artifactIds:[f.files[0].id]}),/another source/);
 const d=await upload(a,"draft-file",source("atlas","issue_draft",i.id+":1"),[["draft.txt","text/plain",new TextEncoder().encode("Fictional revised proof")]]);
 s=await action(store,"issue.revise",{projectId:"atlas",issueId:i.id,draftRevision:1,title:"Revised",body:"Revised fixture",artifactIds:[d.files[0].id]});assert.deepEqual(s.issues[0].draftArtifacts,[d.files[0].id]);assert.deepEqual(s.events.at(-1).prior.feedbackArtifacts,[f.files[0].id]);db.close();
});
test("Capture privately seals unassigned and scoped raster originals, dedupes source, never creates issue",async()=>{
 const {store,attachments:a}=setup(),raw=png(),up=await upload(a,"capture-note",source("unassigned","capture","fictional-note"),[["capture.png","image/png",raw]]);
 const args={projectId:null,sourceId:"fictional-note",channel:"workbench",text:"",artifactIds:[up.files[0].id]};
 let s=await action(store,"capture.create",args),n=s.captures.find(c=>c.id==="note:fictional-note");
 assert.deepEqual(n.artifactIds,args.artifactIds);assert.equal(n.projectId,null);assert.deepEqual((await a.readArtifact(n.artifactIds[0])).bytes,raw);assert.equal(s.issues?.length??0,0);
 const rev=s.revision;s=await action(store,"capture.create",args);assert.equal(s.revision,rev);
 await assert.rejects(action(store,"capture.create",{...args,projectId:"atlas"}),/another source/);
 const n2={projectId:"atlas",sourceId:"voice-receipt",channel:"voice",text:"Owner-requested fictional note",artifactIds:[]};s=await action(store,"capture.create",n2);assert.equal(s.captures.find(c=>c.sourceId==="voice-receipt").channel,"voice");await assert.rejects(action(store,"capture.create",{...n2,text:"changed"}),/different content/);
});
test("scoped agent submits verified private workshop atomically with stable source and owner-only decision",async()=>{
 const {store,attachments:a}=setup(),sourceId="agent-private-workshop",up=await upload(a,"agent-private",source("atlas","review",sourceId),[["one.png","image/png",png(4,3,33)],["two.png","image/png",png(4,3,99)]]),options=up.files.map((f,n)=>({label:"Option "+n,description:"Fictional",artifactId:f.id}));
 const {applyReport}=await import("../core/report.mjs"),{reportSelectors}=await import("../server/store.mjs"),grant={id:"fixture-agent",label:"Fixture Agent",projects:["atlas"],types:["review.workshop"],workstreams:[]},p={type:"review.workshop",projectId:"atlas",reportId:"workshop-report",observedAt:new Date().toISOString(),sourceId,title:"Private Alternatives",description:"Select only",options};
 async function send(report,g=grant){const s=await store.readMutation(reportSelectors(report,g)),r=await applyReport(s,report,g);if(r.state!==s)assert.ok(await store.commit(s,r.state));return r.receipt}
 const r=await send(p);assert.equal(r.approval,false);assert.equal(r.visualIds.length,2);assert.equal(new Set(r.visualIds).size,2);assert.equal((await send(p)).duplicate,true);assert.equal((await send({...p,reportId:"replayed-new-id"})).duplicate,true);
 await assert.rejects(send({...p,reportId:"changed",title:"Changed"}),/changed scope/);await assert.rejects(send({...p,projectId:"forge"}),/outside scope/);await assert.rejects(send({...p,reportId:"new",sourceId:"different"}),/another source/);
 await assert.rejects(send({...p,reportId:"bad",sourceId:"bad",options:[options[0],options[0]]}),/another source|distinct/);
 await assert.rejects(send({type:"review.workshop_decide",projectId:"atlas",reportId:"bad",observedAt:p.observedAt}),/Unsupported report type/);
 const s=await store.readSnapshot(),w=s.reviews.find(x=>x.id===r.reviewId);assert.equal(w.status,"pending");assert.equal(w.agentSubmission.reporterId,"fixture-agent");assert.equal(s.issues?.length??0,0);
 const decided=await action(store,"review.workshop_decide",{id:r.reviewId,draftRevision:1,ratingRevision:0,optionId:r.visualIds[0],ratings:[],notes:"Owner choice"});assert.equal(decided.reviews.find(x=>x.id===r.reviewId).status,"decided");
});
