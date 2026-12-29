import {createRequire} from "node:module";
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||"playwright");
import assert from "node:assert/strict";
import {mkdtemp,mkdir,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import net from "node:net";
import {spawn} from "node:child_process";
import {seedPipelineFixture} from "./pipeline-fixture.mjs";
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
   await page.getByRole("button",{name:"Request Issue",exact:true}).click();await dialog().getByLabel("Project",{exact:true}).selectOption(fixture.local);await dialog().getByLabel("Request",{exact:true}).fill("- Improve first fixture\n- Improve second fixture");await proof("request",dialog());
   await dialog().getByRole("button",{name:"Prepare Draft",exact:true}).click();await dialog().waitFor({state:"hidden"});await card("Improve first fixture").waitFor();await card("Improve second fixture").waitFor();
   await card("Improve first fixture").getByRole("button",{name:"Review Issue Draft",exact:true}).click();await review().getByRole("button",{name:"Request Changes",exact:true}).click();await dialog().getByLabel("What Should Change",{exact:true}).fill("Make first scope concise");await dialog().getByRole("button",{name:"Request Changes",exact:true}).click();await dialog().waitFor({state:"hidden"});
   await review().getByRole("button",{name:"Revise Draft",exact:true}).click();await dialog().getByLabel("Title",{exact:true}).fill("Revised fixture");await dialog().getByLabel("Body",{exact:true}).fill("## Goal\nFictional revised scope\n\n- Verify behavior\n- Preserve existing history");await dialog().getByRole("button",{name:"Save Revision",exact:true}).click();await dialog().waitFor({state:"hidden"});await review().getByRole("heading",{name:"Revised fixture",exact:true}).waitFor();
   await review().getByRole("button",{name:"Approve Draft",exact:true}).click();await proof("exact-approval",dialog());await dialog().getByRole("button",{name:"Approve Draft",exact:true}).click();await dialog().waitFor({state:"hidden"});await review().getByRole("button",{name:"Close",exact:true}).click();await page.goto(base+"/#issues");await page.getByLabel("Issue Project",{exact:true}).selectOption(fixture.local);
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
   await proof("queue",cardById(i.id));await page.getByRole("button",{name:"Settings",exact:true}).filter({visible:true}).click();await review().getByLabel("Settings Project",{exact:true}).selectOption(fixture.local);await review().getByRole("button",{name:"Queue Settings",exact:true}).click();await dialog().getByLabel("Auto-Order",{exact:true}).check();await proof("settings",dialog());await dialog().getByRole("button",{name:"Save Settings",exact:true}).click();await dialog().waitFor({state:"hidden"});await review().getByRole("button",{name:"Close",exact:true}).click();
   s=await state();q=s.projects.find(p=>p.id===fixture.local).queueControl;assert.equal(q.autoImplementation,false);assert.equal(q.autoOrder,true);
   await confirm(cardById(i.id),"Unqueue");await cardById(i.id).getByRole("button",{name:"Queue Issue",exact:true}).waitFor();await confirm(cardById(i.id),"Queue Issue");
   await confirm(cardById(i.id),"Start");await cardById(i.id).getByText("Selected Root",{exact:true}).waitFor();s=await state();assert.equal(s.projects.find(p=>p.id===fixture.local).queueControl.activeIssueId,i.id);assert.equal(s.projects.find(p=>p.id===fixture.local).lifecycle.activeWorker,false);await proof("selected",cardById(i.id));
   await page.getByLabel("Issue Project",{exact:true}).selectOption(fixture.remote);await card("Investigate fictional settings issue").getByText("Verification Pending",{exact:true}).waitFor();await proof("unknown",card("Investigate fictional settings issue"));
   await page.goto(base+"/#capture");await page.getByRole("heading",{name:"Capture",exact:true}).waitFor();await page.getByRole("button",{name:"Request Issue",exact:true}).click();await dialog().getByLabel("Project",{exact:true}).selectOption(fixture.local);await dialog().getByLabel("Request",{exact:true}).fill("Fictional Capture request");await dialog().getByRole("button",{name:"Prepare Draft",exact:true}).click();await dialog().waitFor({state:"hidden"});assert.ok((await state()).issues.some(i=>i.title==="Fictional Capture request"));
   assert.deepEqual(errors,[]);console.log(name,width+"x"+height,"PASS: actual owner request split, draft feedback/revision/exact approval, local identity, queue order, settings, unqueue/requeue/manual Start, unknown adapter, Capture request");
  }finally{await page.close();child.kill();await new Promise(r=>child.once("exit",r));await rm(dir,{recursive:true,force:true})}
 }
}finally{await browser.close()}
