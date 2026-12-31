import {chromium} from "playwright";
import assert from "node:assert/strict";
import {mkdtemp,mkdir,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import net from "node:net";
import {spawn} from "node:child_process";
import {seedPMFixture} from "./pm-fixture.mjs";
const out=path.resolve(process.env.WORKBENCH_PROOF_DIR||".tmp/manager-experimental-proof");await mkdir(out,{recursive:true});
const dir=await mkdtemp(path.join(tmpdir(),"wb-manager-fixture-")),file=path.join(dir,"state.json");
await seedPMFixture(file);
const sock=net.createServer();await new Promise(r=>sock.listen(0,"127.0.0.1",r));const port=sock.address().port;await new Promise(r=>sock.close(r));
const child=spawn(process.execPath,["server/local.mjs","--data",file,"--port",String(port)],{stdio:["ignore","pipe","pipe"]});
await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error("fixture start")),8000);child.stdout.once("data",()=>{clearTimeout(timer);resolve()});child.once("exit",reject)});
const base="http://127.0.0.1:"+port;
const executablePath=process.env.CHROMIUM_PATH||"/usr/bin/chromium";
let browser;
try{
 browser=await chromium.launch({executablePath,headless:true,args:["--disable-background-networking","--disable-sync"]});
 const sizes=[["desktop",1440,900],["portrait",1080,1920],["tablet",820,1180],["phone",390,844],["narrow",320,720]];
 for(const [name,width,height] of sizes){
  const page=await browser.newPage({viewport:{width,height},isMobile:width<600,hasTouch:width<900});
  const errors=[],external=[],mutations=[];
  page.on("pageerror",e=>errors.push(e.message));
  await page.route("**/*",r=>{const req=r.request();if(!req.url().startsWith(base)&&!req.url().startsWith("blob:")){external.push(req.url());return r.abort()}if(req.method()!=="GET")mutations.push(req.url());return r.continue()});
  await page.goto(base+"/#today");await page.getByRole("heading",{name:"Command Deck",exact:true}).waitFor();
  const entry=width<=780?page.locator("#manager-entry-mobile"):page.locator("#manager-entry-desktop");await entry.click();
  await page.getByRole("heading",{name:"Manager’s Office",exact:true}).waitFor();
  await page.locator(".manager-counts").waitFor();
  const fit=()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1);
  assert.ok(await fit(),name+" horizontal overflow");
  assert.equal(await page.locator("main form").count(),0);
  const state=await page.request.get(base+"/api/state").then(r=>r.json());
  assert.equal(await page.locator("[data-manager-decision]").count(),Math.min(state.commandDeck.attention.length,3));
  await page.screenshot({path:path.join(out,name+"-today.png")});
  await page.locator(width<=780?"#mobile-nav":"#desktop-nav").getByRole("button",{name:"Roadmap",exact:true}).click();
  await page.getByRole("heading",{name:/^Up next/}).waitFor();
  assert.ok(await fit());
  await page.locator(width<=780?"#mobile-nav":"#desktop-nav").getByRole("button",{name:"Completed",exact:true}).click();
  await page.getByRole("heading",{name:/^What was done/}).waitFor();
  await page.locator(width<=780?"#mobile-nav":"#desktop-nav").getByRole("button",{name:"Decisions",exact:true}).click();
  await page.getByRole("heading",{name:/^Waiting on you/}).waitFor();
  const first=page.locator("[data-manager-decision]").first();
  if(await first.count()){
    await first.locator("a.button-link").click();
    await page.locator("#detail-layer[open]").waitFor();
    assert.equal(await page.locator("#detail-layer").getByRole("heading",{name:/Review Unavailable/}).count(),0);
    await page.locator("#detail-close").click();
  }
  await page.goto(base+"/#manager");
  await page.getByRole("heading",{name:"Manager’s Office",exact:true}).waitFor();
  await page.getByRole("link",{name:"Advanced workspace",exact:true}).click();
  await page.getByRole("heading",{name:"Command Deck",exact:true}).waitFor();
  assert.deepEqual(errors,[],name+" browser errors");assert.deepEqual(external,[],name+" unexpected external requests");assert.deepEqual(mutations,[],name+" writes from manager view");
  await page.close();console.log("PASS",name+" Manager mode, owner review route, Advanced fallback, no writes, no external requests");
 }
} finally {if(browser)await browser.close();child.kill("SIGTERM");await new Promise(r=>child.once("exit",r));await rm(dir,{recursive:true,force:true})}
