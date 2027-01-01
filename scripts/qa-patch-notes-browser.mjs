// Offline synthetic real-entrypoint QA. No server or actual workspace access.
// Browser route fulfillment supplies only tracked candidate web files and fictional state.
import assert from "node:assert/strict";
import {chromium} from "playwright";
import {readFile,mkdir,writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {fixture} from "../tests/fixtures/patch-notes.mjs";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const out=process.env.PATCH_NOTES_QA_OUTPUT;if(!out)throw Error("Provide isolated output directory");
await mkdir(out,{recursive:true});
const f=fixture();f.merge();f.qualify();f.publish();f.verify();
const c=fixture();c.i.id="candidate-issue";c.i.pm.id="candidate-review";c.r.id="candidate-review";c.r.issueId=c.i.id;c.i.pm.candidate="a".repeat(40);c.r.candidate=c.i.pm.candidate;c.r.ownerSummary.candidate=c.r.candidate;c.r.ownerSummary.summary="Patch notes\nChanged: The fictional navigation is clearer.\nSecurity: Sample access handling is stricter.";c.r.decision.candidate=c.r.candidate;c.r.decision.ownerSummary=structuredClone(c.r.ownerSummary);
f.s.issues.push(c.i);f.s.pmReviews.push(c.r);
const lib=fixture("source-only-after-pm");lib.merge();lib.qualify();lib.verify();lib.p.id="library-demo";lib.p.name="Fictional Library";lib.i.id="lib-issue";lib.i.projectId=lib.p.id;lib.r.id="lib-review";lib.r.issueId=lib.i.id;lib.r.projectId=lib.p.id;lib.i.pm.id=lib.r.id;lib.i.release.reviewId=lib.r.id;
f.s.projects.push(lib.p);f.s.issues.push(lib.i);f.s.pmReviews.push(lib.r);
const snapshot={...f.s,schemaVersion:1,workstreams:[],reviews:[],captures:[],events:[],questions:[],workshopSessions:[],intakes:[]};
const origin="http://fictional-workbench.invalid",browser=await chromium.launch({headless:true,...process.env.PATCH_NOTES_CHROMIUM?{executablePath:process.env.PATCH_NOTES_CHROMIUM}:{},args:["--disable-background-networking","--no-first-run","--host-resolver-rules=MAP * ~NOTFOUND"]});
const result=[];
try {
 for(const [profile,width,height] of [["desktop",1440,1000],["portrait",1080,1800],["mobile",390,844]]){
  const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:1});
  const errors=[],external=[],unexpected=[],stateRequests=[];
  page.on("pageerror",e=>errors.push(e.message));
  await page.route("**/*",async route=>{
   const u=new URL(route.request().url());if(u.origin!==origin){external.push(u.origin);return route.abort();}
   if(route.request().method()!=="GET"){unexpected.push(route.request().method()+" "+u.pathname);return route.abort();}
   if(u.pathname==="/api/state"){stateRequests.push(Date.now());return route.fulfill({contentType:"application/json",body:JSON.stringify({...snapshot,observedAt:new Date().toISOString()})});}
   if(u.pathname.startsWith("/api/")){unexpected.push(u.pathname);return route.abort();}
   const filename=path.resolve(root,"web","."+ (u.pathname==="/"?"/index.html":u.pathname));
   if(!filename.startsWith(path.join(root,"web")+path.sep)){unexpected.push("path");return route.abort();}
   const ext=path.extname(filename),mime={".html":"text/html",".js":"text/javascript",".mjs":"text/javascript",".css":"text/css",".png":"image/png",".svg":"image/svg+xml",".woff2":"font/woff2"}[ext];
   if(!mime){unexpected.push("type "+u.pathname);return route.abort();}
   try{return route.fulfill({contentType:mime,body:await readFile(filename)});}catch{unexpected.push("missing "+u.pathname);return route.abort();}
  });
  await page.goto(origin+"/#manager");
  const nav=page.locator("#mobile-nav"),patch=nav.getByRole("button",{name:"Patch Notes",exact:true});
  await patch.waitFor();await page.getByText("Owner snapshot",{exact:false}).first().waitFor();
  const before=stateRequests.length;await patch.click();
  await page.getByRole("heading",{name:"Patch notes",exact:true}).waitFor();
  assert.equal(await patch.getAttribute("aria-current"),"page");
  assert.equal(await nav.locator(".nav-item").count(),5);
  await page.getByText("Live delivery verified",{exact:true}).waitFor();
  await page.getByText("Source delivery verified",{exact:true}).waitFor();
  await page.getByText("Candidate · Not shipped",{exact:true}).waitFor();
  // The two fictional projects intentionally have identical reviewed outcomes.
  // Deduplicate within an exact release, never across projects.
  const removal=page.getByText("An outdated sample menu.",{exact:true});
  assert.equal(await removal.count(),2);
  for(const label of ["Live delivery verified","Source delivery verified"]){
   const card=page.locator(".patch-note-card").filter({has:page.getByText(label,{exact:true})});
   assert.equal(await card.getByText("An outdated sample menu.",{exact:true}).count(),1);
  }
  assert.equal(await page.locator(".patch-notes form, .patch-notes button, .patch-note-card iframe, .patch-note-card img").count(),0);
  const links=await page.locator(".patch-note-card a").evaluateAll(es=>es.map(a=>a.getAttribute("href")));
  assert.ok(links.length>=3&&links.every(h=>h.startsWith("#manager/detail/reviews/")));
  assert.equal(await page.getByText("RAW PRIVATE BODY",{exact:true}).count(),0);
  assert.equal(await page.getByText("RAW PRIVATE CHANGE",{exact:true}).count(),0);
  const metrics=await page.evaluate(()=>({vw:innerWidth,w:document.documentElement.scrollWidth,nav:[...document.querySelectorAll("#mobile-nav .nav-item")].map(n=>({left:n.getBoundingClientRect().left,right:n.getBoundingClientRect().right,height:n.getBoundingClientRect().height})),cards:[...document.querySelectorAll(".patch-note-card")].map(n=>({client:n.clientWidth,scroll:n.scrollWidth}))}));
  assert.ok(metrics.w<=metrics.vw+1&&metrics.nav.every(n=>n.left>=-1&&n.right<=metrics.vw+1&&n.height>=44)&&metrics.cards.every(c=>c.scroll<=c.client+1),JSON.stringify(metrics));
  const png=await page.screenshot({path:path.join(out,profile+".png"),animations:"disabled"});
  const select=page.getByRole("combobox",{name:"Patch notes project"});await select.selectOption("empty-project");
  await page.getByText("No retained patch notes",{exact:true}).waitFor();
  assert.equal(await page.locator(".patch-note-card").count(),0);
  await select.selectOption("fictional-project");await page.getByText("Live delivery verified",{exact:true}).waitFor();
  assert.equal(await page.getByText("Source delivery verified",{exact:true}).count(),0);
  await select.selectOption("all");await page.getByText("Source delivery verified",{exact:true}).waitFor();
  assert.equal(stateRequests.length,before,"Patch Notes navigation/filter must not fetch a new snapshot");
  assert.deepEqual(external,[]);assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);
  result.push({profile,width,height,sha256:createHash("sha256").update(png).digest("hex"),stateRequests:stateRequests.length,links:links.length});
  await page.close();console.log("PASS",profile,"actual Manager tab, scope filtering, evidence labels, no requests/actions or overflow");
 }
 await writeFile(path.join(out,"manifest.json"),JSON.stringify({syntheticOnly:true,result},null,2)+"\n");
}finally{await browser.close();}
