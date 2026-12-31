import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {demoState} from '../core/state.mjs';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
try{
 for(const [name,width,height] of [['desktop',1440,900],['phone',400,880]]){
  const dir=await mkdtemp(path.join(tmpdir(),'wb-capacity-')),data=path.join(dir,'state.json'),state=demoState();
  for(let i=0;i<180;i++)state.events.push({id:'history-'+i,projectId:'atlas',type:'reported.test',summary:'x'.repeat(50000),createdAt:'2026-12-31T10:00:00Z'});
  await writeFile(data,JSON.stringify(state));const sock=net.createServer();await new Promise(r=>sock.listen(0,'127.0.0.1',r));const port=sock.address().port;await new Promise(r=>sock.close(r));
  const service=spawn(process.execPath,['server/local.mjs','--data',data,'--port',String(port)],{stdio:['ignore','pipe','pipe']});
  let page;
  try{
   await new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error('startup timeout')),10000);service.once('exit',reject);service.stdout.once('data',()=>{clearTimeout(t);resolve()})});
   page=await browser.newPage({viewport:{width,height},isMobile:name==='phone',hasTouch:name==='phone'});const errors=[];page.on('pageerror',e=>errors.push(e.message));
   const base='http://127.0.0.1:'+port;
   const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/state')&&r.request().method()==='GET'),page.goto(base+'/#reviews')]);
   assert.equal(response.status(),200);assert((await response.body()).length>7*1024*1024);
   await page.getByRole('heading',{name:'PM Testing Approval',exact:true}).waitFor();
   assert.equal(await page.getByText('Workbench is unavailable.',{exact:true}).count(),0);
   await page.goto(base+'/#reviews/style');await page.locator('#detail-layer[open]').waitFor();
   assert.deepEqual(errors,[]);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   console.log(name,'PASS: owner Review screen and existing review detail loaded with >7 MiB retained history');
  }finally{if(page)await page.close();service.kill();await new Promise(r=>service.once('exit',r));await rm(dir,{recursive:true,force:true})}
 }
}finally{await browser.close()}
