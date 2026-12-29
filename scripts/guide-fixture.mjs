// Actual isolated Workbench screen capture fixture. No real project or provider data.
import {seedPMFixture} from "./pm-fixture.mjs";
import {localStore} from "../server/local-store.mjs";
import {AttachmentStore} from "../server/attachments.mjs";
import {actionSelectors,reportSelectors} from "../server/store.mjs";
import {applyAction} from "../core/state.mjs";
import {applyReport} from "../core/report.mjs";
import {sha256,CHUNK_BYTES} from "../core/attachment-validation.mjs";
import {createRequire} from "node:module";
import {readFile,writeFile,mkdir} from "node:fs/promises";
import {spawn} from "node:child_process";
import path from "node:path";
import net from "node:net";
import assert from "node:assert/strict";
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||"playwright");
const file=path.resolve(process.argv[2]||".tmp/field-guide-fixture.json"),dir=path.resolve(process.argv[3]||".tmp/guide-proof");
await mkdir(dir,{recursive:true});const fixture=await seedPMFixture(file);
const store=localStore(file+".sqlite"),pid=fixture.pm.pid,artifacts=new AttachmentStore(store.db);
const grant={id:"synthetic-guide-reporter",label:"Fictional Guide Reporter",projects:[pid],workstreams:[],types:["guide.catalog","guide.capture","guide.release","guide.unavailable","adapter.event","adapter.observe","adapter.due"]};
let counter=0;
async function action(type,payload){const a={type,payload:{projectId:pid,...payload}},before=await store.readMutation(actionSelectors(a)),next=applyAction(before,{...a,revision:before.revision});assert.ok(await store.commit(before,next));}
async function report(type,record,extra={}){const p={type,projectId:pid,reportId:"guide-proof-"+ ++counter,observedAt:new Date().toISOString(),record,...extra},before=await store.readMutation(reportSelectors(p,grant)),a=await applyReport(before,p,grant);if(!a.readOnly)assert.ok(await store.commit(before,a.state));return a.receipt}
await action("guide.configure",{environments:["Production"]});
await action("adapter.configure",{kinds:["field_guide","deployment","issue"],intervalMinutes:60,deploymentEnvironments:["Production"]});
const cat={schemaVersion:1,categories:{WB:{name:"Workbench",next:4}},chapters:[{id:"reviews",name:"Review Studio",subtitle:"Fictional question fixture",screens:["WB000"]}],screens:{WB000:{id:"WB000",category:"WB",chapter:"reviews",name:"Question Response",variant:"",indexLabel:"Question Response",references:["WB001","WB002","WB003"]}},references:{}};
for(const [i,title] of ["Whole screen","Choose Fictional Workflow","What is required?","Send Response"].entries()){const id="WB00"+i;cat.references[id]={id,screen:"WB000",kind:i?"element":"screen",title,desc:"Synthetic fixture control",aliases:[]};}
await report("guide.catalog",{key:"catalog-1",catalog:cat},{expectedRevision:1});
const sock=net.createServer();await new Promise(r=>sock.listen(0,"127.0.0.1",r));const port=sock.address().port;await new Promise(r=>sock.close(r));const service=spawn(process.execPath,["server/local.mjs","--data",file,"--port",String(port)],{stdio:["ignore","pipe","pipe"]});await new Promise((r,j)=>{const t=setTimeout(()=>j(Error("service startup")),10000);service.stdout.once("data",()=>{clearTimeout(t);r()});service.once("exit",j)});
const base="http://127.0.0.1:"+port,browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||"/usr/bin/chromium",headless:true,args:["--no-sandbox"]});
const profiles=[["Full",1440,900],["Tablet.landscape",1180,820],["Tablet.portrait",820,1180],["Mobile.landscape",880,400],["Mobile.portrait",400,880]];
const uploads=[];
async function exportGuide(label){const g=await store.guideProject(pid,null),out=path.join(dir,label);await mkdir(path.join(out,"assets"),{recursive:true});await writeFile(path.join(out,"reference-catalog.json"),JSON.stringify(g.catalog));await writeFile(path.join(out,"guide.json"),JSON.stringify(g.index));for(const [name,id] of Object.entries(g.assets)){const f=await artifacts.readArtifact(id);await writeFile(path.join(out,name),f.bytes);}return g;}
try {
 for(let rev=1;rev<=2;rev++){
   const rid="fictional-release-"+rev,version="0.1."+(rev-1),buildId="synthetic-workbench-fixture-"+rev,set={label:"Production · "+version+" · Fictional Fixture",detail:"Actual isolated Workbench capture",note:"Synthetic not a real deployment",sections:["reviews"],captures:{},fullViews:{},profileScreenIds:["WB000"],profileOrientationViews:{Tablet:{},Mobile:{}},releaseNotes:["Fictional response screen evidence.","Native profile capture verified in isolated Chromium."]},captureEvidence={};
   let fullIds=[];
   for(const [mode,width,height] of profiles){
     const page=await browser.newPage({viewport:{width,height},hasTouch:mode!=="Full",isMobile:mode.startsWith("Mobile")});
     await page.goto(base+"/#reviews/"+encodeURIComponent(fixture.questionId));await page.locator("#detail-layer").getByRole("heading",{name:"Choose Fictional Workflow",exact:true}).waitFor();
     const measured=await page.evaluate(()=>{const main=document.querySelector("main");return {scrolls:[...document.querySelectorAll("*")].filter(e=>e.scrollHeight>e.clientHeight+5&&["auto","scroll"].includes(getComputedStyle(e).overflowY)).map(e=>({class:e.className,tag:e.tagName,height:e.clientHeight,total:e.scrollHeight})),w:innerWidth,h:innerHeight}});
     const references=[["WB001",page.locator("#detail-layer").getByRole("heading",{name:"Choose Fictional Workflow",exact:true})],["WB002",page.locator("#detail-layer").getByRole("heading",{name:"What is required?",exact:true})],["WB003",page.getByRole("button",{name:"Send Response",exact:true})]];
     const pages=[];for(const [pageIndex,target] of [0,2].entries()){if(pageIndex)await references[target][1].scrollIntoViewIfNeeded();
       const key="CAP-"+(await sha256(new TextEncoder().encode(rid+mode+pageIndex))).slice(0,24),placements={},order=[];
       for(const [ref,loc] of references){const b=await loc.boundingBox();if(b&&b.x>=0&&b.y>=0&&b.x+b.width<=width+.1&&b.y+b.height<=height+.1&&b.width>0&&b.height>0){placements[ref]={bounds:[b.x/width*100,b.y/height*100,b.width/width*100,b.height/height*100],verified:true,geometryEvidence:"Actual browser element bounding rectangle"};order.push(ref)}}
       const bytes=await page.screenshot();const prep=await artifacts.prepare({key:rid+"-"+mode+"-"+pageIndex,scope:{projectId:pid,kind:"guide_capture",sourceId:rid},files:[{name:key+".png",mime:"image/png",size:bytes.length,sha256:await sha256(bytes)}]});const f=prep.files[0];for(let n=0;n<f.chunks;n++)await artifacts.chunk({setId:prep.id,fileId:f.id,index:n,base64:Buffer.from(bytes.subarray(n*CHUNK_BYTES,(n+1)*CHUNK_BYTES)).toString("base64")});await artifacts.finish({setId:prep.id,fileId:f.id});await artifacts.seal({setId:prep.id,digest:prep.digest});
       await report("guide.capture",{key,releaseId:rid,catalogId:"catalog-1",screen:"WB000",artifactId:f.id,viewport:{width,height,input:mode==="Full"?"keyboard/mouse":"touch"},provenance:"Actual isolated Chromium Workbench fictional question",geometryAudit:"Measured visible DOM bounds before native screenshot",capturedAt:new Date().toISOString(),placements,order,legendOrderEvidence:{method:"Measured DOM scroll-state reading order",fullCaptureIds:mode==="Full"?[]:fullIds,parentEvidence:{},nativeOrderReason:"Independent native scroll-state measurement"},legendParents:{}});
       captureEvidence[key]={kind:"captured",targetIdentity:{environment:"Production",version,immutable:buildId,buildId},verifiedAt:new Date().toISOString(),evidence:"Actual isolated native Chromium view and exact sealed raster"};pages.push({id:key,label:mode+" · Page "+(pageIndex+1)});uploads.push(key);await writeFile(path.join(dir,key+".png"),bytes);
     }
     await page.close();if(mode==="Full"){fullIds=pages.map(x=>x.id);set.captures.WB000=pages[0].id;set.fullViews.WB000=pages;}else{const [device,orientation]=mode.split(".");set.profileOrientationViews[device][orientation]={WB000:{...pages[0],pages}};}
   }
   await report("guide.release",{key:rid,catalogId:"catalog-1",environment:"Production",version,guideVersion:version,buildId,reviewEvidence:"Independent synthetic scope: one fictional question screen; Full, both tablet and both mobile orientations, top and lower response control.",complete:true,baselineSet:rev===1?null:"fictional-release-1",reviewedChanges:{},screens:{WB000:{section:"reviews",views:profiles.map(x=>x[0]),unavailable:{}}},set,captureEvidence},{expectedRevision:rev+1});await exportGuide("release-"+rev);
 }
 const current=await exportGuide("current");assert.equal(current.mode,"current");assert.equal(current.index.sets.length,2);
 const baseline=current.index.sets.find(x=>x.id==="fictional-release-2"),capId=baseline.captures.WB000;
 const previewVersion="0.1.2",previewBuild="synthetic-preview-unchanged-question";
 const previewSet={label:"Limited QA Preview · Fictional 0.1.2",previewScope:"One revalidated Full page only, not a complete current release.",detail:"Actual prior isolated capture revalidated as same fixture render path",note:"Preview only; no deployment",sections:["reviews"],captures:{WB000:capId},fullViews:{WB000:[{id:capId,label:"Full · Preview Page"}]}};
 const targetIdentity={environment:"Production",version:previewVersion,immutable:previewBuild,buildId:previewBuild},fromIdentity={environment:"Production",version:"0.1.1",immutable:"synthetic-workbench-fixture-2",buildId:"synthetic-workbench-fixture-2"};
 await report("guide.release",{key:"fictional-preview",catalogId:"catalog-1",environment:"Production",version:previewVersion,guideVersion:previewVersion,buildId:previewBuild,reviewEvidence:"Explicit preview, not complete current inventory",complete:false,baselineSet:"fictional-release-2",reviewedChanges:{WB000:"Limited Full-only preview, not a replacement current release"},screens:{WB000:{section:"reviews",views:["Full"],unavailable:{"Tablet.landscape":"Not reviewed in preview","Tablet.portrait":"Not reviewed in preview","Mobile.landscape":"Not reviewed in preview","Mobile.portrait":"Not reviewed in preview"}}},set:previewSet,captureEvidence:{[capId]:{kind:"revalidated",targetIdentity,fromSet:"fictional-release-2",fromIdentity,unchangedRenderPath:"Exact same local fixture question source and captured bytes",verifiedAt:new Date().toISOString(),evidence:"Prior verified immutable synthetic capture explicitly revalidated, not relabeled fresh."}}},{expectedRevision:4});
 const preview=await store.guideProject(pid,"fictional-preview");assert.equal(preview.mode,"preview");assert.equal((await store.guideProject(pid,null)).index.currentSets[0],"fictional-release-2");await exportGuide("current-with-preview");

 for(const [mode,width,height] of profiles){
   const page=await browser.newPage({viewport:{width,height},hasTouch:mode!=="Full",isMobile:mode.startsWith("Mobile")});const errors=[];page.on("pageerror",e=>errors.push(e.message));
   await page.goto(base+"/field-guide/index.html?project="+pid);await page.getByText("Verified Current Guide",{exact:false}).first().waitFor();
   await page.locator('#buildDetail').click();await page.locator('#release-provenance').waitFor({state:'visible'});assert.equal(await page.locator('dialog[open]').count(),1);await page.screenshot({path:path.join(dir,mode+'-release-provenance.png')});await page.keyboard.press('Escape');await page.locator('#release-provenance').waitFor({state:'hidden'});await page.getByRole('button',{name:'Capture Provenance',exact:true}).first().click();await page.locator('#captureProvenance').waitFor({state:'visible'});assert.ok((await page.locator('#captureProvenanceBody').textContent()).length>0);await page.locator('#closeCaptureProvenance').click();await page.locator('#captureProvenance').waitFor({state:'hidden'});assert.equal(await page.locator('details,summary').count(),0);
   const img=page.locator("img").first(),loadImage=async(expected)=>{await img.scrollIntoViewIfNeeded();await img.evaluate(async x=>{await x.decode()});assert.deepEqual(await img.evaluate(x=>[x.naturalWidth,x.naturalHeight]),expected);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);};
   await loadImage([1440,900]);
   const [device,orientation]=mode.split(".");
   if(mode!=="Full"){await page.getByRole("button",{name:device,exact:true}).click();await page.getByRole("button",{name:orientation==="portrait"?"Portrait":"Landscape",exact:true}).click();await loadImage([width,height]);}
   await page.screenshot({path:path.join(dir,"guide-"+mode+".png")});
   await page.getByRole("button",{name:"Next Capture Page",exact:true}).click();await loadImage(mode==="Full"?[1440,900]:[width,height]);
   await page.getByRole("button",{name:"Full",exact:true}).click();await img.scrollIntoViewIfNeeded();await img.evaluate(async x=>x.decode());
   await page.goto(base+"/field-guide/index.html?project="+pid+"&archive=fictional-release-1");await page.getByText("Historical Archive · Not A Deployment",{exact:true}).waitFor();await loadImage([1440,900]);
   if(mode==="Full"){await page.context().grantPermissions(["clipboard-read","clipboard-write"],{origin:base});const ref=page.getByText("WB001",{exact:true}).first();await ref.click();await page.getByRole("button",{name:"Add Selected References To Feedback"}).click();await page.getByRole("button",{name:"Copy Screen Feedback"}).click();const copied=await page.evaluate(()=>navigator.clipboard.readText());assert.match(copied,/Screen ID: WB000/);assert.match(copied,/WB001 — Choose Fictional Workflow.*CAP-/);assert.match(copied,/Guide 0.1.0/);await page.screenshot({path:path.join(dir,"guide-historical-feedback.png")});}
   await page.goto(base+"/field-guide/index.html?project="+pid+"&archive=fictional-preview");await page.getByText("Limited QA Preview",{exact:true}).first().waitFor();await loadImage([1440,900]);if(mode==="Full"){await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:path.join(dir,"guide-limited-preview.png")});}assert.equal(errors.length,0,errors.join(";"));await page.close();
 }
 await report("adapter.observe",{kind:"field_guide",status:"verified",sourceRevision:current.archives.find(x=>x.id==="fictional-release-2").manifestDigest,reason:"Exact immutable complete Guide receipt"});
 if(process.env.KEEP_GUIDE_CURRENT!=="1"){
   await report("guide.unavailable",{environment:"Production",reason:"Fictional verification unavailable"},{expectedRevision:4});
   let unavailable=await store.guideProject(pid,null);assert.equal(unavailable.mode,"unavailable");assert.equal(unavailable.archives.length,3);
   assert.equal((await store.guideProject(pid,"fictional-release-1")).mode,"historical");
   const observed=()=>store.readSnapshot().then(st=>st.projects.find(p=>p.id===pid).adapter.observations.field_guide);
   let ob=await observed();assert.equal(ob.status,"verification_pending");assert.equal(ob.lastVerified.sourceRevision,current.archives.find(x=>x.id==="fictional-release-2").manifestDigest);
   await action("guide.rollback",{archiveId:"fictional-release-1",reason:"Fictional archive pointer only",expectedRevision:5});
   unavailable=await store.guideProject(pid,null);assert.equal(unavailable.availability.Production.status,"historical");assert.equal(unavailable.availability.Production.archiveId,"fictional-release-1");assert.equal((await observed()).status,"verification_pending");
   const due=await report("adapter.due",{});assert.ok(due.due.find(x=>x.kind==="field_guide").due);
   const audit=await browser.newPage({viewport:{width:1440,height:900}});await audit.goto(base+"/#activity");await audit.getByRole("searchbox").fill("field_guide");await audit.getByRole("searchbox").press("Enter");await audit.getByRole("heading",{name:"Matching Source Evidence"}).waitFor();await audit.getByText("Verification Pending",{exact:true}).waitFor();await audit.screenshot({path:path.join(dir,"evidence-search.png")});await audit.close();
   const recoverySet={...baseline,label:"Production · 0.1.2 · Fictional Recovered Fixture",detail:"Complete revalidated native view inventory after historical pointer rollback",note:"Synthetic recovery only",releaseNotes:["Recovered current guide through explicit complete receipt."]};delete recoverySet.id;delete recoverySet.status;delete recoverySet.environment;delete recoverySet.version;delete recoverySet.buildId;
   const recoveryProofs=Object.fromEntries(Object.keys(current.index.releaseCoverage.releases["fictional-release-2"].captureEvidence).map(id=>[id,{kind:"revalidated",targetIdentity:{environment:"Production",version:"0.1.2",immutable:"synthetic-recovered-build",buildId:"synthetic-recovered-build"},fromSet:"fictional-release-2",fromIdentity,unchangedRenderPath:"Exact unchanged fictional source and measured native render path",verifiedAt:new Date().toISOString(),evidence:"Revalidated prior exact sealed native capture for complete synthetic recovery"}]));
   const recovered=await report("guide.release",{key:"fictional-recovery",catalogId:"catalog-1",environment:"Production",version:"0.1.2",guideVersion:"0.1.2",buildId:"synthetic-recovered-build",reviewEvidence:"Independent complete fictional scope revalidated after rollback",complete:true,baselineSet:"fictional-release-2",reviewedChanges:{},screens:current.index.releaseCoverage.releases["fictional-release-2"].screens,set:recoverySet,captureEvidence:recoveryProofs},{expectedRevision:6});
   assert.equal((await observed()).status,"verification_pending");
   await report("adapter.observe",{kind:"field_guide",status:"verified",sourceRevision:recovered.manifestDigest,reason:"Fresh exact complete recovered guide receipt"});
   ob=await observed();assert.equal(ob.status,"verified");assert.equal(ob.lastVerified.sourceRevision,recovered.manifestDigest);await exportGuide("recovered");
 }
 await writeFile(path.join(dir,"fixture.json"),JSON.stringify({pid,fixture,uploads},null,2));console.log("Verified actual fixture captures",uploads.length,"and five Guide viewer profiles; no external provider action.");
}finally{await browser.close();service.kill();store.db.close();}
