import {createRequire} from "node:module";
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||"playwright");
import assert from "node:assert/strict";
import {mkdtemp,mkdir,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import net from "node:net";
import {spawn} from "node:child_process";
import {seedPipelineFixture} from "./pipeline-fixture.mjs";
import {localStore} from "../server/local-store.mjs";
import {reportSelectors} from "../server/store.mjs";
import {applyReport} from "../core/report.mjs";
const output=path.resolve(process.env.WORKBENCH_PROOF_DIR||".tmp/pipeline-proofs");await mkdir(output,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||"/usr/bin/chromium",headless:true,args:["--no-sandbox"]});
try{
 for(const [name,width,height] of [["desktop",1440,900],["tablet",1180,820],["phone",400,880]]){
  const dir=await mkdtemp(path.join(tmpdir(),"wb-pipeline-fictional-")),data=path.join(dir,"state.json");const fixture=await seedPipelineFixture(data);
  const sock=net.createServer();await new Promise(r=>sock.listen(0,"127.0.0.1",r));const port=sock.address().port;await new Promise(r=>sock.close(r));
  const child=spawn(process.execPath,["server/local.mjs","--data",data,"--port",String(port)],{stdio:["ignore","pipe","pipe"]});
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error("server startup timeout")),5000);child.once("exit",c=>reject(Error("server exit "+c)));child.stdout.once("data",()=>{clearTimeout(timer);resolve()})});
  const page=await browser.newPage({viewport:{width,height},isMobile:name==="phone",hasTouch:name!=="desktop"});const errors=[];page.on("pageerror",e=>errors.push(e.message));
  const base="http://127.0.0.1:"+port,dialog=()=>page.locator("#dialog"),review=()=>page.locator("#detail-layer"),card=(title)=>page.locator("article.issue-card").filter({has:page.getByRole("heading",{name:title,exact:true})});
  const cardById=id=>page.locator('article.issue-card[data-issue-id="'+id+'"]');
  const state=async()=>await(await page.request.get(base+"/api/state")).json();
  const proof=async(label,loc)=>{if(loc)await loc.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(output,name+"-"+label+".png")});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),"Viewport overflow")};
  const confirm=async(loc,button)=>{await loc.getByRole("button",{name:button,exact:true}).click();await dialog().getByRole("button",{name:"Confirm",exact:true}).click();await dialog().waitFor({state:"hidden"})};
  try{
   await page.goto(base+"/#issues");await page.getByRole("heading",{name:"Issue Library",exact:true}).waitFor();await page.getByLabel("Issue Project",{exact:true}).selectOption(fixture.local);
   await card("Adjust fictional lobby layout").waitFor();await proof("draft",card("Adjust fictional lobby layout"));
   await page.locator("#main").getByRole("button",{name:"Request Issue",exact:true}).click();await dialog().getByLabel("Project",{exact:true}).selectOption(fixture.local);await dialog().getByLabel("Request",{exact:true}).fill("- Improve first fixture\n- Improve second fixture");await proof("request",dialog());
   await dialog().getByRole("button",{name:"Prepare Draft",exact:true}).click();await dialog().waitFor({state:"hidden"});await card("Improve first fixture").waitFor();await card("Improve second fixture").waitFor();
   await card("Improve first fixture").getByRole("button",{name:"Review Issue Draft",exact:true}).click();await review().getByRole("button",{name:"Request Changes",exact:true}).click();await dialog().getByLabel("What Should Change",{exact:true}).fill("Make first scope concise");await dialog().getByRole("button",{name:"Request Changes",exact:true}).click();await dialog().waitFor({state:"hidden"});
   await review().waitFor({state:"hidden"});assert.equal(new URL(page.url()).hash,"#issues");const changed=(await state()).issues.find(i=>i.title==="Improve first fixture");await page.goto(base+"/#activity/"+encodeURIComponent(changed.id));await review().getByRole("heading",{name:"Recorded Decision And Feedback",exact:true}).waitFor();assert.equal(await review().getByRole("button",{name:"Revise Draft",exact:true}).count(),0);await page.goto(base+"/#issues");await page.getByLabel("Issue Project",{exact:true}).selectOption(fixture.local);await card("Improve first fixture").getByRole("button",{name:"Revise Draft",exact:true}).click();await dialog().getByLabel("Title",{exact:true}).fill("Revised fixture");await dialog().getByLabel("Body",{exact:true}).fill("## Goal\nFictional revised scope\n\n- Verify behavior\n- Preserve existing history");await dialog().getByRole("button",{name:"Save Revision",exact:true}).click();await dialog().waitFor({state:"hidden"});await review().getByRole("heading",{name:"Revised fixture",exact:true}).waitFor();assert.ok(page.url().includes("#issues/detail/reviews/"));
   await review().getByRole("button",{name:"Approve Draft",exact:true}).click();await proof("exact-approval",dialog());await dialog().getByRole("button",{name:"Approve Draft",exact:true}).click();await dialog().waitFor({state:"hidden"});await review().waitFor({state:"hidden"});assert.equal(new URL(page.url()).hash,"#issues");await page.goto(base+"/#issues");await page.getByLabel("Issue Project",{exact:true}).selectOption(fixture.local);
   let s=await state(),i=s.issues.find(i=>i.title==="Revised fixture"),q=s.projects.find(p=>p.id===fixture.local).queueControl;assert.equal(i.status,"open");assert.equal(i.external.number,undefined);assert.equal(i.draftRevision,2);assert.equal(i.queued,true);
   await cardById(i.id).getByRole("button",{name:"Move Up",exact:true}).click();await page.waitForFunction(id=>document.querySelector('article[data-issue-id="'+id+'"] h3')?.textContent.startsWith("2."),i.id);
   if(name==="desktop"||name==="phone"){
    const before=(await state()).issues.filter(x=>x.projectId===fixture.local&&x.queued).sort((a,b)=>a.position-b.position);const first=cardById(before[0].id).locator(".queue-drag-handle"),drag=cardById(i.id).locator(".queue-drag-handle");
    await first.evaluate(el=>window.scrollTo(0,window.scrollY+el.getBoundingClientRect().top-150));await page.waitForTimeout(200);
    const a=await drag.boundingBox(),b=await first.boundingBox();assert.ok(a&&b&&a.y>75&&b.y>75&&a.y<height-75);if(name==="phone"){const cdp=await page.context().newCDPSession(page);const ax=a.x+a.width/2,ay=a.y+a.height/2,bx=b.x+b.width/2,by=b.y+b.height/2;await cdp.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:ax,y:ay}]});for(let n=1;n<=12;n++)await cdp.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:ax+(bx-ax)*n/12,y:ay+(by-ay)*n/12}]});await cdp.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});await cdp.detach();}
    else{await page.mouse.move(a.x+a.width/2,a.y+a.height/2);await page.mouse.down();await page.mouse.move(b.x+b.width/2,b.y+b.height/2,{steps:12});await page.mouse.up();}
    await page.waitForFunction(id=>document.querySelector('article[data-issue-id="'+id+'"] h3')?.textContent.startsWith("1."),i.id);
   }else{
    await cardById(i.id).getByRole("button",{name:"Move Up",exact:true}).focus();await page.keyboard.press("Enter");await page.waitForFunction(id=>document.querySelector('article[data-issue-id="'+id+'"] h3')?.textContent.startsWith("1."),i.id);
   }
   await proof("queue",cardById(i.id));await page.getByRole("button",{name:"Settings",exact:true}).filter({visible:true}).click();await review().getByLabel("Project",{exact:true}).selectOption(fixture.local);await review().getByRole("button",{name:"Queue Settings",exact:true}).click();await dialog().getByLabel("Auto-Order",{exact:true}).check();await proof("settings",dialog());await dialog().getByRole("button",{name:"Save Settings",exact:true}).click();await dialog().waitFor({state:"hidden"});await review().getByRole("button",{name:"Close",exact:true}).click();
   await page.getByRole("button",{name:"Settings",exact:true}).filter({visible:true}).click();
   await review().getByLabel("Project",{exact:true}).selectOption(fixture.local);
   await review().getByRole("button",{name:"CI Settings",exact:true}).click();
   await dialog().getByLabel("Standard Linux Priority",{exact:true}).selectOption("local");
   await dialog().getByLabel("Require macOS Native",{exact:true}).check();
   await dialog().getByLabel("macOS Native Allow Qualified Local",{exact:true}).uncheck();
   await dialog().getByLabel("Require Windows Native",{exact:true}).check();
   await dialog().getByLabel("Windows Native Allow GitHub Actions",{exact:true}).uncheck();
   await dialog().getByLabel("Windows Native Allow Qualified Local",{exact:true}).uncheck();
   await dialog().getByText("Blocked: No Allowed Runner For This Required Check",{exact:true}).waitFor();
   await proof("CI-Policy",dialog());await dialog().getByRole("button",{name:"Save CI Settings",exact:true}).click();await dialog().waitFor({state:"hidden"});
   const ciState=await state(),savedCI=ciState.projects.find(p=>p.id===fixture.local).ciPolicy,otherCI=ciState.projects.find(p=>p.id===fixture.remote).ciPolicy;
   assert.equal(savedCI.revision,1);assert.equal(savedCI.standardLinux.priority,"local");assert.equal(savedCI.compatibility.macos.required,true);assert.equal(savedCI.compatibility.macos.local,false);assert.equal(savedCI.compatibility.windows.required,true);assert.equal(savedCI.compatibility.windows.local,false);assert.equal(savedCI.compatibility.windows.github,false);
   assert.equal(otherCI.revision,0);assert.equal(otherCI.standardLinux.priority,"github");assert.equal(otherCI.compatibility.macos.required,false);
   await review().getByRole("button",{name:"CI Settings",exact:true}).click();assert.equal(await dialog().getByLabel("Standard Linux Priority",{exact:true}).inputValue(),"local");assert.equal(await dialog().getByLabel("Require macOS Native",{exact:true}).isChecked(),true);await dialog().getByRole("button",{name:"Back",exact:true}).click();await review().getByRole("button",{name:"Close",exact:true}).click();
   s=await state();q=s.projects.find(p=>p.id===fixture.local).queueControl;assert.equal(q.autoImplementation,false);assert.equal(q.autoOrder,true);
   await confirm(cardById(i.id),"Unqueue");await cardById(i.id).getByRole("button",{name:"Queue Issue",exact:true}).waitFor();await confirm(cardById(i.id),"Queue Issue");
   await confirm(cardById(i.id),"Start");await cardById(i.id).locator("[data-lifecycle-status=queued]").waitFor();s=await state();assert.equal(s.projects.find(p=>p.id===fixture.local).queueControl.activeIssueId,i.id);assert.equal(s.projects.find(p=>p.id===fixture.local).lifecycle.activeWorker,false);await proof("selected",cardById(i.id));
   await page.getByLabel("Issue Project",{exact:true}).selectOption(fixture.remote);await card("Investigate fictional settings issue").locator("[data-lifecycle-status=blocked]").waitFor();s=await state();assert.equal(s.projects.find(p=>p.id===fixture.remote).lifecycle.activeWorker,false);const unverified=s.issues.find(x=>x.title==="Investigate fictional settings issue");assert.equal(unverified.status,"verification_pending");assert.equal(unverified.external,undefined);assert.match(unverified.presentationStatus.reason,/provider receipt/);await proof("unknown",card("Investigate fictional settings issue"));
   await page.getByLabel("Issue Project",{exact:true}).selectOption(fixture.retirement);
   const old=cardById(fixture.retiredRoot),next=cardById(fixture.replacement);
   assert.equal(await page.getByRole("button",{name:"Batch Issues",exact:true}).isDisabled(),true);await old.getByRole("button",{name:"Retire Selected Issue",exact:true}).click();
   await dialog().getByLabel("Reason",{exact:true}).fill("Fictional owner changed direction");
   const replacement=dialog().getByLabel("Replacement Issue (Optional)",{exact:true});assert.match(await replacement.locator("option").nth(1).textContent(),/^#2 — .*…$/);assert.match(await replacement.locator("option").nth(1).getAttribute("aria-label"),/^#2 — .*narrow replacement dropdown$/);assert.equal(await replacement.locator("option").first().textContent(),"No Replacement");await replacement.selectOption(fixture.replacement);
   await dialog().getByRole("checkbox",{name:"I confirm this exact selected issue should be retired.",exact:true}).check();
   await proof("retirement-owner-decision",dialog());
   await dialog().getByRole("button",{name:"Approve Retirement",exact:true}).click();await dialog().waitFor({state:"hidden"});
   await old.locator("[data-lifecycle-status=verifying]").waitFor();await proof("retirement-pending",old);
   const pendingState=await state(),rp=pendingState.projects.find(p=>p.id===fixture.retirement),ri=pendingState.issues.find(i=>i.id===fixture.retiredRoot);
   assert.equal(rp.worker.phase,"cancel_requested");assert.equal(rp.queueControl.activeIssueId,ri.id);
   // Independently simulated trusted adapter result. The provider URLs and
   // identities are fictional; no external network call or actual closure.
   const store=localStore(data+".sqlite"),grant={id:"fictional-retirement",label:"Synthetic Retirement",projects:[fixture.retirement],types:["issue.adapter","worker.lifecycle"],workstreams:["issue:"+ri.id]};
   const send=async payload=>{const report={projectId:fixture.retirement,observedAt:new Date().toISOString(),...payload},before=await store.readMutation(reportSelectors(report,grant)),out=await applyReport(before,report,grant);if(out.state!==before&&!await store.commit(before,out.state))throw Error("Fictional retirement browser fixture conflict");return out.receipt};
   try{
    await send({type:"worker.lifecycle",reportId:"browser-retire-stop",workstreamId:"issue:"+ri.id,taskId:ri.id,runId:rp.worker.runId,generation:rp.worker.generation,op:"cancel_ack",seq:rp.worker.lastSeq+1,controlId:rp.worker.control.id,summary:"Fictional stopped worker",evidenceUrl:"https://example.test/retirement-cancelled"});
    const marker=ri.external.receipt.marker,receipt={provider:"github",repositoryId:rp.identity.externalId,externalId:ri.external.externalId,number:ri.external.number,url:ri.external.url,state:"open",title:ri.title,body:ri.body+"\n\n"+marker,marker,matches:1,observedAt:new Date().toISOString(),evidenceUrl:ri.external.url};
    const req={type:"issue.adapter",issueId:ri.id,draftRevision:ri.draftRevision,retirementId:ri.retirement.id};
    const scope=await send({...req,reportId:"browser-retire-scope",op:"retire_scope",receipt});assert.equal(scope.retirementPermit,true);assert.equal(scope.stateReason,"not_planned");
    const closed=await send({...req,reportId:"browser-retire-lookup",op:"retire_lookup",attemptId:scope.attemptId,receipt:{...receipt,state:"closed",stateReason:"not_planned",observedAt:new Date().toISOString()}});assert.equal(closed.status,"retired");
   }finally{store.db.close();}
   await page.reload();await page.getByLabel("Issue Project",{exact:true}).selectOption(fixture.retirement);await old.locator("[data-lifecycle-status=canceled]").waitFor();await next.locator("[data-lifecycle-status=queued]").waitFor();await proof("retired-history",old);
   const finalState=await state();assert.equal(finalState.issues.find(i=>i.id===ri.id).retirement.terminal.outcome,"cancelled");assert.equal(finalState.projects.find(p=>p.id===fixture.retirement).queueControl.activeIssueId,fixture.replacement);
   await page.getByLabel("Issue Project",{exact:true}).selectOption(fixture.batchPid);await page.getByRole("button",{name:"Batch Issues",exact:true}).click();
   assert.equal(await dialog().getByRole("checkbox").count(),3);assert.equal(await dialog().locator("input[type=checkbox]:checked").count(),0);
   await dialog().getByRole("button",{name:"Select All",exact:true}).click();assert.equal(await dialog().locator("input[type=checkbox]:checked").count(),3);
   await dialog().getByRole("button",{name:"Deselect All",exact:true}).click();assert.equal(await dialog().locator("input[type=checkbox]:checked").count(),0);
   await dialog().getByRole("checkbox",{name:"#2 · Fictional Related Alpha",exact:true}).check();await dialog().getByRole("checkbox",{name:"#3 · Fictional Related Beta",exact:true}).check();
   await dialog().getByText("Primary Issue: Fictional Related Alpha",{exact:true}).waitFor();await dialog().getByLabel("Compatibility And Dependency Reason",{exact:true}).fill("Synthetic related scoped changes");
   await proof("explicit-batch-selection",dialog());await dialog().getByRole("button",{name:"Batch Issues",exact:true}).click();await dialog().waitFor({state:"hidden"});let batchState=await state(),bp=batchState.projects.find(p=>p.id===fixture.batchPid);
   assert.deepEqual(bp.queueControl.plannedBatches[0].issueIds,fixture.batchItems.slice(1));assert.equal(bp.queueControl.activeIssueId,fixture.batchItems[0]);assert.equal(bp.queueControl.activeBatch,undefined);assert.equal(bp.worker,undefined);
   let planned=bp,plan=planned.queueControl.plannedBatches[0];
   await page.reload();await page.getByLabel("Issue Project",{exact:true}).selectOption(fixture.batchPid);const planCard=page.locator('[data-planned-batch="'+plan.id+'"]');await planCard.waitFor();await proof("planned-persistent",planCard);
   await planCard.getByRole("button",{name:"Split Planned Batch",exact:true}).click();await dialog().getByRole("button",{name:"Split Planned Batch",exact:true}).click();await dialog().waitFor({state:"hidden"});planned=(await state()).projects.find(p=>p.id===fixture.batchPid);assert.equal(planned.queueControl.plannedBatches.length,0);assert.equal(planned.queueControl.activeIssueId,fixture.batchItems[0]);
   await page.getByRole("button",{name:"Batch Issues",exact:true}).click();await dialog().getByRole("checkbox",{name:"#1 · Fictional Current Selection",exact:true}).check();await dialog().getByRole("checkbox",{name:"#2 · Fictional Related Alpha",exact:true}).check();await dialog().getByLabel("Compatibility And Dependency Reason",{exact:true}).fill("Synthetic selected root combined with companion");await proof("planned-explicit-selection",dialog());await dialog().getByRole("button",{name:"Batch Issues",exact:true}).click();await dialog().waitFor({state:"hidden"});
   batchState=await state();bp=batchState.projects.find(p=>p.id===fixture.batchPid);assert.deepEqual(bp.queueControl.activeBatch.issueIds,fixture.batchItems.slice(0,2));assert.equal(bp.queueControl.activeIssueId,fixture.batchItems[0]);
   await page.getByRole("button",{name:"Split Batch",exact:true}).click();assert.equal(await dialog().locator("input[type=checkbox]:checked").count(),0);await dialog().getByRole("checkbox",{name:"#2 · Fictional Related Alpha",exact:true}).check();await dialog().getByRole("button",{name:"Requeue Selected",exact:true}).click();await dialog().waitFor({state:"hidden"});batchState=await state();bp=batchState.projects.find(p=>p.id===fixture.batchPid);assert.equal(bp.queueControl.activeBatch,undefined);assert.equal(bp.queueControl.activeIssueId,fixture.batchItems[0]);
   await page.goto(base+"/#today");await page.getByRole("heading",{name:"Command Deck",exact:true}).waitFor();await page.locator("#request-issue-global").click();await dialog().getByLabel("Project",{exact:true}).selectOption(fixture.local);await dialog().getByLabel("Request",{exact:true}).fill("Fictional Global request");await dialog().getByRole("button",{name:"Prepare Draft",exact:true}).click();await dialog().waitFor({state:"hidden"});assert.ok((await state()).issues.some(i=>i.title==="Fictional Global request"));
   assert.deepEqual(errors,[]);console.log(name,width+"x"+height,"PASS: actual owner request split, draft feedback/revision/exact approval, local identity, queue order, settings, unqueue/requeue/manual Start, unknown adapter, Global Request Issue");
  }finally{await page.close();child.kill();await new Promise(r=>child.once("exit",r));await rm(dir,{recursive:true,force:true})}
 }
}finally{await browser.close()}
