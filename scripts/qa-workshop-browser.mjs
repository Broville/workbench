import {createRequire} from "node:module";
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||"playwright");
import assert from "node:assert/strict";
import {mkdtemp,mkdir,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import net from "node:net";
import {spawn} from "node:child_process";
import {seedWorkshopFixture,sampleImage} from "./workshop-fixture.mjs";
import {sha256} from "../core/attachment-validation.mjs";
const output=path.resolve(process.env.WORKBENCH_PROOF_DIR||".tmp/workshop-proofs");await mkdir(output,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||"/usr/bin/chromium",headless:true,args:["--no-sandbox"]});
try{for(const [name,width,height] of [["desktop",1440,900],["tablet",1180,820],["phone",400,880]]){
 const dir=await mkdtemp(path.join(tmpdir(),"wb-workshop-fictional-")),data=path.join(dir,"state.json"),fixture=await seedWorkshopFixture(data),sock=net.createServer();
 await new Promise(r=>sock.listen(0,"127.0.0.1",r));const port=sock.address().port;await new Promise(r=>sock.close(r));
 const child=spawn(process.execPath,["server/local.mjs","--data",data,"--port",String(port)],{stdio:["ignore","pipe","pipe"]});
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error("server startup timeout")),5000);child.once("exit",c=>reject(Error("server "+c)));child.stdout.once("data",()=>{clearTimeout(timer);resolve()})});
 const page=await browser.newPage({viewport:{width,height},isMobile:name==="phone",hasTouch:name!=="desktop",acceptDownloads:true});const errors=[];page.on("pageerror",e=>errors.push(e.message));const base="http://127.0.0.1:"+port,dialog=()=>page.locator("#dialog"),preview=()=>page.locator(".preview-dialog"),state=async()=>await(await page.request.get(base+"/api/state")).json();
 const proof=async(label)=>{await page.screenshot({path:path.join(output,name+"-"+label+".png")});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),"Viewport overflow")};
 const image=Buffer.concat([Buffer.from(sampleImage(0)),Buffer.alloc(4096),Buffer.alloc(64,255)]),progressive=Buffer.concat([await readFile(new URL("../tests/fixtures/fictional-progressive.jpg",import.meta.url)),Buffer.alloc(7)]);const file=(n,bytes=sampleImage(0))=>({name:n,mimeType:"image/jpeg",buffer:Buffer.from(bytes)});
 const inject=async(locator,event,n,bytes)=>locator.evaluate((e,{event,n,bytes})=>{const d=new DataTransfer();d.items.add(new File([new Uint8Array(bytes)],n,{type:"image/jpeg"}));e.dispatchEvent(event==="paste"?new ClipboardEvent("paste",{clipboardData:d,bubbles:true,cancelable:true}):new DragEvent("drop",{dataTransfer:d,bubbles:true,cancelable:true}))},{event,n,bytes:Array.from(bytes)});
 try{
 await page.goto(base+"/#issues");await page.getByRole("heading",{name:"Issue Library",exact:true}).waitFor();await page.getByLabel("Issue Project",{exact:true}).selectOption(fixture.projectId);
 await page.locator("#main").getByRole("button",{name:"Request Issue",exact:true}).click();await dialog().getByLabel("Request",{exact:true}).fill("Fictional browser request");
 await dialog().getByLabel("Attachments (Optional)",{exact:true}).setInputFiles(file("Remove.jpg"));await dialog().getByRole("button",{name:"Remove",exact:true}).click();
 await inject(dialog().locator(".attachment-drop"),"drop","Drop.jpg",image);await dialog().getByText("Drop.jpg",{exact:true}).waitFor();
 await inject(dialog().locator(".attachment-drop"),"paste","Paste.jpg",progressive);await dialog().getByText("Paste.jpg",{exact:true}).waitFor();assert.ok(!await dialog().getByRole("button",{name:"Cancel Staged Upload",exact:true}).isVisible());await proof("issue-upload");
 await dialog().getByRole("button",{name:"Prepare Draft",exact:true}).click();await dialog().waitFor({state:"hidden"});
 const s=await state(),r=s.intakes.find(x=>x.input.text==="Fictional browser request");assert.equal(r.input.artifactIds.length,2);
 const source=Buffer.from(sampleImage(0)),app1=Buffer.from("ffe1002245786966000049492a0008000000010012010300010000000600000000000000","hex"),rotated=Buffer.concat([source.subarray(0,2),app1,source.subarray(2),Buffer.alloc(7)]);
 const measured=await page.evaluate(async inputs=>{const result=[];for(const bytes of inputs){const bitmap=await createImageBitmap(new Blob([new Uint8Array(bytes)],{type:"image/jpeg"}));result.push([bitmap.width,bitmap.height]);bitmap.close()}return result},[image,progressive,rotated].map(b=>Array.from(b)));
 assert.deepEqual(measured,[[640,360],[12,8],[360,640]]);
 for(const [index,bytes] of [image,progressive].entries()){const b=s.artifactBindings.find(x=>x.id===r.input.artifactIds[index]);assert.equal(b.sha256,await sha256(bytes));for(const suffix of ["","?download=1"]){const response=await page.request.get(base+"/api/attachments/files/"+b.id+suffix);assert.equal(response.status(),200);assert.deepEqual(await response.body(),bytes)}}
 const issue=s.issues.find(x=>x.requestId===r.id);assert.ok(s.commandDeck.attention.some(x=>x.targetId===issue.id));const approved=await page.request.post(base+"/api/actions",{data:{revision:s.revision,type:"issue.approve",payload:{projectId:issue.projectId,issueId:issue.id,draftRevision:issue.draftRevision,title:issue.title,body:issue.body}}});assert.equal(approved.status(),200);const materialized=await approved.json();assert.equal(materialized.issues.find(x=>x.id===issue.id).status,"open");assert.ok(!materialized.commandDeck.attention.some(x=>x.targetId===issue.id));assert.deepEqual(materialized.intakes.find(x=>x.id===r.id).input.artifactIds,r.input.artifactIds);
 // Active visuals remain actionable in Review Studio; their old routes do not
 // resurrect a standalone conversation surface.
 await page.goto(base+"/#reviews");await page.getByRole("heading",{name:"Review Studio",exact:true}).waitFor();
 const card=page.locator('[data-target-id="'+fixture.reviewId+'"]');
 await card.getByRole("button",{name:"Compare Options",exact:true}).click();
 await page.locator("#detail-layer").getByRole("heading",{name:"Fictional Visual Workshop",exact:true}).waitFor();await proof("visual-review");
 await page.goto(base+"/#reviews/"+encodeURIComponent(fixture.reviewId));await page.reload();await page.locator("#detail-layer").getByRole("heading",{name:"Fictional Visual Workshop",exact:true}).waitFor();await page.getByRole("button",{name:"Copy Markdown",exact:true}).waitFor();assert.ok(await page.locator(".review-detail .markdown-body").count()>0);
 const first=page.locator(".workshop-option").first();await first.getByRole("button",{name:/^Preview /}).click();if(name==="phone")await preview().getByRole("button",{name:"Zoom In",exact:true}).tap();else{await preview().getByLabel("Image Zoom",{exact:true}).focus();await page.keyboard.press("ArrowRight")}await preview().getByText("125%",{exact:true}).waitFor();await proof("full-size-preview");
 const [download]=await Promise.all([page.waitForEvent("download"),preview().getByRole("link",{name:/^Download /}).click()]);assert.ok((await readFile(await download.path())).length>0);await preview().getByRole("button",{name:"Close",exact:true}).click();
 await page.locator(".workshop-option").filter({has:page.getByRole("heading",{name:"Calm Layout",exact:true})}).getByLabel("Grade (Optional)",{exact:true}).selectOption("A++");await page.locator(".workshop-option").filter({has:page.getByRole("heading",{name:"Balanced Layout",exact:true})}).getByLabel("Grade (Optional)",{exact:true}).selectOption("F");await page.locator(".workshop-option").filter({has:page.getByRole("heading",{name:"Balanced Layout",exact:true})}).getByLabel("Notes (Optional)",{exact:true}).fill("Fictional direction");
 await page.getByLabel("Choose Balanced Layout",{exact:true}).check();if(name!=="phone")await page.locator(".workshop-option").first().evaluate(e=>window.scrollTo(0,window.scrollY+e.getBoundingClientRect().top-78));await proof("comparison");const [rated]=await Promise.all([page.waitForResponse(r=>r.url().endsWith("/api/actions")&&r.request().method()==="POST"&&r.ok()),page.getByRole("button",{name:"Save Ratings Draft",exact:true}).click()]);assert.equal((await rated.json()).reviews.find(x=>x.id===fixture.reviewId).ratingRevision,1);
 await page.reload();await page.locator(".workshop-option").filter({has:page.getByRole("heading",{name:"Balanced Layout",exact:true})}).getByLabel("Grade (Optional)",{exact:true}).waitFor();assert.equal(await page.locator(".workshop-option").filter({has:page.getByRole("heading",{name:"Balanced Layout",exact:true})}).getByLabel("Grade (Optional)",{exact:true}).inputValue(),"F");assert.ok(await page.getByLabel("Choose Balanced Layout",{exact:true}).isChecked());await page.getByRole("button",{name:"Record Direction",exact:true}).click();await page.locator("#detail-layer").waitFor({state:"hidden"});assert.equal(new URL(page.url()).hash,"#reviews");await page.goto(base+"/#activity/"+encodeURIComponent(fixture.reviewId));await page.locator("#detail-layer").getByRole("heading",{name:"Recorded Decision And Feedback",exact:true}).waitFor();
 assert.equal((await state()).reviews.find(x=>x.id===fixture.reviewId).decision.grade,"F");
 assert.equal(await page.getByRole("link",{name:"Continue Visual Workshop",exact:true}).count(),0);
 const afterDirection=await state();
 await page.goto(base+"/#workshops/"+encodeURIComponent(fixture.reviewId));await page.locator("#detail-layer").getByRole("heading",{name:"Recorded Decision And Feedback",exact:true}).waitFor();await proof("legacy-visual-history");
 assert.equal((await state()).revision,afterDirection.revision);
 // Existing Guide link and verified-absence creation use a single control in project details.
 await page.goto(base+"/#projects");await page.getByRole("button",{name:"Workshop Fixture",exact:true}).click();let guideLayer=page.locator("#detail-layer");
 assert.equal(await guideLayer.getByRole("link",{name:"Development Field Guide",exact:true}).getAttribute("href"),"https://example.test/fictional-guide");await guideLayer.getByText(/Production · 1.0 \(historical\)/).waitFor();await proof("verified-existing-guide");await guideLayer.getByRole("button",{name:"Close",exact:true}).click();
 const absent=(await state()).projects.find(p=>p.guideAccess?.state==="absent");assert.ok(absent);await page.getByRole("button",{name:absent.name,exact:true}).click();await guideLayer.getByRole("button",{name:"Create Field Guide",exact:true}).click();await guideLayer.getByRole("button",{name:"Field Guide Requested",exact:true}).waitFor();assert.equal(await guideLayer.getByRole("button",{name:"Create Field Guide",exact:true}).count(),0);assert.equal((await state()).projects.find(p=>p.id===absent.id).guideLink.request.status,"pending");await guideLayer.getByRole("button",{name:"Close",exact:true}).click();
 // Historical conversations remain read-only or explicitly unavailable; the
 // former standalone workflow must never expose new sessions, sending or issue generation.
 const beforeLegacy=await state();
 await page.goto(base+"/#workshops");await page.getByRole("heading",{name:"Activity",exact:true}).waitFor();
 assert.equal(await page.locator('nav a[href="#workshops"]').count(),0);
 assert.equal(await page.getByRole("button",{name:"New Workshop",exact:true}).count(),0);
 await page.goto(base+"/#workshops/fixture-chat-one");const historical=page.locator("#detail-layer");
 await historical.getByRole("heading",{name:"Historical Workshop",exact:true}).waitFor();
 assert.equal(await historical.getByRole("button",{name:"Send Message",exact:true}).count(),0);
 assert.equal(await historical.getByRole("button",{name:"Generate Issues",exact:true}).count(),0);
 assert.equal(await historical.getByLabel("Message",{exact:true}).count(),0);
 await proof("legacy-conversation-safe");
 assert.equal((await state()).revision,beforeLegacy.revision);
 assert.deepEqual(errors,[]);console.log(name,width+"x"+height,"PASS: file picker/remove/drop/paste, padded baseline/progressive private exact bytes, fulfilled request clears, zoom/download, independent grades/direction, exact historical deep links and retired conversation read-only");
 }catch(e){await proof("failure");throw e}finally{await page.close();child.kill();await new Promise(r=>child.once("exit",r));await rm(dir,{recursive:true,force:true})}
}}finally{await browser.close()}
