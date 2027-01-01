import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn,execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
const out=path.resolve(process.env.WORKBENCH_PROOF_DIR||'.tmp/rest-access-proof');await mkdir(out,{recursive:true});
const dir=await mkdtemp(path.join(tmpdir(),'wb-rest-access-browser-')),data=path.join(dir,'state.json'),secret=path.join(dir,'fixture-owner-secret');const password='synthetic-only-fixture-password-123456789';await writeFile(secret,password,{mode:0o600});
const sock=net.createServer();await new Promise(r=>sock.listen(0,'127.0.0.1',r));const port=sock.address().port;await new Promise(r=>sock.close(r));const base='http://127.0.0.1:'+port;
const child=spawn(process.execPath,['server/local.mjs','--demo','--data',data,'--port',String(port)],{env:{...process.env,REST_API_ENABLED:'1',WORKBENCH_LOCAL_AUTH:'1',WORKBENCH_LOCAL_OWNER_SECRET_FILE:secret},stdio:['ignore','pipe','pipe']});
const git=id=>execFileSync('git',['rev-parse',id],{encoding:'utf8'}).trim(),source=git('HEAD'),tree=git('HEAD^{tree}'),captures=[];
const profiles=[['desktop',1440,1000,false,false],['tablet-landscape',1180,820,false,true],['tablet-portrait',820,1180,false,true],['phone-landscape',880,400,true,true],['phone-portrait',400,880,true,true]];
let browser;
try{
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('fixture start')),10000);child.stdout.once('data',()=>{clearTimeout(timer);resolve()});child.once('exit',reject)});
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--disable-background-networking','--disable-sync']});
 for(const [profile,width,height,isMobile,hasTouch] of profiles){
  const context=await browser.newContext({viewport:{width,height},isMobile,hasTouch}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await context.route('**/*',r=>{if(r.request().url().startsWith(base+'/'))return r.continue();return r.abort()});
  const screen=async(state)=>{const file=profile+'-'+state+'.png',raw=await page.screenshot({path:path.join(out,file),animations:'disabled'});captures.push({profile,state,filename:file,source,tree,sha256:createHash('sha256').update(raw).digest('hex'),bytes:raw.length,pixelWidth:raw.readUInt32BE(16),pixelHeight:raw.readUInt32BE(20)})};
  await page.goto(base+'/');await page.getByLabel('Owner Password').fill(password);const login=page.waitForResponse(r=>new URL(r.url()).pathname==='/login'&&r.request().method()==='POST');await page.getByRole('button',{name:'Sign In'}).click();const authenticated=await login;assert.equal(authenticated.status(),303,'Browser sign-in must preserve exact same-origin POST and redirect');await page.getByRole('heading',{name:'Command Deck',exact:true}).first().waitFor();
  await page.getByRole('button',{name:'Settings',exact:true}).click();await page.getByRole('button',{name:'API Access',exact:true}).waitFor();await screen('settings');
  await page.getByRole('button',{name:'API Access',exact:true}).click();await page.getByText('API Access Ready.',{exact:true}).waitFor();
  const panel=page.locator('.api-access-panel').first();await panel.getByRole('heading',{name:'New Credential'}).waitFor();await screen('access');
  const personal=profile==='desktop';await panel.getByLabel('Credential Type').selectOption(personal?'personal':'service');await panel.getByLabel('Name',{exact:true}).fill('Fictional '+profile);
  if(personal){assert.equal(await panel.getByRole('radio',{name:/Read Only/}).isChecked(),true);assert.equal(await panel.getByLabel('No Expiration').isVisible(),false);assert.equal(await panel.getByLabel('Expires',{exact:true}).isVisible(),true)}else{await panel.getByRole('radio',{name:/Full Agent Access/}).check();assert.equal(await panel.getByRole('radio',{name:/Read Only/}).isChecked(),false);await panel.getByLabel('No Expiration').check();assert.equal(await panel.getByLabel('Expires',{exact:true}).isVisible(),false)}
  await panel.getByRole('button',{name:'Create Credential'}).click();const reveal=panel.getByRole('region',{name:'New Credential'});await reveal.waitFor({state:'visible'});
  const initial=await reveal.locator('code').textContent();assert.match(initial,/^wbk_/);assert.equal(await page.evaluate(()=>JSON.stringify(localStorage).includes('wbk_')||JSON.stringify(sessionStorage).includes('wbk_')),false);
  await reveal.getByRole('button',{name:'I Have Saved The Key'}).click();await reveal.waitFor({state:'hidden'});const card=panel.locator('article').filter({has:page.getByRole('heading',{name:'Fictional '+profile,exact:true})});
  await card.getByText((personal?'Read Only':'Full Agent Access')+' · Instance-Wide',{exact:true}).waitFor();if(!personal)await card.getByText('Expires: No Expiration',{exact:true}).waitFor();await card.getByRole('button',{name:'Rotate Key'}).click();await card.getByRole('button',{name:'Confirm Rotation'}).click();await reveal.waitFor({state:'visible'});
  const replacement=await reveal.locator('code').textContent();assert.notEqual(replacement,initial);
  await reveal.getByRole('button',{name:'I Have Saved The Key'}).click();await reveal.waitFor({state:'hidden'});await screen('credentials');
  await card.getByRole('button',{name:'Revoke',exact:true}).click();await card.getByRole('button',{name:'Confirm Revocation'}).click();await card.getByText((personal?'Personal API Key':'Service Account')+' · Revoked',{exact:true}).waitFor();await screen('revoked');
  const denied=await fetch(base+'/api/v1/projects',{headers:{Authorization:'Bearer '+replacement}});assert.equal(denied.status,401);
  assert.deepEqual(errors,[]);await context.close();console.log('PASS',profile,'local login, API Access popup, create/rotate/revoke one-time key, no persistence, revoked bearer denied');
 }
 await writeFile(path.join(out,'capture-manifest.json'),JSON.stringify({source,tree,runId:process.env.GITHUB_RUN_ID??null,attempt:process.env.GITHUB_RUN_ATTEMPT??null,captures},null,2)+'\n');
}finally{if(browser)await browser.close();if(child.exitCode===null){child.kill('SIGTERM');await new Promise(r=>child.once('exit',r))}await rm(dir,{recursive:true,force:true})}
