// Optional real browser QA, requires an already available Playwright + Chromium runtime.
import {createRequire} from "node:module";
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||"playwright");
import assert from "node:assert/strict";
import {demoState} from "../core/state.mjs";
import {mkdtemp,writeFile,mkdir,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import net from "node:net";
import {spawn} from "node:child_process";
const output=path.resolve(process.env.WORKBENCH_PROOF_DIR||".tmp/foundation-proofs");
await mkdir(output,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||"/usr/bin/chromium",headless:true,args:["--no-sandbox"]});
const fixtures=[["desktop",1440,900],["tablet",1180,820],["phone",400,880]];
try{
 for(const [name,width,height] of fixtures){
  const dir=await mkdtemp(path.join(tmpdir(),"wb-browser-fictional-")),data=path.join(dir,"state.json");
  const state=demoState();
  state.workstreams[0].reporterId="robot";state.workstreams[0].reporterLabel="Fictional Reporter";
  state.workstreams.push({...state.workstreams[0],id:"stale-fixture",title:"Older Fixture",updatedAt:new Date(Date.now()-25*3600000).toISOString()});
  state.reviews.push({id:"external-fixture",projectId:"atlas",title:"External Fixture",description:"No automatic cross-origin request.",status:"pending",options:[{id:"a",label:"External option",description:"",mediaUrl:"https://example.com/tracker.png"},{id:"b",label:"No media",description:"",mediaUrl:""}],decision:null});
  await writeFile(data,JSON.stringify(state),{mode:0o600});
  const socket=net.createServer();await new Promise(r=>socket.listen(0,"127.0.0.1",r));const port=socket.address().port;await new Promise(r=>socket.close(r));
  const child=spawn(process.execPath,["server/local.mjs","--data",data,"--port",String(port)],{stdio:["ignore","pipe","pipe"]});
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error("server startup timeout")),5000);child.once("exit",c=>reject(Error("server exit "+c)));child.stdout.once("data",()=>{clearTimeout(timer);resolve();});});
  const page=await browser.newPage({viewport:{width,height},isMobile:name==="phone",hasTouch:name!=="desktop"});
  const errors=[],remote=[];page.on("pageerror",e=>errors.push(e.message));page.on("request",r=>{if(r.url().startsWith("https://example.com/"))remote.push(r.url());});
  // No external network request; fail if application tries.
  await page.route("https://example.com/**",r=>r.abort());
  const base="http://127.0.0.1:"+port;
  try{
   await page.goto(base);await page.getByRole("heading",{name:"Command Deck",exact:true}).waitFor();
   // Demo workstreams aren't managed selected roots or current worker leases.
   // Command Deck must not imply they're active. Their original diagnostics
   // still appear intact in Project Details And Controls.
   await page.getByText("No Selected Work",{exact:true}).waitFor();
   const nav=page.locator('nav[aria-label="Main navigation"]:visible');assert.equal(await nav.locator("a.nav-item").count(),6);assert.equal(await nav.locator('a[href="#capture"]').count(),0);assert.equal(await nav.locator(".nav-label:visible").count(),name==="desktop"?6:0);
   const glyphs=nav.locator("img.navigation-raster");assert.equal(await glyphs.count(),6);assert.ok(await glyphs.evaluateAll(async items=>{for(const image of items){await image.decode();if(image.naturalWidth!==128||image.naturalHeight!==128)return false;const c=document.createElement('canvas');c.width=c.height=128;const ctx=c.getContext('2d');ctx.drawImage(image,0,0);const data=ctx.getImageData(0,0,128,128).data;let zero=false,white=false;for(let n=0;n<data.length;n+=4){if(data[n+3]===0)zero=true;else if(data[n]!==255||data[n+1]!==255||data[n+2]!==255)return false;else if(data[n+3]===255)white=true;}if(!zero||!white)return false;}return true;}));
   const currentNav=nav.locator('[aria-current="page"]');assert.equal(await currentNav.evaluate(e=>getComputedStyle(e).backgroundColor),'rgb(48, 48, 51)');
   if(name!=='desktop')assert.ok(await glyphs.evaluateAll(items=>items.every(g=>{const icon=g.getBoundingClientRect(),item=g.closest('a.nav-item').getBoundingClientRect();return Math.abs((icon.left+icon.width/2)-(item.left+item.width/2))<1;})),name+' all compact glyphs remain centered, including Review with pending count');

   assert.equal(await page.locator("[data-progress-id]").count(),0);
   assert.equal(await page.getByText("Running (reported)",{exact:true}).count(),0);
   assert.equal(await page.getByText("Stale · last reported running",{exact:true}).count(),0);
   assert.equal(remote.length,0);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),name+" Today overflow");
   await page.screenshot({path:path.join(output,name+"-today.png")});
   await page.locator('a[href="#projects"]:visible').first().click();await page.getByRole("heading",{name:"Projects",exact:true}).waitFor();
   assert.ok(await page.getByText("Atlas",{exact:true}).count()>0);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),name+" Projects overflow");
   await page.getByRole("button",{name:"Atlas",exact:true}).click();const details=page.locator("#detail-layer");
   // Both unmanaged reported streams lack authenticated worker authority.
   // The central vocabulary labels them Verifying, with raw freshness retained in state.
   const recent=details.locator("article.row").filter({has:page.getByRole("heading",{name:"Map rendering",exact:true})});
   const stale=details.locator("article.row").filter({has:page.getByRole("heading",{name:"Older Fixture",exact:true})});
   await recent.getByText("Verifying",{exact:true}).waitFor();
   await stale.getByText("Verifying",{exact:true}).waitFor();
   const projected=await (await page.request.get(base+"/api/state")).json();
   assert.equal(projected.workstreams.find(w=>w.id==="map").observation.effectiveStatus,"running");
   assert.equal(projected.workstreams.find(w=>w.id==="stale-fixture").observation.effectiveStatus,"stale");
   assert.equal(await details.getByText("Running (reported)",{exact:true}).count(),0);
   assert.equal(await details.getByText("Stale · last reported running",{exact:true}).count(),0);
   assert.equal(await details.getByText("Reported by Fictional Reporter",{exact:true}).count(),2);
   await stale.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(output,name+"-status.png")});
   await details.getByRole("button",{name:"Close",exact:true}).click();
   await page.goto(base+"/#reviews/style");await page.locator("#detail-layer").getByRole("heading",{name:"Choose map styling",exact:true}).waitFor();
   await page.getByRole("radio",{name:"B — Night"}).check();
   await page.getByLabel("Grade (optional)",{exact:true}).selectOption("A+");
   await page.getByLabel("Notes",{exact:true}).fill("Fictional browser feedback");
   await page.getByRole("button",{name:"Copy Markdown",exact:true}).waitFor();assert.ok(await page.locator(".review-detail .markdown-body").count()>0);await page.getByRole("button",{name:"Record preference",exact:true}).scrollIntoViewIfNeeded();
   await page.screenshot({path:path.join(output,name+"-review.png")});
   await page.getByRole("button",{name:"Record preference",exact:true}).click();
   await page.locator("#detail-layer").waitFor({state:"hidden"});assert.equal(new URL(page.url()).hash,"#reviews");await page.goto(base+"/#activity/style");await page.locator("#detail-layer").getByText("Grade: A+",{exact:true}).first().waitFor();
   await page.goto(base+"/#reviews/external-fixture");await page.locator("#detail-layer").getByRole("heading",{name:"External Fixture",exact:true}).waitFor();
   await page.getByRole("link",{name:"Open External Preview",exact:true}).waitFor();
   assert.equal(remote.length,0);
   if(name==="phone"){
    for(let n=0;n<3;n++){await page.goto(base+"/#reviews/style");await page.locator("#detail-layer").getByRole("heading",{name:"Choose map styling",exact:true}).waitFor();assert.equal(await page.locator("dialog[open]").count(),1);await page.goto(base+"/#reviews/external-fixture");await page.locator("#detail-layer").getByRole("heading",{name:"External Fixture",exact:true}).waitFor();assert.equal(await page.locator("dialog[open]").count(),1);}
   }
   await page.goto(base+"/#capture");await page.getByRole("heading",{name:"Capture",exact:true}).waitFor();
   const captureLayer=page.locator("#detail-layer");const area=captureLayer.getByLabel("Note",{exact:true});await area.fill("Fictional browser idea");
   const captureIcons=await captureLayer.locator("button.note-icon-action").evaluateAll(nodes=>nodes.map(n=>({label:n.getAttribute("aria-label"),title:n.title,text:n.textContent.trim(),svg:n.querySelector("svg")!==null,src:n.querySelector("img")?.getAttribute("src"),width:n.getBoundingClientRect().width,height:n.getBoundingClientRect().height})));
   assert.ok(captureIcons.length>=3 && captureIcons.every(b=>b.label&&b.title===b.label&&!b.text&&!b.svg&&b.src?.endsWith(".png")&&b.width>=44&&b.height>=44),name+" accessible raster note actions and sufficient touch targets");
   assert.ok(captureIcons.some(b=>b.label==="Save Note"&&b.src==="/assets/action-save.png"),name+" floppy disk save control");
   assert.ok(await captureLayer.locator("button.note-icon-action img").evaluateAll(async images=>{for(const img of images){await img.decode();if(img.naturalWidth!==128||img.naturalHeight!==128)return false;const c=document.createElement('canvas');c.width=c.height=128;const ctx=c.getContext('2d');ctx.drawImage(img,0,0);const d=ctx.getImageData(0,0,128,128).data;let alpha=false,white=false;for(let n=0;n<d.length;n+=4){if(!d[n+3])alpha=true;else if(d[n]!==255||d[n+1]!==255||d[n+2]!==255)return false;else if(d[n+3]===255)white=true;}if(!alpha||!white)return false;}return true;}),name+" white raster controls with transparent pixels");
   const gap=await captureLayer.locator(".capture-toolbar").evaluate(n=>n.nextElementSibling.getBoundingClientRect().top-n.getBoundingClientRect().bottom);
   assert.ok(gap>=12,name+" Request Issue has space before the Note card");
   await captureLayer.getByRole('button',{name:'Save Note',exact:true}).click();
   await captureLayer.getByText("Fictional browser idea",{exact:true}).waitFor();
   const noteRow=()=>captureLayer.locator("article[data-note-id]").filter({hasText:"Fictional browser idea"}),action=page.locator("#dialog");
   assert.deepEqual(await noteRow().locator(".note-actions button").evaluateAll(nodes=>nodes.map(n=>[n.getAttribute("aria-label"),n.textContent.trim(),Boolean(n.querySelector("img")),Boolean(n.querySelector("svg"))])),[["Edit","",true,false],["Archive","",true,false],["Delete","",true,false]],name+" compact active-note icon-only controls");
   await noteRow().getByRole("button",{name:"Edit",exact:true}).click();await action.getByLabel("Note",{exact:true}).fill("Fictional browser idea updated");await action.getByRole("button",{name:"Save Changes",exact:true}).click();await captureLayer.getByText("Fictional browser idea updated",{exact:true}).waitFor();
   await noteRow().getByRole("button",{name:"Archive",exact:true}).click();await action.getByRole("button",{name:"Archive Note",exact:true}).click();await captureLayer.getByText("Fictional browser idea updated",{exact:true}).waitFor({state:"hidden"});
   await captureLayer.locator(".section-title").getByRole("button",{name:"Archive",exact:true}).click();assert.deepEqual(await noteRow().locator(".note-actions button").evaluateAll(nodes=>nodes.map(n=>[n.getAttribute("aria-label"),n.textContent.trim(),Boolean(n.querySelector("img"))])),[["Restore","",true],["Delete","",true]],name+" archived-note icon-only controls");await noteRow().getByRole("button",{name:"Restore",exact:true}).click();await action.getByRole("button",{name:"Restore Note",exact:true}).click();await captureLayer.locator(".section-title").getByRole("button",{name:"Notes",exact:true}).click();await noteRow().getByRole("button",{name:"Delete",exact:true}).click();await action.getByRole("button",{name:"Cancel",exact:true}).click();await noteRow().waitFor();
   await page.screenshot({path:path.join(output,name+"-notes.png")});
   await noteRow().getByRole("button",{name:"Delete",exact:true}).click();await action.getByRole("button",{name:"Delete Note",exact:true}).click();await noteRow().waitFor({state:"hidden"});
   await captureLayer.getByRole("button",{name:"Close",exact:true}).click();
   await page.goto(base+"/#activity");await page.getByRole("heading",{name:"Activity",exact:true}).waitFor();
   await page.locator("#capture-global").click();const layer=page.locator("#detail-layer");await layer.getByRole("heading",{name:"Capture",exact:true}).waitFor();await layer.getByLabel("Note",{exact:true}).fill("Fictional global capture");await layer.getByRole("button",{name:"Save Note",exact:true}).click();await layer.getByText("Fictional global capture",{exact:true}).waitFor();await layer.getByRole("button",{name:"Close",exact:true}).click();await page.getByRole("heading",{name:"Activity",exact:true}).waitFor();
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),name+" Activity overflow");
   const saved=await (await page.request.get(base+"/api/state")).json();
   assert.equal(saved.reviews.find(r=>r.id==="style").decision.grade,"A+");assert.ok(saved.captures.some(c=>c.noteStatus==="deleted"&&c.noteRevision===4&&c.text===""));assert.ok(saved.captures.some(c=>c.text==="Fictional global capture"));assert.deepEqual(errors,[]);assert.deepEqual(remote,[]);
   console.log(name,width+"x"+height,"PASS: shared status/expiry, provenance, review/grade, capture, activity, no cross-origin media or page errors");
  }finally{await page.close();child.kill();await new Promise(r=>child.once("exit",r));await rm(dir,{recursive:true,force:true});}
 }
}finally{await browser.close();}
