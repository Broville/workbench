import {createRequire} from "node:module";
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||"playwright");
import assert from "node:assert/strict";
import {mkdtemp,writeFile,mkdir} from "node:fs/promises";
import path from "node:path";
import {tmpdir} from "node:os";
import net from "node:net";
import {spawn} from "node:child_process";
import {applyReport} from "../core/report.mjs";
import {fixtureAction} from '../tests/fixtures/duplicate-qualified.mjs';
import {demoState} from "../core/state.mjs";
import {localStore} from "../server/local-store.mjs";
const out=path.resolve(process.env.WORKBENCH_PROOF_DIR||".tmp/draft-purge-proofs");await mkdir(out,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||"/usr/bin/chromium",headless:true,args:["--no-sandbox"]});
const act=(s,type,payload)=>fixtureAction(s,{revision:s.revision,type,payload});
try{
 for(const [name,width,height] of [["desktop",1440,1000],["tablet-landscape",1180,820],["tablet-portrait",820,1180],["phone-landscape",880,400],["phone",400,880]]){
  const legacy=demoState(),dir=await mkdtemp(path.join(tmpdir(),"wb-draft-purge-fictional-")),data=path.join(dir,"state.json");await writeFile(data,JSON.stringify(legacy));
  const store=localStore(data+".sqlite",legacy);const old=await store.readSnapshot();let s=structuredClone(old);s.projects[0].identity={provider:"github",externalId:"12345"};s.projects[0].sourceUrl="https://github.com/example/atlas";
  s=act(s,"intake.request",{projectId:"atlas",channel:"chat",sourceId:"fixture-discard",text:"Discard exact fictional target\nKeep separate sibling",scopes:[{title:"Discard exact fictional target",body:"## Goal\nDiscard targeted draft"},{title:"Keep separate sibling",body:"## Goal\nDo not delete sibling"}]});
  const target=s.issues.find(i=>i.title==="Discard exact fictional target"),sibling=s.issues.find(i=>i.title==="Keep separate sibling");
  s=act(s,"issue.feedback",{projectId:"atlas",issueId:target.id,draftRevision:1,feedback:"Fictional private feedback",artifactIds:[]});
  s=act(s,"intake.request",{projectId:"atlas",channel:"workbench",sourceId:"fixture-obsolete",text:"Fictional Obsolete Request"});const obsolete=s.issues.find(i=>i.requestId==="workbench:fixture-obsolete");
  s=act(s,"issue.approve",{projectId:"atlas",issueId:obsolete.id,draftRevision:1,title:obsolete.title,body:obsolete.body});const grant={id:"fictional-supersession",label:"Synthetic Supersession",projects:["atlas"],types:["issue.adapter"],workstreams:[]},report=async(payload)=>{const r=await applyReport(s,{projectId:"atlas",issueId:obsolete.id,draftRevision:1,type:"issue.adapter",observedAt:new Date().toISOString(),...payload},grant);s=r.state;return r.receipt};
  const reserved=await report({op:"reserve",reportId:"obsolete-reserve"});await report({op:"unknown",reportId:"obsolete-unknown",attemptId:reserved.attemptId});const marker="<!-- workbench-request:"+obsolete.id+" -->",at=new Date().toISOString(),repo="https://github.com/example/atlas";
  await report({op:"supersede_observe",reportId:"obsolete-lookup",attemptId:reserved.attemptId,lookup:{provider:"github",repositoryId:"12345",sourceUrl:repo,marker,title:obsolete.title,body:obsolete.body+"\n\n"+marker,outcome:"not_found",matches:0,coverage:{openIssuesComplete:true,closedIssuesComplete:true,exactMarkerChecked:true,issuesExamined:25},observedAt:at,evidenceUrl:repo+"/issues"}});
  s.revision=old.revision+1;assert.equal(await store.commit(old,s),true);store.db.close();
  const sock=net.createServer();await new Promise(r=>sock.listen(0,"127.0.0.1",r));const port=sock.address().port;await new Promise(r=>sock.close(r));
  const child=spawn(process.execPath,["server/local.mjs","--data",data,"--port",String(port)],{stdio:["ignore","pipe","pipe"]});
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error("server startup timeout")),5000);child.stderr.on("data",v=>process.stderr.write(v));child.once("exit",c=>reject(Error("server exit "+c)));child.stdout.once("data",()=>{clearTimeout(timer);resolve()})});
  const page=await browser.newPage({viewport:{width,height},isMobile:name.startsWith("phone"),hasTouch:name!=="desktop"}),base="http://127.0.0.1:"+port,errs=[];page.on("pageerror",e=>errs.push(e.message));
  try{
   await page.goto(base+"/#issues");await page.getByRole("heading",{name:"Issue Library",exact:true}).waitFor();await page.getByLabel("Issue Project",{exact:true}).selectOption("atlas");
   const card=id=>page.locator('article.issue-card[data-issue-id="'+id+'"]');await card(target.id).getByRole("heading",{name:target.title,exact:true}).waitFor();
   const button=card(target.id).getByRole("button",{name:"Delete Draft",exact:true});
   assert.equal(await button.count(),1,"Exact owner-facing Delete Draft action absent on unapproved changes-requested draft");
   const dlg=page.locator("#dialog");
   const cancel=card(obsolete.id).getByRole("button",{name:"Cancel Obsolete Request",exact:true});await cancel.waitFor();await cancel.click();await dlg.getByRole("heading",{name:"Cancel Obsolete Request",exact:true}).waitFor();await dlg.getByLabel("Cancellation Reason").fill("Fictional superseded scope");await dlg.getByRole("checkbox").check();await page.screenshot({path:path.join(out,name+"-cancel-obsolete-request.png")});await dlg.getByRole("button",{name:"Cancel Request",exact:true}).click();await dlg.waitFor({state:"hidden"});
   const canceledState=await page.request.get(base+"/api/state").then(r=>r.json()),saved=canceledState.issues.find(i=>i.id===obsolete.id);assert.equal(saved.status,"superseded");assert.equal(saved.attempt.outcome,"unknown");assert.equal(saved.approval.authority,"authenticated-instance-owner");assert.equal(saved.external,undefined);
   await button.click();await dlg.getByText(target.title,{exact:true}).waitFor();await page.screenshot({path:path.join(out,name+"-confirm.png")});await dlg.getByRole("button",{name:"Cancel",exact:true}).click();await dlg.waitFor({state:"hidden"});assert.equal(await card(target.id).count(),1);
   await button.click();await dlg.getByRole("checkbox").check();await dlg.getByRole("button",{name:"Delete Draft",exact:true}).click();await dlg.waitFor({state:"hidden"});await card(target.id).waitFor({state:"detached"});assert.equal(await card(sibling.id).count(),1);
   let state=await page.request.get(base+"/api/state").then(r=>r.json());assert.ok(!state.issues.some(i=>i.id===target.id));assert.ok(state.issues.some(i=>i.id===sibling.id));assert.ok(!JSON.stringify(state).includes("Fictional private feedback"));await page.screenshot({path:path.join(out,name+"-deleted.png")});
   await page.goto(base+"/#reviews/"+encodeURIComponent(sibling.id));await page.getByRole("heading",{name:sibling.title,exact:true,level:2}).waitFor();const detail=page.locator("#detail-layer");await detail.getByRole("button",{name:"Delete Draft",exact:true}).click();await dlg.getByText(sibling.title,{exact:true}).waitFor();await dlg.getByRole("checkbox").check();await dlg.getByRole("button",{name:"Delete Draft",exact:true}).click();await dlg.waitFor({state:"hidden"});state=await page.request.get(base+"/api/state").then(r=>r.json());assert.ok(!state.issues.some(i=>i.id===sibling.id));assert.deepEqual(errs,[]);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   console.log(name+" PASS cancel, exact changes-requested Issue Library and pending Review Studio deletion");
  }finally{await page.close();child.kill()}
 }
}finally{await browser.close()}
