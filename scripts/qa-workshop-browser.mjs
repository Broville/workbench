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
 const page=await browser.newPage({viewport:{width,height},isMobile:name==="phone",hasTouch:name!=="desktop",acceptDownloads:true});const errors=[];page.on("pageerror",e=>errors.push(e.message));const base="http://127.0.0.1:"+port,dialog=()=>page.getByRole("dialog").last(),state=async()=>await(await page.request.get(base+"/api/state")).json();
 const proof=async(label)=>{await page.screenshot({path:path.join(output,name+"-"+label+".png")});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),"Viewport overflow")};
 const image=Buffer.from(sampleImage(0));const file=(n,bytes=sampleImage(0))=>({name:n,mimeType:"image/jpeg",buffer:Buffer.from(bytes)});
 const inject=async(locator,event,n,bytes)=>locator.evaluate((e,{event,n,bytes})=>{const d=new DataTransfer();d.items.add(new File([new Uint8Array(bytes)],n,{type:"image/jpeg"}));e.dispatchEvent(event==="paste"?new ClipboardEvent("paste",{clipboardData:d,bubbles:true,cancelable:true}):new DragEvent("drop",{dataTransfer:d,bubbles:true,cancelable:true}))},{event,n,bytes:Array.from(bytes)});
 try{
 await page.goto(base+"/#issues");await page.getByRole("heading",{name:"Issue Library",exact:true}).waitFor();await page.getByLabel("Issue Project",{exact:true}).selectOption(fixture.projectId);
 await page.getByRole("button",{name:"Request Issue",exact:true}).click();await dialog().getByLabel("Request",{exact:true}).fill("Fictional browser request");
 await dialog().getByLabel("Attachments (Optional)",{exact:true}).setInputFiles(file("Remove.jpg"));await dialog().getByRole("button",{name:"Remove",exact:true}).click();
 await inject(dialog().locator(".attachment-drop"),"drop","Drop.jpg",image);await dialog().getByText("Drop.jpg",{exact:true}).waitFor();
 await inject(dialog().locator(".attachment-drop"),"paste","Paste.jpg",sampleImage(1));await dialog().getByText("Paste.jpg",{exact:true}).waitFor();assert.ok(!await dialog().getByRole("button",{name:"Cancel Staged Upload",exact:true}).isVisible());await proof("issue-upload");
 await dialog().getByRole("button",{name:"Prepare Draft",exact:true}).click();await dialog().waitFor({state:"hidden"});
 const s=await state(),r=s.intakes.find(x=>x.input.text==="Fictional browser request");assert.equal(r.input.artifactIds.length,2);
 const b=s.artifactBindings.find(x=>x.id===r.input.artifactIds[0]);assert.equal(b.sha256,await sha256(image));assert.equal(await sha256(new Uint8Array(await(await page.request.get(base+"/api/attachments/files/"+b.id)).body())),b.sha256);
 await page.goto(base+"/#reviews/"+encodeURIComponent(fixture.reviewId));await page.getByRole("heading",{name:"Fictional Visual Workshop",exact:true}).waitFor();await page.getByRole("button",{name:"Copy Markdown",exact:true}).waitFor();assert.ok(await page.locator(".review-detail .markdown-body").count()>0);
 const first=page.locator(".workshop-option").first();await first.getByRole("button",{name:"Full-Size Preview"}).click();if(name==="phone")await dialog().getByRole("button",{name:"Zoom In",exact:true}).tap();else{await dialog().getByLabel("Image Zoom",{exact:true}).focus();await page.keyboard.press("ArrowRight")}await dialog().getByText("125%",{exact:true}).waitFor();await proof("full-size-preview");
 const [download]=await Promise.all([page.waitForEvent("download"),dialog().getByRole("link",{name:"Download",exact:true}).click()]);assert.ok((await readFile(await download.path())).length>0);await dialog().getByRole("button",{name:"Close",exact:true}).click();
 await page.locator(".workshop-option").filter({has:page.getByRole("heading",{name:"Calm Layout",exact:true})}).getByLabel("Grade (Optional)",{exact:true}).selectOption("A++");await page.locator(".workshop-option").filter({has:page.getByRole("heading",{name:"Balanced Layout",exact:true})}).getByLabel("Grade (Optional)",{exact:true}).selectOption("F");await page.locator(".workshop-option").filter({has:page.getByRole("heading",{name:"Balanced Layout",exact:true})}).getByLabel("Notes (Optional)",{exact:true}).fill("Fictional direction");
 await page.getByLabel("Choose Balanced Layout",{exact:true}).check();if(name!=="phone")await page.locator(".workshop-option").first().evaluate(e=>window.scrollTo(0,window.scrollY+e.getBoundingClientRect().top-78));await proof("comparison");const [rated]=await Promise.all([page.waitForResponse(r=>r.url().endsWith("/api/actions")&&r.request().method()==="POST"&&r.ok()),page.getByRole("button",{name:"Save Ratings Draft",exact:true}).click()]);assert.equal((await rated.json()).reviews.find(x=>x.id===fixture.reviewId).ratingRevision,1);
 await page.reload();await page.locator(".workshop-option").filter({has:page.getByRole("heading",{name:"Balanced Layout",exact:true})}).getByLabel("Grade (Optional)",{exact:true}).waitFor();assert.equal(await page.locator(".workshop-option").filter({has:page.getByRole("heading",{name:"Balanced Layout",exact:true})}).getByLabel("Grade (Optional)",{exact:true}).inputValue(),"F");assert.ok(await page.getByLabel("Choose Balanced Layout",{exact:true}).isChecked());await page.getByRole("button",{name:"Record Direction",exact:true}).click();await page.getByText("Direction Recorded",{exact:true}).waitFor();
 assert.equal((await state()).reviews.find(x=>x.id===fixture.reviewId).decision.grade,"F");
 await page.getByRole("button",{name:"New Iteration",exact:true}).click();await dialog().getByRole("button",{name:"Create Draft",exact:true}).click();await dialog().waitFor({state:"hidden"});
 const next=(await state()).reviews.find(x=>x.previousReviewId===fixture.reviewId);assert.equal(next.options.length,3);assert.ok(next.options.every(o=>!(s.reviews.find(x=>x.id===fixture.reviewId).options.some(prior=>prior.id===o.id))));
 await page.goto(base+"/#reviews/"+encodeURIComponent(next.id));await page.getByRole("button",{name:"Save Draft",exact:true}).waitFor();await page.getByLabel("Visual Options (PNG/JPEG)",{exact:true}).setInputFiles(file("New-Option.jpg",sampleImage(2)));await page.getByText("New-Option.jpg",{exact:true}).waitFor();const [savedDraft]=await Promise.all([page.waitForResponse(r=>r.url().endsWith("/api/actions")&&r.request().method()==="POST"&&r.ok()),page.getByRole("button",{name:"Save Draft",exact:true}).click()]);const savedReview=(await savedDraft.json()).reviews.find(x=>x.id===next.id);assert.equal(savedReview.options.length,4);assert.equal(savedReview.draftRevision,2);await page.getByText(/Draft Revision 2/).waitFor();await page.reload();await page.getByText(/Draft Revision 2/).waitFor();await page.evaluate(()=>window.scrollTo(0,0));await page.getByRole("button",{name:"Save Draft",exact:true}).waitFor();await proof("iteration-draft");
 await page.getByRole("button",{name:"Publish Review",exact:true}).click();await dialog().getByRole("button",{name:"Publish Review",exact:true}).click();await page.getByText("Awaiting Visual Direction",{exact:true}).waitFor();
 assert.deepEqual(errors,[]);console.log(name,width+"x"+height,"PASS: file picker/remove/drop/paste, private exact bytes, zoom/download, independent grades/direction, draft reload/iteration/new IDs, publish");
 }catch(e){await proof("failure");throw e}finally{await page.close();child.kill();await new Promise(r=>child.once("exit",r));await rm(dir,{recursive:true,force:true})}
}}finally{await browser.close()}
