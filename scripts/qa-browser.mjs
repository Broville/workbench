// Optional real browser QA, requires an already available Playwright + Chromium runtime.
import {createRequire} from "node:module";
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||"playwright");
import assert from "node:assert/strict";
import {demoState,applyAction} from "../core/state.mjs";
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
  let state=demoState();
  state=applyAction(state,{type:"project.create",revision:state.revision,payload:{name:"Fictional Request Project",identity:{provider:"local",externalId:"browser-request-fixture"},sourceUrl:""}});
  const requestProject=state.projects.find(p=>p.name==="Fictional Request Project").id;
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
   // Initial failure, healthy header layout, actual 503 after load, Retry and
   // native online-event reconnect all use the real workspace loader.
   const workspaceRoute=/\/api\/v3\/workspace\?/;let unavailable=true,workspaceRequests=0;
   await page.route(workspaceRoute,async r=>{workspaceRequests++;if(unavailable)await r.fulfill({status:503,contentType:"application/json",body:JSON.stringify({error:"Synthetic workspace unavailable"})});else await r.continue()});
   await page.goto(base);await page.getByRole("heading",{name:"Workbench is unavailable.",exact:true}).waitFor();
   const connection=page.locator("#connection-status");assert.equal(await connection.getAttribute("role"),"status");await connection.waitFor({state:"visible"});assert.equal(await connection.getAttribute("class"),"connection offline");
   await page.screenshot({path:path.join(output,name+"-connection-initial-unavailable.png")});unavailable=false;await page.getByRole("button",{name:"Try again",exact:true}).click();
   await page.getByRole("heading",{name:"Command Deck",exact:true}).waitFor();await connection.waitFor({state:"hidden"});assert.equal(await connection.evaluate(e=>getComputedStyle(e).display),"none");
   assert.equal(await connection.evaluate(e=>e.getBoundingClientRect().width+e.getBoundingClientRect().height),0);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await page.screenshot({path:path.join(output,name+"-connection-healthy.png")});
   unavailable=true;const last=workspaceRequests;await page.evaluate(()=>window.dispatchEvent(new Event("online")));await page.getByText("Showing the last loaded state. Changes are not queued. Reconnecting automatically.",{exact:true}).waitFor();assert.ok(workspaceRequests>last);await connection.waitFor({state:"visible"});assert.equal(await connection.getAttribute("class"),"connection offline");
   assert.equal(await page.locator(".offline-banner").getAttribute("role"),"status");await page.screenshot({path:path.join(output,name+"-connection-stale.png")});unavailable=false;await page.getByRole("button",{name:"Retry",exact:true}).click();await connection.waitFor({state:"hidden"});await page.locator(".offline-banner").waitFor({state:"detached"});
   // Existing browser offline/online events and the unchanged periodic poll
   // clear the warning, including recovery without another manual Retry.
   await page.evaluate(()=>window.dispatchEvent(new Event("offline")));await page.locator(".offline-banner").waitFor({state:"visible"});unavailable=false;
   if(name==="desktop"){await connection.waitFor({state:"hidden",timeout:15000});}else{await page.evaluate(()=>window.dispatchEvent(new Event("online")));await connection.waitFor({state:"hidden"});}
   await page.locator(".offline-banner").waitFor({state:"detached"});await page.unroute(workspaceRoute);

   // Demo workstreams aren't managed selected roots or current worker leases.
   // Command Deck must not imply they're active. Their original diagnostics
   // still appear intact in Project Details And Controls.
   await page.getByText("No Active Work",{exact:true}).waitFor();
   const nav=page.locator('nav[aria-label="Main navigation"]:visible');assert.equal(await nav.locator("a.nav-item").count(),5);assert.equal(await nav.locator('a[href="#capture"]').count(),0);assert.equal(await nav.locator(".nav-label:visible").count(),0);
   const glyphs=nav.locator("img.navigation-raster");assert.equal(await glyphs.count(),5);assert.ok(await glyphs.evaluateAll(async items=>{for(const image of items){await image.decode();if(image.naturalWidth!==128||image.naturalHeight!==128)return false;const c=document.createElement('canvas');c.width=c.height=128;const ctx=c.getContext('2d');ctx.drawImage(image,0,0);const data=ctx.getImageData(0,0,128,128).data;let zero=false,white=false;for(let n=0;n<data.length;n+=4){if(data[n+3]===0)zero=true;else if(data[n]!==255||data[n+1]!==255||data[n+2]!==255)return false;else if(data[n+3]===255)white=true;}if(!zero||!white)return false;}return true;}));
   const currentNav=nav.locator('[aria-current="page"]');assert.equal(await currentNav.evaluate(e=>getComputedStyle(e).backgroundColor),'rgb(48, 48, 51)');
   assert.ok(await glyphs.evaluateAll(items=>items.every(g=>{const icon=g.getBoundingClientRect(),item=g.closest('a.nav-item').getBoundingClientRect();return Math.abs((icon.left+icon.width/2)-(item.left+item.width/2))<1;})),name+' all compact glyphs remain centered, including Review with pending count');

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
   await page.goto(base+"/#capture");await page.getByRole("heading",{name:"Command Deck",exact:true}).waitFor();
   assert.equal(await page.getByRole("heading",{name:"Notes To Revisit",exact:true}).count(),0);
   assert.equal(await nav.locator('a[href="#workshops"]').count(),0);
   await page.goto(base+"/#activity");await page.getByRole("heading",{name:"Activity",exact:true}).waitFor();
   const globalRequest=page.getByRole("button",{name:"Request Issue",exact:true}),action=page.locator("#dialog");
   assert.equal(await globalRequest.getAttribute("title"),"Request Issue");
   const size=await globalRequest.boundingBox();assert.ok(size.width>=44&&size.height>=44);
   await globalRequest.click();await action.getByRole("heading",{name:"Request Issue",exact:true}).waitFor();
   await action.getByLabel("Project",{exact:true}).selectOption(requestProject);
   await action.getByLabel("Request",{exact:true}).fill("Fictional global issue request");
   assert.equal(await action.getByRole("button",{name:"Save Note",exact:true}).count(),0);
   assert.equal(await action.getByRole("button",{name:"Save Agreement",exact:true}).count(),0);
   await page.screenshot({path:path.join(output,name+"-request-issue.png")});
   await action.getByRole("button",{name:"Prepare Draft",exact:true}).click();await action.waitFor({state:"hidden"});
   await page.getByRole("heading",{name:"Activity",exact:true}).waitFor();
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),name+" Activity overflow");
   const saved=await (await page.request.get(base+"/api/state")).json();
   assert.equal(saved.reviews.find(r=>r.id==="style").decision.grade,"A+");const intake=saved.intakes.find(i=>i.input.text==="Fictional global issue request");assert.ok(intake);const issue=saved.issues.find(i=>i.requestId===intake.id);assert.equal(issue.status,"draft");assert.equal(issue.external,undefined);assert.deepEqual(errors,[]);assert.deepEqual(remote,[]);
   console.log(name,width+"x"+height,"PASS: shared status/expiry, provenance, review/grade, Request Issue, activity, no cross-origin media or page errors");
  }finally{await page.close();child.kill();await new Promise(r=>child.once("exit",r));await rm(dir,{recursive:true,force:true});}
 }
}finally{await browser.close();}
