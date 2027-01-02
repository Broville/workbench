import {createRequire} from "node:module";
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||"playwright");
import assert from "node:assert/strict";
import {mkdtemp,mkdir} from "node:fs/promises";
import path from "node:path";
import {tmpdir} from "node:os";
import net from "node:net";
import {spawn} from "node:child_process";
import {seedPMFixture} from "./pm-fixture.mjs";
const out=path.resolve(process.env.WORKBENCH_PROOF_DIR||".tmp/in-tab-proof");await mkdir(out,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||"/usr/bin/chromium",headless:true,args:["--no-sandbox"]});
try{for(const [name,width,height] of [["desktop",1440,1000],["tablet-landscape",1180,820],["tablet-portrait",820,1180],["phone-landscape",880,400],["phone",400,880]]){
 const dir=await mkdtemp(path.join(tmpdir(),"wb-in-tab-fictional-")),file=path.join(dir,"state.json"),fixture=await seedPMFixture(file),sock=net.createServer();
 await new Promise(r=>sock.listen(0,"127.0.0.1",r));const port=sock.address().port;await new Promise(r=>sock.close(r));
 const child=spawn(process.execPath,["server/local.mjs","--data",file,"--port",String(port)],{stdio:["ignore","pipe","pipe"]});await new Promise((r,j)=>{let t=setTimeout(()=>j(Error("fixture start")),10000);child.stdout.once("data",()=>{clearTimeout(t);r()});child.once("exit",j)});
 const base="http://127.0.0.1:"+port,page=await browser.newPage({viewport:{width,height},isMobile:name.startsWith("phone"),hasTouch:name!=="desktop"}),errors=[];page.on("pageerror",e=>errors.push(e.message));
 const dl=page.locator("#detail-layer"),dlg=page.locator("#dialog"),heading=t=>page.locator("#main").getByRole("heading",{name:t,exact:true}),active=async()=>page.locator('[aria-current="page"]').first().getAttribute("aria-label"),close=async()=>{await page.locator("#detail-close").click();await dl.waitFor({state:"hidden"})};
 const check=async(label,tab)=>{assert.equal(await active(),tab,label+" changed the explicit main tab");assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await page.screenshot({path:path.join(out,name+"-"+label+".png")})};
 try{
  await page.goto(base+"/#reviews/"+encodeURIComponent(fixture.pm.reviewId));await dl.getByRole("heading",{name:"Review Fictional Candidate",exact:true}).waitFor();await heading("Review Studio").waitFor();await dl.getByRole("button",{name:"Approve Exact Candidate",exact:true}).click();await dlg.getByRole("button",{name:"Cancel",exact:true}).click();await dl.getByRole("button",{name:"Approve Exact Candidate",exact:true}).click();await dlg.getByRole("button",{name:"Approve Exact Candidate",exact:true}).click();await dlg.waitFor({state:"hidden"});await page.waitForFunction(id=>document.querySelector('[data-review-id="'+id+'"]')===null,fixture.pm.reviewId);await page.waitForTimeout(300);await check("Approval-Stays-Review","Review");await heading("Review Studio").waitFor();assert.ok(!(await page.locator("#main").textContent()).includes("Historical Reviews"));
  if(await dl.isVisible())await close();
  await page.goto(base+"/#today");await heading("Command Deck").waitFor();const open=page.locator("[data-progress-id]").filter({has:page.getByRole("link",{name:"Open Issue",exact:true})}).first().getByRole("link",{name:"Open Issue",exact:true});await open.click();await dl.waitFor({state:"visible"});await check("Command-Deck-Issue","Command Deck");await close();await check("Command-Deck-Return","Command Deck");
  const review=page.locator("[data-progress-id]").filter({has:page.getByRole("link",{name:"Open Review",exact:true})}).first().getByRole("link",{name:"Open Review",exact:true});await review.click();await dl.waitFor({state:"visible"});await check("Command-Deck-Review","Command Deck");await page.reload();await dl.waitFor({state:"visible"});await check("Reload-Same-Origin","Command Deck");await close();
  await page.goto(base+"/#projects");await heading("Projects").waitFor();const project=page.locator('[data-project-id="'+fixture.pm.pid+'"]');await project.locator(".project-title-button").click();await dl.waitFor({state:"visible"});await check("Project-Details","Projects");const nested=dl.getByRole("button",{name:"Issue Library",exact:true});await nested.click();await dl.waitFor({state:"visible"});await check("Project-Issue-Library","Projects");await close();
  await page.goto(base+"/#issues");await heading("Issue Library").waitFor();await page.getByLabel("Issue Project",{exact:true}).selectOption(fixture.pm.pid);const issue=page.locator('[data-issue-id="'+fixture.pm.issueId+'"]');await issue.getByRole("button",{name:/PM Testing/}).click();await dl.waitFor({state:"visible"});await check("Issue-Historical-Review","Issues");await close();assert.equal(await page.getByLabel("Issue Project",{exact:true}).inputValue(),fixture.pm.pid);
  await page.goto(base+"/#activity");await heading("Activity").waitFor();const historical=page.locator("[data-history-id]").filter({hasText:"Review Fictional Candidate"}).first();await historical.getByRole("link",{name:"Open Historical Review",exact:true}).click();await dl.waitFor({state:"visible"});await check("Activity-Historical","Activity");await close();
  await page.goto(base+"/#activity");await heading("Activity").waitFor();await page.locator("#request-issue-global").click();await dlg.getByRole("heading",{name:"Request Issue",exact:true}).waitFor();await dlg.getByRole("button",{name:"Cancel",exact:true}).click();await dlg.waitFor({state:"hidden"});await check("Global-Request-Return","Activity");
  await page.goto(base+"/#reviews/"+encodeURIComponent(fixture.pm.reviewId));await dl.waitFor({state:"visible"});await check("Direct-Historical-Review","Review");await close();await heading("Review Studio").waitFor();assert.deepEqual(errors,[]);
  console.log(name+" PASS actual approval stays Review Studio, all detail overlays keep origin, reload/deep link and historical access");
 }finally{await page.close();child.kill()}
}}finally{await browser.close()}
