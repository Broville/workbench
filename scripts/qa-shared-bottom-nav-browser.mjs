import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn,execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {seedPMFixture} from './pm-fixture.mjs';
const out=path.resolve(process.env.WORKBENCH_PROOF_DIR||'.tmp/shared-bottom-nav-proof');await mkdir(out,{recursive:true});
const dir=await mkdtemp(path.join(tmpdir(),'wb-shared-bottom-nav-')),file=path.join(dir,'state.json');
const fixture=await seedPMFixture(file),sock=net.createServer();
await new Promise(resolve=>sock.listen(0,'127.0.0.1',resolve));const port=sock.address().port;await new Promise(resolve=>sock.close(resolve));
const child=spawn(process.execPath,['server/local.mjs','--data',file,'--port',String(port)],{stdio:['ignore','pipe','pipe']});
let browser;const captures=[];
const git=id=>execFileSync('git',['rev-parse',id],{encoding:'utf8'}).trim();
const source=git('HEAD'),tree=git('HEAD^{tree}'),base='http://127.0.0.1:'+port;
const profiles=[['desktop',1440,1000,false,false],['tablet-landscape',1180,820,false,true],['tablet-portrait',820,1180,false,true],['phone-landscape',880,400,true,true],['phone-portrait',400,880,true,true]];
try{
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('fixture start')),8000);child.stdout.once('data',()=>{clearTimeout(timer);resolve()});child.once('exit',reject)});
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--disable-background-networking','--disable-sync']});
 const routes=[['today','Command Deck','Command Deck'],['projects','Projects','Projects'],['issues','Issues','Issue Library'],['reviews','Review','Review Studio'],['workshops','Workshop','Workshop'],['activity','Activity','Activity']];
 for(const [profile,width,height,isMobile,hasTouch] of profiles){
  const page=await browser.newPage({viewport:{width,height},isMobile,hasTouch}),errors=[],external=[];
  page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>{if(!r.request().url().startsWith(base+'/')&&!r.request().url().startsWith('blob:')){external.push(r.request().url());return r.abort()}return r.continue()});
  const nav=page.getByRole('navigation',{name:'Main navigation'}),layer=page.locator('#detail-layer');
  const head=async title=>page.getByRole('heading',{name:title,exact:true}).first().waitFor();
  const activate=async item=>{if(hasTouch)await item.tap();else await item.click()};
  const check=async mode=>{
   assert.equal(await nav.count(),1);assert.equal(await page.locator('aside.sidebar,#desktop-nav').count(),0);
   assert.equal(await nav.locator('.nav-item').count(),mode==='Manager'?5:6);
   assert.equal(await nav.locator('[aria-current=page]').count(),1);
   const metrics=await page.evaluate(()=>{const n=document.querySelector('#mobile-nav'),m=document.querySelector('main'),h=document.querySelector('.topbar'),nr=n.getBoundingClientRect(),mr=m.getBoundingClientRect(),hr=h.getBoundingClientRect();return {viewportWidth:document.documentElement.clientWidth,viewportHeight:innerHeight,scrollWidth:document.documentElement.scrollWidth,nav:{left:nr.left,right:nr.right,bottom:nr.bottom,height:nr.height,position:getComputedStyle(n).position},main:{left:mr.left,right:mr.right,padding:parseFloat(getComputedStyle(m).paddingBottom)},header:{left:hr.left,right:hr.right,scrollWidth:h.scrollWidth,clientWidth:h.clientWidth},controls:['manager-entry-mobile','capture-global','settings-mobile'].map(id=>{const r=document.getElementById(id).getBoundingClientRect();return {left:r.left,right:r.right,width:r.width,height:r.height}})}});
   assert.equal(metrics.nav.position,'fixed');assert.ok(Math.abs(metrics.nav.bottom-metrics.viewportHeight)<=1,JSON.stringify(metrics));
   assert.ok(metrics.nav.left>=-1&&metrics.nav.right<=metrics.viewportWidth+1&&metrics.scrollWidth<=metrics.viewportWidth+1,JSON.stringify(metrics));
   assert.ok(metrics.main.left>=-1&&metrics.main.right>=metrics.viewportWidth-1&&metrics.main.right<=metrics.viewportWidth+1&&metrics.main.padding>=metrics.nav.height,JSON.stringify(metrics));
   assert.ok(metrics.header.scrollWidth<=metrics.header.clientWidth+1&&metrics.controls.every(x=>x.left>=-1&&x.right<=metrics.viewportWidth+1&&x.width>0&&x.height>=36),JSON.stringify(metrics));
  };
  const screenshot=async state=>{const filename=profile+'-'+state+'.png',bytes=await page.screenshot({path:path.join(out,filename),animations:'disabled'});captures.push({profile,state,filename,source,tree,sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length,pixelWidth:bytes.readUInt32BE(16),pixelHeight:bytes.readUInt32BE(20)})};
  await page.goto(base+'/#today');await head('Command Deck');await check('Advanced');await screenshot('advanced');
  for(const [route,label,title] of routes){
   const link=nav.getByRole('link',{name:label,exact:true});assert.equal(await link.getAttribute('href'),'#'+route);
   await activate(link);await head(title);assert.equal(await link.getAttribute('aria-current'),'page');await check('Advanced');
  }
  const projectsLink=nav.getByRole('link',{name:'Projects',exact:true});await projectsLink.focus();await projectsLink.press('Enter');await head('Projects');
  const snapshot=await page.request.get(base+'/api/state').then(r=>r.json()),project=snapshot.projects.find(x=>x.id===fixture.pm.pid);
  const card=page.locator('article.project-card').filter({has:page.getByRole('heading',{name:project.name,exact:true})});await activate(card.getByRole('button',{name:project.name,exact:true}));await layer.waitFor({state:'visible'});assert.match(new URL(page.url()).hash,/^#projects/);await activate(layer.getByRole('button',{name:'Close',exact:true}));await layer.waitFor({state:'hidden'});
  await page.goto(base+'/#reviews');await head('Review Studio');await page.goBack();await head('Projects');await page.goForward();await head('Review Studio');
  await activate(page.getByRole('button',{name:'Settings',exact:true}));await layer.waitFor({state:'visible'});await layer.getByLabel('Accent',{exact:true}).waitFor();await screenshot('settings');await activate(layer.getByRole('button',{name:'Close',exact:true}));await layer.waitFor({state:'hidden'});
  await activate(page.getByRole('button',{name:'Capture',exact:true}));await layer.waitFor({state:'visible'});await layer.getByRole('heading',{name:'Capture',exact:true}).waitFor();await screenshot('capture');await activate(layer.getByRole('button',{name:'Close',exact:true}));await layer.waitFor({state:'hidden'});
  await activate(page.getByRole('button',{name:'Manager’s Office',exact:true}));await head('Manager’s Office');await check('Manager');await screenshot('manager');
  for(const [button,heading] of [['Roadmap',/^Up next/],['Decisions',/^Waiting on you/],['Completed',/^What was done/],['Patch Notes',/^Patch notes/],['Today',/^Waiting on you/]]){const target=nav.getByRole('button',{name:button,exact:true});await activate(target);await page.getByRole('heading',{name:heading}).first().waitFor();assert.equal(await target.getAttribute('aria-current'),'page');await check('Manager')}
  if(profile==='desktop'){
   for(const w of [779,780,781]){await page.setViewportSize({width:w,height:900});await check('Manager');assert.equal(await nav.getByRole('button',{name:'Today',exact:true}).getAttribute('aria-current'),'page');await screenshot('manager-boundary-'+w)}
   await page.getByRole('link',{name:'Advanced workspace',exact:true}).click();await head('Command Deck');
   for(const w of [779,780,781]){await page.setViewportSize({width:w,height:900});await check('Advanced');assert.equal(await nav.getByRole('link',{name:'Command Deck',exact:true}).getAttribute('aria-current'),'page');await screenshot('advanced-boundary-'+w)}
  }else{await page.getByRole('link',{name:'Advanced workspace',exact:true}).click();await head('Command Deck');await check('Advanced')}
  const final=await page.request.get(base+'/api/state').then(r=>r.json());assert.equal(final.revision,snapshot.revision,'navigation must not mutate workspace');assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  await page.close();console.log('PASS',profile,'shared header/nav, route/detail/history, keyboard and pointer/touch, Settings/Capture, Manager and width bounds');
 }
 await writeFile(path.join(out,'capture-manifest.json'),JSON.stringify({source,tree,runId:process.env.GITHUB_RUN_ID??null,attempt:process.env.GITHUB_RUN_ATTEMPT??null,profiles:profiles.map(([id,width,height])=>({id,width,height})),captures},null,2)+'\n');
}finally{if(browser)await browser.close();if(child.exitCode===null){child.kill('SIGTERM');await new Promise(r=>child.once('exit',r))}await rm(dir,{recursive:true,force:true})}
