import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn,execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {demoState,applyAction} from '../core/state.mjs';
import {localStore} from '../server/local-store.mjs';
const out=path.resolve(process.env.WORKBENCH_PROOF_DIR||'.tmp/form-controls-proof');await mkdir(out,{recursive:true});
const dir=await mkdtemp(path.join(tmpdir(),'wb-form-controls-')),data=path.join(dir,'state.json');const legacy=demoState();await writeFile(data,JSON.stringify(legacy));const store=localStore(data+'.sqlite',legacy);let initial=await store.readSnapshot();for(const n of ['A','B']){const seed=applyAction(initial,{revision:initial.revision,type:'project.create',payload:{name:'Fictional Form Project '+n,identity:{provider:'local',externalId:'form-fixture-'+n},sourceUrl:'https://example.test/form-'+n}});assert.equal(await store.commit(initial,seed),true);initial=seed}store.db.close();
const sock=net.createServer();await new Promise(r=>sock.listen(0,'127.0.0.1',r));const port=sock.address().port;await new Promise(r=>sock.close(r));const base='http://127.0.0.1:'+port;
const child=spawn(process.execPath,['server/local.mjs','--data',data,'--port',String(port)],{stdio:['ignore','pipe','pipe']});
const git=id=>execFileSync('git',['rev-parse',id],{encoding:'utf8'}).trim(),source=git('HEAD'),tree=git('HEAD^{tree}'),captures=[],measurements=[];
const profiles=[['desktop',1440,1000,false,false],['tablet-landscape',1180,820,false,true],['tablet-portrait',820,1180,false,true],['phone-landscape',880,400,true,true],['phone-portrait',400,880,true,true]];
const selectors='input:not([type]),input[type=text],input[type=search],input[type=email],input[type=url],input[type=number],input[type=password],input[type=tel],input[type=date],input[type=time],input[type=datetime-local],select';
let browser;
try{
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('fixture start')),15000);child.stdout.once('data',()=>{clearTimeout(timer);resolve()});child.once('exit',reject)});
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||chromium.executablePath(),headless:true,args:['--disable-background-networking','--disable-sync']});
 for(const [profile,width,height,isMobile,hasTouch] of profiles){
  const context=await browser.newContext({viewport:{width,height},isMobile,hasTouch}),page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));await context.route('**/*',r=>r.request().url().startsWith(base+'/')?r.continue():r.abort());
  const measure=async(state,minimum)=>{const rows=await page.evaluate(sel=>[...document.querySelectorAll(sel)].filter(x=>{const s=getComputedStyle(x),r=x.getBoundingClientRect();return r.width>0&&r.height>0&&s.visibility==='visible'&&s.display!=='none'&&!x.closest('dialog:not([open])')}).map(x=>{const r=x.getBoundingClientRect(),s=getComputedStyle(x);return {name:x.getAttribute('aria-label')||x.getAttribute('placeholder')||x.getAttribute('name')||x.tagName,height:r.height,width:r.width,top:r.top,left:r.left,right:r.right,font:s.fontSize,minHeight:s.minHeight,resize:s.resize}}),selectors);
   assert.ok(rows.length>=minimum,profile+' '+state+' missing controls');for(const r of rows){assert.ok(r.height>=43.9&&r.height<=48.5,profile+' '+state+' wrong height '+JSON.stringify(r));assert.ok(r.left>=-1&&r.right<=width+1,profile+' '+state+' overflow '+JSON.stringify(r));assert.notEqual(r.resize,'vertical');}measurements.push({profile,state,controls:rows});
   const file=profile+'-'+state+'.png',raw=await page.screenshot({path:path.join(out,file),animations:'disabled'});captures.push({profile,state,filename:file,source,tree,sha256:createHash('sha256').update(raw).digest('hex'),bytes:raw.length,pixelWidth:raw.readUInt32BE(16),pixelHeight:raw.readUInt32BE(20)});
  };
  for(const [route,title,minimum] of [['reviews','Review Studio',1],['issues','Issue Library',1],['projects','Projects',2],['activity','Activity',3],['today','Command Deck',0],['workshops','Workshop',0]]){
   await page.goto(base+'/#'+route);await page.getByRole('heading',{name:title,exact:true}).first().waitFor();await measure(route,minimum);
   if(route==='projects'){const input=page.getByRole('searchbox',{name:'Search projects'});await input.fill('Fictional');assert.equal(await input.inputValue(),'Fictional');await input.fill('');await input.focus();await page.keyboard.press('Tab');assert.equal(await input.evaluate(x=>x===document.activeElement),false);const filter=page.getByLabel('Filter project status');const values=await filter.locator('option').evaluateAll(xs=>xs.map(x=>x.value));assert.ok(values.length>=2);await filter.selectOption(values[1]);assert.equal(await filter.inputValue(),values[1]);await filter.selectOption('all');}
  }
  await page.goto(base+'/#issues');await page.getByRole('heading',{name:'Issue Library',exact:true}).first().waitFor();await page.getByRole('button',{name:'Request Issue',exact:true}).first().click();const dialog=page.locator('#dialog');await dialog.waitFor({state:'visible'});await measure('request-dialog',1);
  const textarea=dialog.locator('textarea').first();await textarea.waitFor({state:'visible'});const dims=await textarea.evaluate(x=>({height:x.getBoundingClientRect().height,resize:getComputedStyle(x).resize}));assert.ok(dims.height>=108);assert.equal(dims.resize,'vertical');await textarea.fill('Fictional multiline request\nSecond line');assert.equal(await textarea.inputValue(),'Fictional multiline request\nSecond line');await dialog.getByRole('button',{name:'Cancel',exact:true}).click();await dialog.waitFor({state:'hidden'});
  await page.locator('#settings-mobile').click();const layer=page.locator('#detail-layer');await layer.getByLabel('Accent',{exact:true}).waitFor();await measure('settings',1);await page.locator('#detail-close').click();assert.deepEqual(errors,[]);await context.close();console.log('PASS',profile,'single-line controls, filters, keyboard navigation, multiline preservation and no horizontal overflow');
 }
 await writeFile(path.join(out,'capture-manifest.json'),JSON.stringify({source,tree,runId:process.env.GITHUB_RUN_ID??null,attempt:process.env.GITHUB_RUN_ATTEMPT??null,captures,measurements},null,2)+'\n');
}finally{if(browser)await browser.close();if(child.exitCode===null){child.kill('SIGTERM');await new Promise(r=>child.once('exit',r))}await rm(dir,{recursive:true,force:true})}
