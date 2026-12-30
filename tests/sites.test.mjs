import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {LocalDatabase} from "../server/local-store.mjs";
import {createSiteWorker} from "../deploy/sites/site-worker.mjs";
import {sha256} from "../core/attachment-validation.mjs";
import jpeg from "jpeg-js";
const db=new LocalDatabase(":memory:");
db.sqlite.exec(readFileSync(new URL("../deploy/sites/site-schema.sql",import.meta.url),"utf8"));
const base="https://fixture.example.test",sourceCommit="a".repeat(40),ownerEmail="owner@example.test";
const worker=createSiteWorker({ownerEmail,sourceCommit,assets:{fetch:async()=>new Response("Actual asset fixture")}});
const call=(path,data,auth="owner",origin=base)=>worker.fetch(new Request(base+path,{method:data===undefined?"GET":"POST",headers:{...(auth==="owner"?{"oai-authenticated-user-id":"site-owner","oai-authenticated-user-email":ownerEmail}:auth==="other"?{"oai-authenticated-user-id":"other","oai-authenticated-user-email":ownerEmail}:auth==="wrong"?{"oai-authenticated-user-id":"wrong","oai-authenticated-user-email":"wrong@example.test"}:{}),...(data!==undefined?{"content-type":"application/json",...(origin?{origin}:{})}:{})},body:data===undefined?undefined:JSON.stringify(data)}),{DB:db});
const get=async()=>await(await call("/api/state")).json();
const action=async(type,payload)=>{const r=await call("/api/actions",{revision:(await get()).revision,type,payload});assert.equal(r.status,200,await r.clone().text());return r.json()};
const mcp=async(name,args,auth="owner")=>{const r=await call("/mcp",{jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args}},auth,null);const v=await r.json();return v.result};
const good=async(n,a)=>{const r=await mcp(n,a);assert.ok(!r.isError,r.content?.[0]?.text);return JSON.parse(r.content[0].text)};
test("private hosted adapter owner identity pin, real scoped MCP lifecycle and attachment persistence",async()=>{
 try{
  assert.equal((await call("/api/state",undefined,"anon")).status,403);
  assert.equal((await call("/api/state",undefined,"wrong")).status,403);
  // This simulates the Worker receiving an ordinary API credential but no
  // platform-authenticated visitor. It must never treat a service token as owner.
  const serviceOnly=await worker.fetch(new Request(base+"/api/state",{headers:{Authorization:"Bearer fictional-service-only"}}),{DB:db});
  assert.equal(serviceOnly.status,403);
  const serviceWrite=await worker.fetch(new Request(base+"/api/actions",{method:"POST",headers:{Authorization:"Bearer fictional-service-only","content-type":"application/json",origin:base},body:JSON.stringify({revision:0,type:"capture.create",payload:{text:"Must not write"}})}),{DB:db});
  assert.equal(serviceWrite.status,403);
  assert.equal((await call("/api/site/provenance")).status,200);
  assert.equal((await get()).projects.length,0);
  assert.equal((await call("/api/state",undefined,"other")).status,403);
  const first=await action("project.create",{name:"Fixture",description:"Fictional",sourceUrl:"https://github.com/example/fixture",identity:{provider:"github",externalId:"123456"}});
  const p=first.projects[0].id;assert.equal((await good("list_projects",{})).projects[0].agentEnabled,false);
  assert.equal((await mcp("get_project",{projectId:p})).isError,true);
  assert.equal((await call("/api/site/agent-access",{projectId:p,enabled:true})).status,409);
  assert.equal((await call("/api/site/agent-access",{projectId:p,enabled:true,confirmSeparate:true},"owner","https://evil.test")).status,403);
  assert.equal((await call("/api/site/agent-access",{projectId:p,enabled:true,confirmSeparate:true})).status,200);
  assert.equal((await mcp("get_project",{projectId:p},"anon")).isError,true);
  const receipt=await good("request_issue",{projectId:p,sourceId:"fixture-request",text:"Fictional request"});
  assert.ok(receipt.issues.length);let i=(await get()).issues[0];assert.equal(i.status,"draft");
  const now=new Date().toISOString(),report={type:"issue.adapter",reportId:"reservation",projectId:p,issueId:i.id,draftRevision:i.draftRevision,observedAt:now,op:"reserve"};
  assert.equal((await mcp("report_project",{report})).isError,true);
  await action("issue.approve",{projectId:p,issueId:i.id,draftRevision:i.draftRevision,title:i.title,body:i.body});
  const attempt=await good("report_project",{report});assert.equal(attempt.createPermit,true);
  assert.equal((await good("report_project",{report})).createPermit,false);
  const remote={provider:"github",repositoryId:"123456",externalId:"5001",number:1,url:"https://github.com/example/fixture/issues/1",state:"open",title:i.title,body:i.body+"\n\n<!-- workbench-request:"+i.id+" -->",marker:"<!-- workbench-request:"+i.id+" -->",matches:1,observedAt:now,evidenceUrl:"https://api.github.com/repos/example/fixture/issues/1"};
  await good("report_project",{report:{...report,reportId:"exact-lookup",op:"lookup",receipt:remote}});
  assert.equal((await good("get_project",{projectId:p})).issues[0].status,"open");
  assert.equal((await mcp("pm.decide",{projectId:p})).isError,true);
  const bytes=Buffer.concat([Buffer.from(jpeg.encode({data:Buffer.alloc(12*8*4,128),width:12,height:8},80).data),Buffer.alloc(7)]);
  const set=await good("prepare_attachments",{key:"fixture-evidence",scope:{projectId:p,kind:"pm_showcase",sourceId:"fictional-candidate"},files:[{name:"fixture.jpg",mime:"image/jpeg",size:bytes.length,sha256:await sha256(bytes)}]});
  await good("upload_chunk",{setId:set.id,fileId:set.files[0].id,index:0,base64:bytes.toString("base64")});await good("finish_attachment",{setId:set.id,fileId:set.files[0].id});await good("seal_attachments",{setId:set.id,digest:set.digest});
  assert.equal((await call("/api/attachments/files/"+set.files[0].id,undefined,"anon")).status,403);
  const download=await call("/api/attachments/files/"+set.files[0].id+"?download=1");assert.equal(download.status,200);assert.deepEqual(Buffer.from(await download.arrayBuffer()),bytes);
  const sourceId="site-private-workshop",images=await good("prepare_attachments",{key:"site-options",scope:{projectId:p,kind:"review",sourceId},files:[{name:"first.jpg",mime:"image/jpeg",size:bytes.length,sha256:await sha256(bytes)},{name:"second.jpg",mime:"image/jpeg",size:bytes.length,sha256:await sha256(bytes)}]});
  for(const f of images.files){await good("upload_chunk",{setId:images.id,fileId:f.id,index:0,base64:bytes.toString("base64")});await good("finish_attachment",{setId:images.id,fileId:f.id})}
  await good("seal_attachments",{setId:images.id,digest:images.digest});
  const workshop={type:"review.workshop",projectId:p,sourceId,reportId:"site-workshop",observedAt:now,title:"Fictional Options",description:"Selection only",options:images.files.map((f,n)=>({artifactId:f.id,label:"Option "+(n+1),description:"Fictional"}))};
  const submitted=await good("report_project",{report:workshop});assert.equal(submitted.approval,false);assert.equal(submitted.visualIds.length,2);assert.equal((await good("report_project",{report:workshop})).duplicate,true);
  const visible=(await get()).reviews.find(r=>r.id===submitted.reviewId);assert.equal(visible.status,"pending");assert.match(visible.displayId,/^[A-Z]{3}-[0-9]{4}$/);assert.equal((await good("lookup_review",{projectId:p,reference:visible.displayId.toLowerCase()})).id,visible.id);
  assert.equal((await mcp("report_project",{report:{...workshop,reportId:"different",title:"Changed"}})).isError,true);assert.equal((await mcp("capture_note",{projectId:"unassigned",sourceId:"bad",channel:"voice",text:"Bad"})).isError,true);
  const note=await good("capture_note",{projectId:p,sourceId:"voice-capture",channel:"voice",text:"Synthetic voice note"});assert.equal(note.note.channel,"voice");assert.equal((await good("list_notes",{projectId:p})).notes.length,1);
  await action("review.workshop_decide",{id:submitted.reviewId,draftRevision:1,ratingRevision:0,optionId:submitted.visualIds[0],ratings:[],notes:"Owner decision"});
  // Genuine hosted scoped Workshop agent actions, retained ordered replies, no provider issue creation.
  await action("workshop.create",{projectId:p,sessionId:"site-chat",title:"Fictional Hosted Conversation"});
  await action("workshop.message",{projectId:p,sessionId:"site-chat",expectedRevision:1,messageId:"owner",text:"Agreed fictional hosted decision",agreed:true});
  let observed=await good("report_project",{report:{type:"workshop.observe",projectId:p,sessionId:"site-chat",observedAt:now,reportId:"chat-observe"}});assert.equal(observed.messages.length,1);
  await good("report_project",{report:{type:"workshop.claim",projectId:p,sessionId:"site-chat",observedAt:now,reportId:"chat-claim",expectedRevision:2,claimId:"claim-site"}});
  const chatFiles=await good("prepare_attachments",{key:"chat-private-fixture",scope:{projectId:p,kind:"workshop_message",sourceId:"site-chat:agent"},files:[{name:"chat.jpg",mime:"image/jpeg",size:bytes.length,sha256:await sha256(bytes)}]});const chatFile=chatFiles.files[0];
  await good("upload_chunk",{setId:chatFiles.id,fileId:chatFile.id,index:0,base64:bytes.toString("base64")});await good("finish_attachment",{setId:chatFiles.id,fileId:chatFile.id});await good("seal_attachments",{setId:chatFiles.id,digest:chatFiles.digest});
  const wrong={type:"workshop.reply",projectId:p,sessionId:"site-chat",observedAt:now,reportId:"chat-wrong-attachment",expectedRevision:3,claimId:"claim-site",messageId:"agent",text:"Wrong scope attempted",artifactIds:[set.files[0].id]};assert.equal((await mcp("report_project",{report:wrong})).isError,true);
  const message=await good("report_project",{report:{type:"workshop.reply",projectId:p,sessionId:"site-chat",observedAt:now,reportId:"chat-reply",expectedRevision:3,claimId:"claim-site",messageId:"agent",text:"Actual synthetic reply",artifactIds:[chatFile.id],reviewId:submitted.reviewId}});assert.equal(message.executionPermit,false);
  assert.equal((await good("get_project",{projectId:p})).workshopMessages.length,2);assert.equal((await call("/api/attachments/files/"+chatFile.id,undefined,"anon")).status,403);assert.deepEqual(Buffer.from(await (await call("/api/attachments/files/"+chatFile.id+"?download=1")).arrayBuffer()),bytes);
  const other=(await action("project.create",{name:"Other Workshop Fixture",description:"Synthetic",identity:{provider:"github",externalId:"654321"},sourceUrl:"https://github.com/example/other"})).projects.find(x=>x.name==="Other Workshop Fixture");
  await action("workshop.create",{projectId:other.id,sessionId:"other-chat",title:"Other Project Conversation"});await action("workshop.message",{projectId:other.id,sessionId:"other-chat",expectedRevision:1,messageId:"private",text:"Private other project message",agreed:false});
  assert.equal((await mcp("get_project",{projectId:other.id})).isError,true);assert.equal((await mcp("report_project",{report:{type:"workshop.observe",projectId:p,sessionId:"other-chat",observedAt:now,reportId:"foreign-chat"}})).isError,true);
  assert.ok(!(await good("get_project",{projectId:p})).workshopMessages.some(m=>m.sessionId==="other-chat"));
  assert.equal((await call("/api/site/agent-access",{projectId:p,enabled:false})).status,200);assert.equal((await mcp("get_project",{projectId:p})).isError,true);
  assert.equal((await mcp("attachment_status",{setId:set.id})).isError,true);
 }finally{db.close()}
});
