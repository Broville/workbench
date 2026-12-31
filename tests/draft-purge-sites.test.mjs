import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {LocalDatabase} from "../server/local-store.mjs";
import {createSiteWorker} from "../deploy/sites/site-worker.mjs";
import {sha256} from "../core/attachment-validation.mjs";
import {SqlStore} from "../server/store.mjs";
test("actual hosted owner session and scoped agent MCP never redisclose purged draft or old review IDs; shared verified bytes survive and replay remains fenced",async()=>{
 const db=new LocalDatabase(":memory:");db.sqlite.exec(readFileSync(new URL("../deploy/sites/site-schema.sql",import.meta.url),"utf8"));
 const base="https://fixture.example.test",config={ownerEmail:"owner@example.test",sourceCommit:"a".repeat(40),assets:{fetch:async()=>new Response("Fictional")}};
 let worker=createSiteWorker(config);
 const call=(path,data,owner=true,origin=base)=>worker.fetch(new Request(base+path,{method:data===undefined?"GET":"POST",headers:{...(owner?{"oai-authenticated-user-id":"fictional-owner","oai-authenticated-user-email":config.ownerEmail}:{}),...(data!==undefined?{"content-type":"application/json",...(origin?{origin}:{})}:{})},body:data===undefined?undefined:JSON.stringify(data)}),{DB:db});
 const get=async()=>await(await call("/api/state")).json(),action=async(type,payload,owner=true,extra={})=>{const before=await get();return call("/api/v2/actions",{revision:before.revision,type,payload,...extra},owner)};
 const mcp=async(name,args)=>{const r=await call("/mcp",{jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args}},true,null);return (await r.json()).result};
 const good=async(n,a)=>{const r=await mcp(n,a);assert.ok(!r.isError,r.content?.[0]?.text);return JSON.parse(r.content[0].text)};
 try{
 assert.equal((await action("project.create",{name:"Fictional",description:"Fictional",sourceUrl:"https://github.com/example/fixture",identity:{provider:"github",externalId:"123456"}})).status,200);const p=(await get()).projects[0].id;
 assert.equal((await call("/api/site/agent-access",{projectId:p,enabled:true,confirmSeparate:true})).status,200);
 const attach=async(op,args)=>{const r=await call("/api/attachments/"+op,args);assert.equal(r.status,200,await r.clone().text());return r.json()};
 const bytes=new TextEncoder().encode("Actual shared fictional attachment"),set=await attach("prepare",{key:"fixture-shared",scope:{projectId:p,kind:"request",sourceId:"chat:fixture-sibling"},files:[{name:"shared.txt",mime:"text/plain",size:bytes.length,sha256:await sha256(bytes)}]});
 const f=set.files[0];await attach("chunk",{setId:set.id,fileId:f.id,index:0,base64:Buffer.from(bytes).toString("base64")});await attach("finish",{setId:set.id,fileId:f.id});await attach("seal",{setId:set.id,digest:set.digest});
 const orig={projectId:p,channel:"chat",sourceId:"fixture-sibling",text:"Private-Draft-Content-X\nShared-Sibling",artifactIds:[f.id],scopes:[{title:"Private-Draft-Content-X",body:"Private-Body-X"},{title:"Shared-Sibling",body:"Shared-Body"}]};
 assert.equal((await action("intake.request",orig)).status,200);let s=await get();const i=s.issues.find(v=>v.title==="Private-Draft-Content-X"),sib=s.issues.find(v=>v.title==="Shared-Sibling"),short=i.displayId;
 assert.equal((await action("issue.feedback",{projectId:p,issueId:i.id,draftRevision:1,feedback:"Private-Feedback-X",artifactIds:[]})).status,200);
 const req={projectId:p,issueId:i.id,draftRevision:1,confirmDelete:true};assert.equal((await action("issue.delete_draft",req,false)).status,403);
 s=await get();const exact={revision:s.revision,type:"issue.delete_draft",payload:req,guardToken:s.actionGuards["issue:"+i.id],actionId:crypto.randomUUID()};
 assert.equal((await call("/api/v2/actions",exact)).status,200);worker=createSiteWorker(config);assert.equal((await call("/api/v2/actions",exact)).status,200);
 const view=await get(),agent=await good("get_project",{projectId:p});assert.ok(!view.issues.some(v=>v.id===i.id));assert.ok(agent.issues.some(v=>v.id===sib.id));assert.ok(!agent.issues.some(v=>v.id===i.id));assert.equal((await mcp("lookup_review",{projectId:p,reference:short})).isError,true);
 const page=await(await call("/api/v2/records?kind=issues&limit=100")).json(),events=await(await call("/api/v2/records?kind=events&limit=100")).json(),raw=await new SqlStore(db).readSnapshot();
 for(const x of [view,agent,page,events,raw])for(const secret of ["Private-Draft-Content-X","Private-Body-X","Private-Feedback-X"])assert.equal(JSON.stringify(x).includes(secret),false,secret+" leaked");
 assert.deepEqual(Buffer.from(await(await call("/api/attachments/files/"+f.id)).arrayBuffer()),Buffer.from(bytes));assert.equal((await good("request_issue",{projectId:p,sourceId:"fixture-sibling",text:orig.text})).issues.length,1);
 assert.equal((await good("request_issue",{projectId:p,sourceId:"new-fixture",text:"Genuinely new request"})).issues.length,1);
 }finally{db.close()}
});
