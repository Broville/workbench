import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {seedPMFixture} from './pm-fixture.mjs';
const output=path.resolve(process.env.WORKBENCH_PROOF_DIR||'.tmp/layered-proofs');
await mkdir(output,{recursive:true});
const dir=await mkdtemp(path.join(tmpdir(),'wb-layered-fictional-')),data=path.join(dir,'state.json'),fixture=await seedPMFixture(data),sock=net.createServer();
await new Promise(r=>sock.listen(0,'127.0.0.1',r));const port=sock.address().port;await new Promise(r=>sock.close(r));
const child=spawn(process.execPath,['server/local.mjs','--data',data,'--port',String(port)],{stdio:['ignore','pipe','pipe']});
await new Promise((r,j)=>{const t=setTimeout(()=>j(Error('Fixture startup')),5000);child.stdout.once('data',()=>{clearTimeout(t);r()});child.once('exit',j)});
const base='http://127.0.0.1:'+port,browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||chromium.executablePath(),headless:true,args:['--no-sandbox']});
// Preload an existing fictional legacy configuration (never a real owner setting).
// The responsive test opens Settings on it without mutating its configuration.
try{const fixtureState=await fetch(base+"/api/state").then(r=>r.json()),configured=await fetch(base+"/api/actions",{method:"POST",headers:{"content-type":"application/json",origin:base},body:JSON.stringify({revision:fixtureState.revision,type:"adapter.configure",payload:{projectId:fixture.pm.pid,kinds:["issue","checks"],intervalMinutes:60,deploymentEnvironments:[]}})});
assert.equal(configured.status,200,await configured.clone().text());
for(const [name,width,height] of [['desktop',1440,900],['compact-desktop',1050,700],['tablet-landscape',1180,820],['tablet-portrait',820,1180],['phone-landscape',880,400],['phone-portrait',400,880]]){
 const page=await browser.newPage({viewport:{width,height},isMobile:name.startsWith('phone'),hasTouch:name.startsWith('phone')||name.startsWith('tablet')});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 const layer=()=>page.locator('#detail-layer'),action=()=>page.locator('#dialog');
 const route=async (r,title)=>{await page.goto(base+'/#'+r);await page.getByRole('heading',{name:title,exact:true}).waitFor();assert.equal(await page.locator('main details,main summary').count(),0)};
 const oneLayer=async d=>{await d.waitFor({state:'visible'});assert.equal(await page.locator('dialog[open]').count(),1);assert.ok(await d.evaluate(x=>{let r=x.getBoundingClientRect();return r.left>=-1&&r.right<=innerWidth+1&&r.top>=-1&&r.bottom<=innerHeight+1}));assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));};
 const proof=async (n)=>page.screenshot({path:path.join(output,name+'-'+n+'.png')});
 const close=async()=>{await layer().getByRole('button',{name:'Close',exact:true}).click();await layer().waitFor({state:'hidden'})};
 const before=await page.request.get(base+'/api/state').then(r=>r.json());
 await route('today','Command Deck');
 const mark=page.locator('.brand-mark:visible'),pulse=mark.locator('.brand-accent'),fixed=mark.locator('img');
 for(const [accent,rgb] of [["violet","rgb(184, 160, 255)"],["blue","rgb(159, 203, 255)"],["sage","rgb(167, 209, 182)"],["amber","rgb(232, 198, 142)"]]){
  if(await page.locator('#accent').isVisible()){await page.locator('#accent').selectOption(accent)}else{await page.locator('#settings-mobile').click();await layer().getByLabel('Accent',{exact:true}).selectOption(accent);await close()}
  assert.equal(await pulse.evaluate(e=>getComputedStyle(e).backgroundColor),rgb);assert.match(await pulse.evaluate(e=>getComputedStyle(e).maskImage),/workbench-icon-accent.png/);
  assert.ok(await fixed.evaluate(async e=>{await e.decode();return e.naturalWidth===512&&e.naturalHeight===512}));assert.equal(await fixed.getAttribute('src'),'/assets/workbench-icon-neutral.png');
  const box=await mark.boundingBox();assert.ok(box.width>=24&&box.width<=40&&box.height===box.width);await page.screenshot({path:path.join(output,name+'-D4-'+accent+'.png')});
 }
 // Test the real Settings surface on every viewport and retain existing evidence.
 const settings=await page.locator('#settings-desktop').isVisible()?'#settings-desktop':'#settings-mobile';await page.locator(settings).click();await oneLayer(layer());
 await layer().getByRole('combobox',{name:'Project',exact:true}).selectOption(fixture.pm.pid);await layer().getByRole('button',{name:'Queue Settings',exact:true}).waitFor();assert.equal(await layer().getByRole('button',{name:'Configure Field Guide',exact:true}).count(),0);assert.equal(await layer().getByText('Expected Current Environments',{exact:true}).count(),0);await layer().getByRole('button',{name:'CI Settings',exact:true}).waitFor();
 assert.equal(await layer().getByRole('button',{name:'Evidence Settings',exact:true}).count(),0);assert.equal(await layer().getByText('Evidence Reconciliation',{exact:true}).count(),0);
 await layer().getByText('Issue · Unavailable · No observation submitted',{exact:true}).waitFor();
 await proof('Settings-No-Reconciliation-Editor');await close();
 await route('projects','Projects');
 const p=before.projects.find(x=>x.id===fixture.pm.pid),card=page.locator('article.project-card').filter({has:page.getByRole('heading',{name:p.name,exact:true})}),trigger=card.getByRole('button',{name:p.name,exact:true});
 await trigger.scrollIntoViewIfNeeded();const scroll=await page.evaluate(()=>scrollY);await trigger.focus();await trigger.press('Enter');
 await oneLayer(layer());await layer().getByRole('heading',{name:'Project Details And Controls',exact:true}).waitFor();await layer().getByRole('button',{name:'Edit Project',exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>document.activeElement.id),'detail-close');
 assert.ok(await layer().evaluate(x=>x.querySelector('#detail-content').scrollHeight>=x.querySelector('#detail-content').clientHeight));
 assert.equal(await layer().getByRole('button',{name:/^(Add|New) Workstream$/i}).count(),0);await layer().getByRole('button',{name:'Request Issue',exact:true}).waitFor();
 await layer().getByRole('heading',{name:'Fictional Manual Duplicate',exact:true}).waitFor();await layer().getByRole('button',{name:'Remove Orphan',exact:true}).waitFor();
 assert.equal(await layer().getByRole('button',{name:'Update',exact:true}).count(),0);
 await proof('Project-Details');
 await page.keyboard.press('Tab');assert.ok(await page.evaluate(()=>document.getElementById('detail-layer').contains(document.activeElement)));
 await layer().getByRole('button',{name:'Edit Project',exact:true}).click();await oneLayer(action());await action().getByLabel('Name',{exact:true}).waitFor();await action().getByRole('button',{name:'Back',exact:true}).click();await oneLayer(layer());
 await page.keyboard.press('Escape');await layer().waitFor({state:'hidden'});await page.waitForFunction(()=>document.activeElement?.classList.contains('project-title-button'));
 assert.ok(Math.abs(await page.evaluate(()=>scrollY)-scroll)<2,'close restores underlying scroll');
 await route('today','Command Deck');const recent=page.getByRole('button',{name:'View Activity Details',exact:true}).first();await recent.click();await oneLayer(layer());await layer().getByText('Verification',{exact:true}).waitFor();await proof('Today-Activity-Detail');await close();
 await route('activity','Activity');await page.getByRole('button',{name:'View Activity Details',exact:true}).first().click();await oneLayer(layer());await layer().getByText('Evidence',{exact:true}).first().waitFor();await proof('Activity-Details');await close();
 await route('issues','Issue Library');const select=page.getByLabel('Issue Project',{exact:true});await select.selectOption(fixture.pm.pid);await page.getByRole('button',{name:'Source And Exact Draft',exact:true}).first().click();await oneLayer(layer());await layer().getByText('Issue Identity:',{exact:false}).waitFor();await proof('Source-And-Exact-Draft');await close();
 await page.goto(base+'/#reviews/'+fixture.pm.reviewId);await oneLayer(layer());await page.getByRole('button',{name:'Request Changes',exact:true}).click();await oneLayer(action());await action().getByRole('button',{name:'Cancel',exact:true}).click();
 await route('capture','Capture');await layer().getByRole('button',{name:'Request Issue',exact:true}).first().click();await oneLayer(action());await action().getByRole('button',{name:'Back',exact:true}).click();await oneLayer(layer());await layer().getByRole('heading',{name:'Capture',exact:true}).waitFor();
 const after=await page.request.get(base+'/api/state').then(r=>r.json());assert.equal(after.revision,before.revision);assert.deepEqual(after.projects.find(p=>p.id===fixture.pm.pid).adapter,before.projects.find(p=>p.id===fixture.pm.pid).adapter);assert.deepEqual(errors,[]);console.log(name,width+'x'+height,'PASS: layered project/details, no stacked action, escape/focus/scroll, Today/Activity, issue source, review and Capture forms, zero mutations');await page.close();
}
 // Only one synthetic mutation after all viewport comparisons. This tests the
 // actual dialog and proves the separate selected issue survives.
 const page=await browser.newPage();
 const before=await page.request.get(base+'/api/state').then(r=>r.json()),project=before.projects.find(p=>p.id===fixture.pm.pid),orphan=before.workstreams.find(w=>w.id==="fictional-native-orphan");
 await page.goto(base+'/#projects');await page.getByRole('button',{name:project.name,exact:true}).click();
 await page.getByRole('button',{name:'Remove Orphan',exact:true}).click();
 const [response]=await Promise.all([page.waitForResponse(r=>r.url()===base+'/api/actions'&&r.request().method()==='POST'),page.locator('#dialog').getByRole('button',{name:'Remove Orphan',exact:true}).click()]);
 assert.equal(response.status(),200,await response.text());const acknowledged=await response.json();
 assert(!acknowledged.workstreams.some(w=>w.id===orphan.id),'actual action response removes exact orphan');
 await page.locator('#dialog').waitFor({state:'hidden'});await page.locator('#detail-layer').waitFor({state:'visible'});
 assert.equal(await page.locator('#detail-layer').getByRole('heading',{name:orphan.title,exact:true}).count(),0,'current workstream row is gone; closed confirmation/history may retain title');
 assert.equal(await page.locator('#detail-layer').getByRole('button',{name:'Remove Orphan',exact:true}).count(),0);
 const after=await page.request.get(base+'/api/state').then(r=>r.json());
 const stableProjects=ps=>ps.map(({lifecycle,...p})=>({...p,lifecycle:lifecycle?{...lifecycle,observedAt:null}:lifecycle}));
 assert(!after.workstreams.some(w=>w.id===orphan.id));assert.deepEqual(after.issues,before.issues);assert.deepEqual(stableProjects(after.projects),stableProjects(before.projects));assert(after.events.some(e=>e.type==="workstream.remove_orphan"&&e.entityId===orphan.id));
 assert.deepEqual(after.events.filter(e=>e.type!=="workstream.remove_orphan"),before.events);
 console.log('PASS: actual owner orphan mutation, scoped visible row removal, exact managed issues/projects and historical evidence preserved');
 await page.screenshot({path:path.join(output,'Orphan-Removed-Managed-Issue-Preserved.png')});await page.close();
}finally{await browser.close();child.kill();await new Promise(r=>child.once('exit',r));await rm(dir,{recursive:true,force:true})}
