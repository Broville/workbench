import {chromium} from "playwright";
import assert from "node:assert/strict";
import {mkdtemp,mkdir,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import net from "node:net";
import {spawn,execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {seedPMFixture} from "./pm-fixture.mjs";
const out=path.resolve(process.env.WORKBENCH_PROOF_DIR||".tmp/manager-experimental-proof");await mkdir(out,{recursive:true});
const dir=await mkdtemp(path.join(tmpdir(),"wb-manager-fixture-")),file=path.join(dir,"state.json");
await seedPMFixture(file);
const sock=net.createServer();await new Promise(r=>sock.listen(0,"127.0.0.1",r));const port=sock.address().port;await new Promise(r=>sock.close(r));
const child=spawn(process.execPath,["server/local.mjs","--data",file,"--port",String(port)],{stdio:["ignore","pipe","pipe"]});
await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error("fixture start")),8000);child.stdout.once("data",()=>{clearTimeout(timer);resolve()});child.once("exit",reject)});
const base="http://127.0.0.1:"+port;
const executablePath=process.env.CHROMIUM_PATH||"/usr/bin/chromium";
const git=x=>execFileSync('git',['rev-parse',x],{encoding:'utf8'}).trim();
const source=git('HEAD'),tree=git('HEAD^{tree}'),captures=[];
let browser;
try{
 browser=await chromium.launch({executablePath,headless:true,args:["--disable-background-networking","--disable-sync"]});
 // The five canonical Guide profiles plus the contributor's focused portrait,
 // phone and narrow sizes. Full web is distinct from the actual macOS lane.
 const sizes=[["desktop",1440,900,false,false],["tablet-landscape",1180,820,false,true],["tablet-portrait",820,1180,false,true],["mobile-landscape",880,400,true,true],["mobile-portrait",400,880,true,true],["portrait",1080,1920,false,false],["phone",390,844,true,true],["narrow",320,720,true,true]];
 for(const [name,width,height,isMobile,hasTouch] of sizes){
  const page=await browser.newPage({viewport:{width,height},isMobile,hasTouch});
  const errors=[],external=[],mutations=[];let fixtureMode='live',fixtureState=null;
  page.on("pageerror",e=>errors.push(e.message));
  await page.route("**/*",r=>{const req=r.request();if(!req.url().startsWith(base+'/')&&!req.url().startsWith("blob:")){external.push(req.url());return r.abort()}if(req.method()!=="GET"){mutations.push(req.url());return r.abort()}const routeURL=new URL(req.url());if(routeURL.pathname==='/api/state'||routeURL.pathname==='/api/v3/workspace'){if(fixtureMode==='disconnected')return r.abort();if(fixtureMode==='stale')return r.fulfill({contentType:'application/json',body:JSON.stringify({...fixtureState,...routeURL.pathname==='/api/v3/workspace'?{view:routeURL.searchParams.get('view'),workspaceViewVersion:3}:{},observedAt:new Date(Date.now()-121000).toISOString()})})}return r.continue()});
  const head=async v=>page.getByRole('heading',{name:v,exact:true}).first().waitFor();
  const fit=()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1);
  const capture=async(state)=>{assert.ok(await fit(),name+' horizontal overflow: '+state);const filename=name+'-'+state+'.png',bytes=await page.screenshot({path:path.join(out,filename),animations:'disabled'});assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a');captures.push({profile:name,viewport:{width,height},state,filename,sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length,pixelWidth:bytes.readUInt32BE(16),pixelHeight:bytes.readUInt32BE(20),fixtureMode,source,tree})};
  const section=async(heading,state)=>{const h=page.getByRole('heading',{name:heading}).first();await h.waitFor();await h.scrollIntoViewIfNeeded();await capture(state)};
  await page.goto(base+"/#today");await head('Command Deck');await capture('advanced-today');
  const entry=page.locator("#manager-entry-mobile");await entry.click();
  await head('Manager’s Office');await page.locator(".manager-counts").waitFor();
  assert.equal(await page.locator("main form").count(),0);
  const state=await page.request.get(base+"/api/state").then(r=>r.json());fixtureState=state;
  assert.equal(await page.locator("[data-manager-decision]").count(),Math.min(state.commandDeck.attention.length,3));
  await capture('manager-today');
  for(const [title,id] of [[/^Waiting on you/,'decisions'],[/^Currently working/,'active'],[/^Up next/,'queued'],[/^What was done/,'completed'],[/^Selected but not actively working/,'selected']])await section(title,'manager-today-'+id);
  const nav=page.locator("#mobile-nav");
  await nav.getByRole("button",{name:"Roadmap",exact:true}).click();await page.getByRole("heading",{name:/^Up next/}).waitFor();await capture('manager-roadmap');await section(/^Selected but not actively working/,'manager-roadmap-selected');
  await nav.getByRole("button",{name:"Completed",exact:true}).click();await page.getByRole("heading",{name:/^What was done/}).waitFor();await capture('manager-completed');
  await nav.getByRole("button",{name:"Decisions",exact:true}).click();await page.getByRole("heading",{name:/^Waiting on you/}).waitFor();await capture('manager-decisions');
  const evidence=page.locator('.manager-evidence').first();if(await evidence.count()){await evidence.scrollIntoViewIfNeeded();await capture('manager-decisions-evidence')}
  const first=page.locator("[data-manager-decision]").first();assert(await first.count(),'Expected fictional owner decision');
  const reviewLink=first.locator('a.button-link');await reviewLink.click();
  await page.locator("#detail-layer[open]").waitFor();assert.equal(await page.locator("#detail-layer").getByRole("heading",{name:/Review Unavailable/}).count(),0);await capture('manager-existing-review-detail');
  await page.locator("#detail-close").click();await page.locator('#detail-layer').waitFor({state:'hidden'});assert.equal(await page.locator('#detail-layer[open]').count(),0);await capture('manager-decision-return');
  await page.goto(base+"/#manager");await head('Manager’s Office');
  await page.getByRole("link",{name:"Advanced workspace",exact:true}).click();await head('Command Deck');await capture('advanced-return');
  for(const [route,heading] of [['projects','Projects'],['issues','Issue Library'],['reviews','Review Studio'],['workshops','Workshop'],['activity','Activity']]){await page.goto(base+'/#'+route);await head(heading);await capture('advanced-'+route)}
  await page.locator('#settings-mobile').click();await page.locator('#detail-layer[open]').waitFor();await capture('advanced-settings');await page.locator('#detail-close').click();await page.locator('#detail-layer').waitFor({state:'hidden'});
  // Test-only network and time fixtures: same actual application and existing
  // synthetic snapshot, no production state or claim of a real outage.
  await page.goto(base+'/#manager');await head('Manager’s Office');fixtureMode='disconnected';await page.evaluate(()=>window.dispatchEvent(new Event('online')));await page.getByText('Status unavailable',{exact:true}).waitFor();assert.equal(await page.locator('.manager-counts').count(),0);await capture('manager-disconnected');
  fixtureMode='stale';await page.reload();await head('Manager’s Office');await page.getByText('Status unavailable',{exact:true}).waitFor();assert.equal(await page.locator('.manager-counts').count(),0);await capture('manager-stale-snapshot');
  fixtureMode='live';await page.reload();await head('Manager’s Office');await page.locator('.manager-counts').waitFor();await capture('manager-reconnected');
  const after=await page.request.get(base+'/api/state').then(r=>r.json());assert.equal(after.revision,state.revision,name+' unexpected state mutation');
  assert.deepEqual(errors,[],name+" browser errors");assert.deepEqual(external,[],name+" unexpected external requests");assert.deepEqual(mutations,[],name+" writes from manager view");
  await page.close();console.log("PASS",name+" Manager mode, owner review route, Advanced fallback, synthetic stale/disconnected/reconnected, no writes, no external requests");
 }
 assert.equal(new Set(captures.map(x=>x.filename)).size,captures.length);assert.ok(captures.length>=8*20,'Missing actual Manager capture coverage');
 await writeFile(path.join(out,'capture-manifest.json'),JSON.stringify({source,tree,runId:process.env.GITHUB_RUN_ID??null,attempt:process.env.GITHUB_RUN_ATTEMPT??null,mode:'actual isolated local service; explicit synthetic stale/disconnected fixture',profiles:sizes.map(([id,width,height])=>({id,width,height})),captures},null,2)+'\n');
} finally {if(browser)await browser.close();child.kill("SIGTERM");await new Promise(r=>child.once("exit",r));await rm(dir,{recursive:true,force:true})}
