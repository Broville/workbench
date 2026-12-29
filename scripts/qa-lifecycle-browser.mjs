import {createRequire} from "node:module";
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||"playwright");
import assert from "node:assert/strict";
import {mkdtemp,writeFile,mkdir,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import net from "node:net";
import {spawn} from "node:child_process";
import {makeLifecycleFixture,fixtureGrant,runParams} from "./lifecycle-fixture.mjs";
import {LocalDatabase} from "../server/local-store.mjs";
import {SqlStore,reportSelectors} from "../server/store.mjs";
import {applyReport} from "../core/report.mjs";
const output=path.resolve(process.env.WORKBENCH_PROOF_DIR||".tmp/lifecycle-proofs");
await mkdir(output,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||"/usr/bin/chromium",headless:true,args:["--no-sandbox"]});
const fixtures=[["desktop",1440,900],["tablet",1180,820],["phone",400,880]];
try{
 for(const [name,width,height] of fixtures){
  const dir=await mkdtemp(path.join(tmpdir(),"wb-lifecycle-fictional-")),data=path.join(dir,"state.json");
  await writeFile(data,JSON.stringify(await makeLifecycleFixture()),{mode:0o600});
  const socket=net.createServer();await new Promise(r=>socket.listen(0,"127.0.0.1",r));const port=socket.address().port;await new Promise(r=>socket.close(r));
  const child=spawn(process.execPath,["server/local.mjs","--data",data,"--port",String(port)],{stdio:["ignore","pipe","pipe"]});
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error("server startup timeout")),5000);child.once("exit",c=>reject(Error("server exit "+c)));child.stdout.once("data",()=>{clearTimeout(timer);resolve();});});
  const page=await browser.newPage({viewport:{width,height},isMobile:name==="phone",hasTouch:name!=="desktop"});
  const errors=[];page.on("pageerror",e=>errors.push(e.message));
  const base="http://127.0.0.1:"+port;
  const card=(title)=>page.locator("article.project-card").filter({has:page.getByRole("heading",{name:title,exact:true})});
  const label=(title,text)=>card(title).getByText(text,{exact:true}).first();
  const dialog=()=>page.locator("#dialog");const layer=()=>page.locator("#detail-layer");
  async function closeLayer(){if(await layer().evaluate(x=>x.open)){await layer().getByRole("button",{name:"Close",exact:true}).click();await layer().waitFor({state:"hidden"})}}
  async function expand(title){if(await layer().evaluate(x=>x.open)){if(await layer().getByRole("heading",{name:title,exact:true}).count())return;await closeLayer()}await card(title).getByRole("button",{name:title,exact:true}).click();await layer().waitFor({state:"visible"});}
  async function control(title,button){await expand(title);await layer().getByRole("button",{name:button,exact:true}).click();await dialog().getByRole("button",{name:"Confirm",exact:true}).click();await dialog().waitFor({state:"hidden"});await layer().waitFor({state:"visible"});await closeLayer();}
  async function acknowledge(op,seq,extra={},target=runParams.forge){
   // The disposable QA harness stands in for an authenticated machine; no local auth bypass route or real task runner.
   const db=new LocalDatabase(data+".sqlite"),store=new SqlStore(db);
   try{
    const snapshot=await store.readSnapshot(),control=snapshot.projects.find(p=>p.id===target.projectId).worker.control;
    const now=new Date().toISOString(),report={type:"worker.lifecycle",reportId:"fixture-browser-"+op,...target,op,seq,observedAt:now,summary:"Fictional "+op,...(control?.id?{controlId:control.id}:{}),...extra};
    const before=await store.readMutation(reportSelectors(report,fixtureGrant)),result=await applyReport(before,report,fixtureGrant,{now});
    assert.equal(await store.commit(before,result.state),true);
   }finally{db.close()}
   await closeLayer();await page.locator("#refresh").click();await page.locator("#refresh").waitFor({state:"visible"});
  }
  async function proof(file,locator){if(locator)await locator.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(output,name+"-"+file+".png")});}
  async function checkWidth(){assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),name+" global overflow");}
  try{
   await page.goto(base+"/#projects");await page.getByRole("heading",{name:"Projects",exact:true}).waitFor();
   await label("Forge","Actively Working").waitFor();await label("Older Fixture","Verification Pending").waitFor();await label("Atlas","Needs Review").waitFor();await label("Resource Hold Fixture","On Hold").waitFor();await checkWidth();
   await expand("Forge");await proof("current-worker",layer().getByRole("heading",{name:"Worker Lifecycle",exact:true}));
   await expand("Older Fixture");await proof("expired-worker",layer().getByRole("heading",{name:"Worker Lifecycle",exact:true}));
   await expand("Resource Hold Fixture");await proof("resource-hold",layer().getByText("Hold Reason:",{exact:true}));
   await acknowledge("hold_ready",2,{checkpointId:"fixture-held-checkpoint",evidenceUrl:"https://example.com/resource-ready"},runParams.hold);
   await label("Resource Hold Fixture","Waiting").waitFor();await expand("Resource Hold Fixture");await layer().getByText("Resource ready; awaiting actual worker continuation",{exact:true}).waitFor();
   await proof("resource-ready",layer().getByText("Resource ready; awaiting actual worker continuation",{exact:true}));
   await acknowledge("hold_resume",3,{checkpointId:"fixture-held-checkpoint",evidenceUrl:"https://example.com/continued"},runParams.hold);
   await label("Resource Hold Fixture","Actively Working").waitFor();
   await page.getByRole("button",{name:"New Project",exact:true}).click();
   await dialog().getByLabel("Name",{exact:true}).fill("Browser Fixture");await dialog().getByLabel("Provider-Native ID",{exact:true}).fill("browser-"+name);
   await proof("register",dialog().getByRole("button",{name:"Save",exact:true}));
   await dialog().getByRole("button",{name:"Save",exact:true}).click();await card("Browser Fixture").waitFor();
   await expand("Browser Fixture");await layer().getByRole("button",{name:"Edit Project",exact:true}).click();
   await dialog().getByLabel("Name",{exact:true}).fill("Renamed Browser Fixture");assert.equal(await dialog().getByLabel("Provider-Native ID",{exact:true}).isDisabled(),true);
   await dialog().getByRole("button",{name:"Save",exact:true}).click();await card("Renamed Browser Fixture").waitFor();await layer().waitFor({state:"visible"});await closeLayer();
   await control("Renamed Browser Fixture","Shelve Project");await label("Renamed Browser Fixture","Shelved").waitFor();
   await control("Renamed Browser Fixture","Unshelve Project");await label("Renamed Browser Fixture","Waiting").waitFor();
   await control("Forge","Shelve Project");await card("Forge").getByText("Shelf requested; waiting for worker acknowledgement.",{exact:true}).waitFor();
   await proof("shelf-pending",card("Forge").getByText("Shelf requested; waiting for worker acknowledgement.",{exact:true}));
   await acknowledge("pause_ack",1,{checkpointId:"fixture-checkpoint",evidenceUrl:"https://example.com/checkpoint"});await label("Forge","Shelved").waitFor();
   await proof("shelved",card("Forge").getByRole("heading",{name:"Forge",exact:true}));
   await control("Forge","Unshelve Project");await label("Forge","On Hold").waitFor();await expand("Forge");await layer().getByText("Hold Reason:",{exact:true}).waitFor();await proof("on-hold",layer().getByText("Hold Reason:",{exact:true}));await control("Forge","Request Resume");
   await acknowledge("resume_ack",2,{checkpointId:"fixture-checkpoint"});await label("Forge","Actively Working").waitFor();
   await control("Forge","Request Cancellation");await acknowledge("cancel_ack",3,{evidenceUrl:"https://example.com/stopped"});await label("Forge","Waiting").waitFor();
   const saved=await (await page.request.get(base+"/api/state")).json();
   assert.equal(saved.projects.find(p=>p.name==="Renamed Browser Fixture").identity.externalId,"browser-"+name);
   assert.equal(saved.projects.find(p=>p.id==="forge").worker.terminal.outcome,"cancelled");
   assert.equal(saved.projects.find(p=>p.id==="old-fixture").lifecycle.lane,"verification_pending");
   assert.deepEqual(errors,[]);await checkWidth();
   console.log(name,width+"x"+height,"PASS: registration/edit, shelf/unshelf, truthful current and stale lease, actual owner request + synthetic checkpoint/resume/cancel ACK and receipt");
  }finally{await page.close();child.kill();await new Promise(r=>child.once("exit",r));await rm(dir,{recursive:true,force:true});}
 }
}finally{await browser.close();}
