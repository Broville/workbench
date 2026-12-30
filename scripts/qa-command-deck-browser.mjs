import {createRequire} from "node:module";
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||"playwright");
import assert from "node:assert/strict";
import {mkdtemp,mkdir,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import net from "node:net";
import {spawn} from "node:child_process";
import {seedPMFixture,satisfyOwnerFixture} from "./pm-fixture.mjs";
const out=path.resolve(process.env.WORKBENCH_PROOF_DIR||".tmp/command-deck-proof");await mkdir(out,{recursive:true});
const dir=await mkdtemp(path.join(tmpdir(),"wb-command-fixture-")),file=path.join(dir,"state.json"),fixture=await seedPMFixture(file),sock=net.createServer();
await new Promise(r=>sock.listen(0,"127.0.0.1",r));const port=sock.address().port;await new Promise(r=>sock.close(r));
const child=spawn(process.execPath,["server/local.mjs","--data",file,"--port",String(port)],{stdio:["ignore","pipe","pipe"]});await new Promise((r,j)=>{let t=setTimeout(()=>j(Error("fixture start")),8000);child.stdout.once("data",()=>{clearTimeout(t);r()});child.once("exit",j)});
const base="http://127.0.0.1:"+port,browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||"/usr/bin/chromium",headless:true,args:["--no-sandbox"]});
const sizes=[["Desktop",1440,900],["Compact-Desktop",1050,700],["Tablet-Landscape",1180,820],["Tablet-Portrait",820,1180],["Mobile-Landscape",880,400],["Mobile-Portrait",400,880]];
try{for(const [name,width,height] of sizes){
 const page=await browser.newPage({viewport:{width,height},isMobile:name.startsWith("Mobile"),hasTouch:name.startsWith("Tablet")||name.startsWith("Mobile")}),errors=[],external=[];
 page.on("pageerror",e=>errors.push(e.message));page.on("request",r=>{if(!r.url().startsWith(base)&&!r.url().startsWith("blob:"))external.push(r.url())});
 const state=await page.request.get(base+"/api/state").then(r=>r.json()),attention=state.commandDeck.attention;
 const proof=async name2=>{assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,name+" overflow "+name2);await page.screenshot({path:path.join(out,name+"-"+name2+".png")})};
 await page.goto(base+"/#today");await page.getByRole("heading",{name:"Command Deck",exact:true}).waitFor();
 assert.equal(await page.locator(".attention-card").count(),Math.min(3,attention.length));for(const a of attention.slice(0,3))assert.equal(await page.locator(".attention-card").filter({hasText:a.title}).count(),1);
 assert.equal(await page.getByRole("heading",{name:"Worker Status",exact:true}).count(),0);assert.equal(await page.getByText("No Current Worker Leases",{exact:true}).count(),0);
 assert.equal(await page.locator("[data-progress-id]").count(),state.commandDeck.progress.length);for(const w of state.commandDeck.progress){const row=page.locator('[data-progress-id="'+w.id+'"]');assert.equal(await row.locator("p").count(),0);assert.equal(await row.getByRole("link",{name:"Open Issue",exact:true}).count(),1)}
 const release=page.locator('[data-progress-id="'+fixture.release.issueId+'"]');assert.equal(await release.locator("[data-lifecycle-status=blocked]").count(),1);assert.equal(await release.locator("[data-lifecycle-status]").count(),1);assert.equal(await release.getByRole("link",{name:"CI Evidence",exact:true}).count(),1);assert.equal(await release.getByRole("link",{name:"Open Review",exact:true}).count(),0);assert.equal(await release.getByRole("link",{name:"Release Evidence",exact:true}).count(),1);await release.scrollIntoViewIfNeeded();await proof("Release-Blocked");
 await page.goto(base+"/#reviews/"+encodeURIComponent(fixture.release.reviewId));await page.locator("#detail-layer").getByRole("button",{name:"Technical Details",exact:true}).click();await page.locator("#dialog").getByRole("heading",{name:"Exact Release Plan",exact:true}).waitFor();assert.equal(await page.locator("#dialog").getByText("Previous Private Site Source (Checkout Prerequisite)",{exact:true}).count(),1);await proof("Release-Plan");await page.locator("#dialog").getByRole("button",{name:"Close Technical Details",exact:true}).click();await page.locator("#detail-layer[open]").waitFor();assert.equal(await page.locator("#detail-layer").getByText("Exact merge and normal Production promotion approved. Independent qualification and platform permissions remain required.",{exact:true}).count(),1);await page.goto(base+"/#today");await page.getByRole("heading",{name:"Command Deck",exact:true}).waitFor();
 const pending=page.locator('[data-progress-id="'+fixture.ownerDecision.issueId+'"]');assert.equal(await pending.getByText("Needs Review",{exact:true}).count(),1);assert.equal(await pending.getByRole("link",{name:"Open Review",exact:true}).count(),1);await pending.scrollIntoViewIfNeeded();await proof("Selected-Pending");
 await pending.getByRole("link",{name:"Open Review",exact:true}).click();await page.locator("#detail-layer").getByRole("heading",{name:"Choose Fictional CI Fallback",exact:true}).waitFor();await proof("Exact-Owner-Question");
 await page.goto(base+"/#today");await page.getByRole("heading",{name:"Command Deck",exact:true}).waitFor();await proof("Command-Deck");
 await page.goto(base+"/#reviews");await page.getByRole("heading",{name:"Review Studio",exact:true}).waitFor();assert.equal(await page.locator(".attention-card").count(),attention.filter(a=>a.kind!=="workshop").length);
 assert.equal(await page.getByRole("button",{name:"New Review",exact:true}).count(),0);assert.equal(await page.getByRole("button",{name:"New Workshop",exact:true}).count(),0);
 for(const kind of ["Issue Draft Approval","PM Testing Approval","Response Required","Visual Preferences"])await page.getByRole("heading",{name:kind,exact:true}).waitFor();
 await proof("Review-Desk");
 const pm=page.locator(".attention-card").filter({hasText:"Review Fictional Candidate"}).getByRole("button",{name:"Open Showcase"});await pm.focus();await pm.press("Enter");await page.locator("#detail-layer").getByRole("heading",{name:"Review Fictional Candidate",exact:true}).waitFor();
 await page.getByRole("button",{name:"Request Changes",exact:true}).click();let d=page.locator("#dialog");await d.getByLabel("Grade (Optional)",{exact:true}).selectOption("A++");await d.getByLabel("Actionable Feedback",{exact:true}).fill("Fictional unsent draft");await d.getByRole("button",{name:"Cancel",exact:true}).click();await page.reload();await page.getByRole("button",{name:"Request Changes",exact:true}).click();d=page.locator("#dialog");assert.equal(await d.getByLabel("Grade (Optional)",{exact:true}).inputValue(),"A++");assert.equal(await d.getByLabel("Actionable Feedback",{exact:true}).inputValue(),"Fictional unsent draft");await proof("Exact-Feedback-Draft");await d.getByRole("button",{name:"Cancel",exact:true}).click();
 await page.goto(base+"/#projects");await page.getByRole("heading",{name:"Projects",exact:true}).waitFor();const project=page.locator('[data-project-id="'+fixture.pm.pid+'"]');await project.scrollIntoViewIfNeeded();await project.getByRole("link",{name:"GitHub Issue",exact:true}).waitFor();await project.getByRole("link",{name:"GitHub PR",exact:true}).waitFor();await project.getByRole("link",{name:"GitHub Checks",exact:true}).waitFor();await proof("Project-Source-Actions");
 assert.equal((await page.request.get(base+"/api/state").then(r=>r.json())).revision,state.revision);if(name==="Mobile-Portrait"){
  await satisfyOwnerFixture(file,fixture.ownerDecision.pid,fixture.ownerDecision.issueId);
  await page.goto(base+"/#reviews/"+encodeURIComponent(fixture.ownerDecision.id));await page.reload();await page.locator("#detail-layer").getByRole("heading",{name:"No Longer Required",exact:true}).waitFor();assert.equal(await page.getByRole("button",{name:"Send Response",exact:true}).count(),0);
  const after=await page.request.get(base+"/api/state").then(r=>r.json());assert.equal(after.questions.find(q=>q.id===fixture.ownerDecision.id).response,undefined);assert.ok(after.commandDeck.attention.some(a=>a.targetId===fixture.questionId));assert.equal(after.commandDeck.attention.some(a=>a.targetId===fixture.ownerDecision.id),false);await proof("Owner-Question-Obsolete");
 }
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);console.log(name,width+"x"+height,"PASS: one attention inbox, exact PM keyboard action, persistent unsent draft, scoped source links, no unintended mutation");await page.close();
}}finally{await browser.close();child.kill();await new Promise(r=>child.once("exit",r));await rm(dir,{recursive:true,force:true});}
