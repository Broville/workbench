import {createRequire} from "node:module";
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||"playwright");
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {readFile,mkdir} from "node:fs/promises";
import path from "node:path";
import {LocalDatabase} from "../server/local-store.mjs";
import {createSiteWorker} from "../deploy/sites/site-worker.mjs";
const out=path.resolve(process.env.WORKBENCH_PROOF_DIR||".tmp/guide-rebind-proofs");await mkdir(out,{recursive:true});
const db=new LocalDatabase(":memory:");db.sqlite.exec(await readFile("deploy/sites/site-schema.sql","utf8"));
const mime={".html":"text/html; charset=utf-8",".js":"application/javascript",".mjs":"application/javascript",".css":"text/css",".png":"image/png",".webp":"image/webp",".json":"application/json",".ico":"image/x-icon",".woff2":"font/woff2"};
const worker=createSiteWorker({ownerEmail:"fixture@example.test",sourceCommit:"f".repeat(40),canary:{mode:"disposable",initialProjectIds:[]},assets:{fetch:async req=>{let p=new URL(req.url).pathname;if(p==="/")p="/index.html";if(p.endsWith("/"))p+="index.html";const f=path.resolve("web","."+p);if(!f.startsWith(path.resolve("web")+"/"))return new Response("Not found",{status:404});try{return new Response(await readFile(f),{headers:{"content-type":mime[path.extname(f)]||"application/octet-stream"}})}catch{return new Response("Not found",{status:404})}}}});
const server=createServer(async(req,res)=>{try{const url="http://127.0.0.1:"+server.address().port+req.url,h=new Headers(req.headers);h.set("oai-authenticated-user-id","fictional-local-owner");h.set("oai-authenticated-user-email","fixture@example.test");const chunks=[];for await(const c of req)chunks.push(c);const r=await worker.fetch(new Request(url,{method:req.method,headers:h,...chunks.length?{body:Buffer.concat(chunks)}:{}}),{DB:db});res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()))}catch(e){console.error(e);res.writeHead(500);res.end(String(e))}});
await new Promise(r=>server.listen(0,"127.0.0.1",r));const base="http://127.0.0.1:"+server.address().port;
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||"/usr/bin/chromium",headless:true,args:["--no-sandbox"]});
try{
 for(const [name,width,height] of [["desktop",1440,1000],["tablet-landscape",1180,820],["tablet-portrait",820,1180],["phone-landscape",880,400],["phone",400,880]]){
  // Different fictional source generations reset the disposable fixture; no shared real data.
  const page=await browser.newPage({viewport:{width,height},isMobile:name.startsWith("phone"),hasTouch:name!=="desktop"});const errs=[];page.on("pageerror",e=>errs.push(e.message));
  try{
   await page.goto(base+"/#projects");await page.getByRole("heading",{name:"Projects",exact:true}).waitFor();
   const card=page.locator("article.project-card").filter({has:page.getByRole("heading",{name:"Fictional Waiting",exact:true})});
   await card.getByRole("button",{name:"Fictional Waiting",exact:true}).click();
   const d=page.locator("#detail-layer"),move=d.getByRole("button",{name:"Move Field Guide Link",exact:true});await move.waitFor();
   assert.equal(await d.getByRole("link",{name:"Development Field Guide",exact:true}).getAttribute("href"),"https://example.test/fictional-guide");
   await page.screenshot({path:path.join(out,name+"-proposal.png")});
   await move.click();const dlg=page.locator("#dialog");await dlg.getByRole("heading",{name:"Move Field Guide Link",exact:true}).waitFor();assert.equal(await dlg.getByRole("checkbox").isChecked(),false);
   await page.screenshot({path:path.join(out,name+"-confirmation.png")});await dlg.getByRole("button",{name:"Back",exact:true}).click();await dlg.waitFor({state:"hidden"});await move.waitFor();
   if(name==="phone"){await move.click();await dlg.getByRole("checkbox").check();await dlg.getByRole("button",{name:"Move Guide Link",exact:true}).click();await dlg.waitFor({state:"hidden"});await d.getByRole("link",{name:"Former Guide Archive",exact:true}).waitFor();assert.equal(await d.getByRole("link",{name:"Development Field Guide",exact:true}).getAttribute("href"),"https://fictional-public-guide.example.test/");assert.equal(await d.getByRole("link",{name:"Former Guide Archive",exact:true}).getAttribute("href"),"https://example.test/fictional-guide");await page.screenshot({path:path.join(out,name+"-rebound.png")});}
   assert.deepEqual(errs,[]);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   console.log(name+" PASS exact pending Guide move, cancel preserves old; final phone owner confirmation records new and former archive");
  }finally{await page.close()}
 }
}finally{await browser.close();await new Promise(r=>server.close(r));db.close()}
