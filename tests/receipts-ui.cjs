// Optional end-to-end browser proof on isolated demo state.
// PLAYWRIGHT_MODULE may point at an existing local Playwright installation.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||"playwright");
const assert=require("node:assert/strict");
const {spawn}=require("node:child_process");
const {mkdtemp,rm,mkdir,readFile}=require("node:fs/promises");
const {pathToFileURL}=require("node:url");
const {tmpdir}=require("node:os");
const path=require("node:path");
const net=require("node:net");
(async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),"wb-ui-fixture-"));
 let browser,server;
 try{
  const l=net.createServer();await new Promise(r=>l.listen(0,"127.0.0.1",r));const port=l.address().port;await new Promise(r=>l.close(r));
  server=spawn(process.execPath,["server/local.mjs","--demo","--port",String(port),"--data",path.join(dir,"state.json")],{env:{...process.env,PAGES_REVIEW_ORIGIN:"https://pages.example.com"},stdio:["ignore","pipe","pipe"]});
  await new Promise((resolve,reject)=>{server.stdout.once("data",resolve);server.once("exit",()=>reject(Error("server exited")));});
  const base="http://127.0.0.1:"+port;
  const output=process.env.RECEIPT_SCREENSHOTS;if(output)await mkdir(output,{recursive:true});
  const pagesRoot=process.env.PAGES_TEST_ROOT&&path.resolve(process.env.PAGES_TEST_ROOT);
  const raw=pagesRoot&&(await import(pathToFileURL(path.join(pagesRoot,"functions/s/[[slug]].js")).href)).onRequestGet;
  const version="2026-12-28T18:00:00.000Z",pin="https://pages.example.com/view/revision-a?version="+encodeURIComponent(version)+"&etag=abcdef";
  const catalog={pages:[{slug:"revision-a",title:"Synthetic revision",createdAt:version,tags:[]}]};
  let etag="abcdef",content="<html><body><h1>Exact synthetic original revision</h1></body></html>";
  const bucket={async get(key){if(key==="manifest.json")return {json:async()=>catalog};if(key==="pages/revision-a/index.html")return {etag,body:content,customMetadata:{createdAt:version,privacyMode:"self-contained"},writeHttpMetadata(){}};}};
  const servePages=async route=>{
   const u=new URL(route.request().url());
   if(u.pathname==="/api/manifest")return route.fulfill({json:catalog});
   if(u.pathname==="/api/review")return route.fulfill({json:{reviews:{}}});
   if(u.pathname.startsWith("/s/")){
    const response=await raw({request:new Request(u),env:{PAGES_BUCKET:bucket}});
    return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});
   }
   if(!u.pathname.startsWith("/assets/")&&!u.pathname.startsWith("/view/")&&u.pathname!=="/")return route.fulfill({status:404,body:"Not found"});
   const root=path.join(pagesRoot,"dist");
   const file=u.pathname.startsWith("/assets/")?path.resolve(root,"."+u.pathname):path.join(root,"index.html");
   if(!file.startsWith(root+path.sep))return route.abort();
   try{const mime={".js":"text/javascript",".css":"text/css",".html":"text/html",".svg":"image/svg+xml"};return route.fulfill({contentType:mime[path.extname(file)]||"application/octet-stream",body:await readFile(file)});}catch{return route.fulfill({status:404,body:"Missing fixture asset"});}
  };
  browser=await chromium.launch({headless:true});
  for(const [width,height] of [[1440,900],[390,844],[844,390]]){
   const page=await browser.newPage({viewport:{width,height}});
   if(raw)await page.context().route("https://pages.example.com/**",servePages);
   const errors=[];page.on("pageerror",e=>errors.push(e.message));
   if(width===1440){
    await page.goto(base+"/#projects");
    await page.getByRole("button",{name:"Edit next action",exact:true}).first().click();
    await page.getByRole("dialog").getByLabel("Next action").fill("Review isolated release evidence");
    await page.getByRole("dialog").getByRole("button",{name:"Save",exact:true}).click();
    await page.getByText("Review isolated release evidence",{exact:true}).waitFor();
    await page.goto(base+"/#reviews/style");
    await page.getByRole("button",{name:"Pin Pages version",exact:true}).click();
    await page.getByRole("dialog").getByLabel("Exact Pages reader URL").fill("https://pages.example.com/view/revision-a?version=2026-12-28T18%3A00%3A00.000Z&etag=abcdef");
    await page.getByRole("dialog").getByRole("button",{name:"Save",exact:true}).click();
    await page.getByRole("link",{name:"Open pinned Pages version"}).waitFor();
    if(raw){
     const opened=page.context().waitForEvent("page");await page.getByRole("link",{name:"Open pinned Pages version"}).click();const reader=await opened;
     await reader.frameLocator(".view-iframe").getByText("Exact synthetic original revision").waitFor();
     assert.equal(reader.url(),pin);
     etag="replacement";content="<html><h1>Wrong replacement content</h1></html>";
     await reader.reload();await reader.frameLocator(".view-iframe").getByText(/exact document revision is no longer available/).waitFor();
     assert.equal(await reader.frameLocator(".view-iframe").getByText("Wrong replacement content").count(),0);
     await reader.close();console.log("Actual Pages reader + raw handler: exact fixture opened, changed ETag fails closed");
    }
    await page.getByRole("radio",{name:"A — Paper"}).check();
    await page.getByRole("button",{name:"Record preference"}).click();
    await page.getByText("Pending acknowledgment",{exact:true}).waitFor();
    if(output)await page.getByRole("region",{name:"Decision receipt"}).screenshot({path:path.join(output,"01-Pending-Acknowledgment.png")});
    await page.getByRole("button",{name:"Record confirmed acknowledgment"}).click();
    await page.getByRole("dialog").getByLabel("Who acknowledged it, and how?").fill("Synthetic recipient acknowledged the fixture");
    await page.getByRole("dialog").getByRole("button",{name:"Save",exact:true}).click();
    await page.getByRole("button",{name:"Record completed handling"}).waitFor();
    await page.getByRole("button",{name:"Record completed handling"}).click();
    await page.getByRole("dialog").getByLabel("What actually happened?").fill("Synthetic work completed and checked");
    await page.getByRole("dialog").getByRole("button",{name:"Save",exact:true}).click();
    await page.getByText("Handled",{exact:true}).first().waitFor();
    if(output){await page.locator("#notice").waitFor({state:"hidden"});await page.getByRole("region",{name:"Decision receipt"}).screenshot({path:path.join(output,"02-Handled-Owner-Attested.png")});}
   }else{
    await page.goto(base+"/#reviews/style");
    await page.getByText("Synthetic work completed and checked",{exact:true}).waitFor();
    assert.equal(await page.getByRole("link",{name:"Open pinned Pages version"}).getAttribute("href"),"https://pages.example.com/view/revision-a?version=2026-12-28T18%3A00%3A00.000Z&etag=abcdef");
    assert.equal(await page.getByRole("button",{name:"Record completed handling"}).count(),0);
   }
   await page.getByText("Synthetic recipient acknowledged the fixture",{exact:true}).waitFor();
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,"review has no horizontal overflow");
   assert.deepEqual(errors,[]);
   if(output&&width===390)await page.getByRole("region",{name:"Decision receipt"}).screenshot({path:path.join(output,"03-Mobile-Handled.png")});
   await page.goto(base+"/#today");
   await page.getByText("Review isolated release evidence",{exact:true}).waitFor();
   await page.getByText("No outstanding receipts",{exact:true}).waitFor();
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,"Today has no horizontal overflow");
   await page.goto(base+"/#projects");
   await page.getByText("Review isolated release evidence",{exact:true}).waitFor();
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,"project has no horizontal overflow");
   console.log(width+"×"+height+" actual web entry point passed");
   await page.close();
  }
 }finally{if(browser)await browser.close();if(server){server.kill();await new Promise(r=>server.once("exit",r));}await rm(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1});
