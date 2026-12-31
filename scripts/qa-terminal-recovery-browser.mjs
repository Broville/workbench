import {createRequire} from "node:module";
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||"playwright");
import assert from "node:assert/strict";
import {mkdtemp,writeFile,mkdir} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import net from "node:net";
import {spawn} from "node:child_process";
import {setup,observe} from "./terminal-recovery-fixture.mjs";
import {demoState} from "../core/state.mjs";
import {localStore} from "../server/local-store.mjs";
const out=path.resolve(process.env.WORKBENCH_PROOF_DIR||".tmp/terminal-recovery-proofs");await mkdir(out,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||"/usr/bin/chromium",headless:true,args:["--no-sandbox"]});
try{
 for(const [name,width,height] of [["desktop",1440,1000],["tablet-landscape",1180,820],["tablet-portrait",820,1180],["phone-landscape",880,400],["phone",400,880]]){
  const initial=await setup(),state=(await observe(initial)).state,id=state.issues[0].id,dir=await mkdtemp(path.join(tmpdir(),"wb-terminal-fictional-")),data=path.join(dir,"state.json");
  const legacy=demoState();await writeFile(data,JSON.stringify(legacy));const store=localStore(data+".sqlite",legacy);const old=await store.readSnapshot();state.revision=old.revision+1;assert.equal(await store.commit(old,state),true);store.db.close();const sock=net.createServer();await new Promise(r=>sock.listen(0,"127.0.0.1",r));const port=sock.address().port;await new Promise(r=>sock.close(r));
  const child=spawn(process.execPath,["server/local.mjs","--data",data,"--port",String(port)],{stdio:["ignore","pipe","pipe"]});
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error("server startup timeout")),5000);child.stderr.on("data",v=>process.stderr.write(v));child.once("exit",c=>reject(Error("server exit "+c)));child.stdout.once("data",()=>{clearTimeout(timer);resolve()})});
  const page=await browser.newPage({viewport:{width,height},isMobile:name.startsWith("phone"),hasTouch:name!=="desktop"}),base="http://127.0.0.1:"+port,errs=[];page.on("pageerror",e=>errs.push(e.message));
  try{
   await page.goto(base+"/#issues");await page.getByRole("heading",{name:"Issue Library",exact:true}).waitFor();await page.getByLabel("Issue Project",{exact:true}).selectOption("atlas");
   const card=page.locator('article.issue-card[data-issue-id="'+id+'"]');await card.getByText("Already Delivered · Prior PM Reconciliation Required",{exact:true}).waitFor();
   await page.screenshot({path:path.join(out,name+"-prior-pm.png")});
   await card.getByRole("button",{name:"Reconcile Prior PM",exact:true}).click();const d=page.locator("#dialog");await d.getByText("I approve exact fictional candidate.",{exact:true}).waitFor();
   assert.equal(await d.getByRole("checkbox").isChecked(),false);await d.getByRole("checkbox").check();await page.screenshot({path:path.join(out,name+"-reconciliation.png")});
   await d.getByRole("button",{name:"Record Reconciliation",exact:true}).click();await d.waitFor({state:"hidden"});
   const result=await page.request.get(base+"/api/state").then(r=>r.json()),i=result.issues.find(x=>x.id===id);assert.equal(i.status,"closed");assert.equal(i.manualRecovery.decision.executionPermit,false);assert.equal(i.manualRecovery.decision.mergeAuthorized,false);assert.equal(i.manualRecovery.decision.productionAuthorized,false);assert.equal(result.projects[0].queueControl.activeIssueId,null);assert.equal((result.pmReviews||[]).length,0);assert.deepEqual(errs,[]);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   console.log(name+" PASS exact authenticated local owner action, actual SQLite closure and no replay");
  }finally{await page.close();child.kill()}
 }
}finally{await browser.close()}
