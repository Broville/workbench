import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn,execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
const out=path.resolve(process.env.WORKBENCH_PROOF_DIR||'.tmp/github-connection-proof');await mkdir(out,{recursive:true});
const dir=await mkdtemp(path.join(tmpdir(),'wb-github-connection-browser-')),data=path.join(dir,'state.json'),secret=path.join(dir,'fixture-owner-secret'),password='synthetic-only-fixture-owner-123456789';await writeFile(secret,password,{mode:0o600});
const sock=net.createServer();await new Promise(r=>sock.listen(0,'127.0.0.1',r));const port=sock.address().port;await new Promise(r=>sock.close(r));const base='http://127.0.0.1:'+port;
const child=spawn(process.execPath,['server/local.mjs','--demo','--data',data,'--port',String(port)],{env:{...process.env,WORKBENCH_LOCAL_AUTH:'1',WORKBENCH_LOCAL_OWNER_SECRET_FILE:secret,WORKBENCH_GITHUB_CONNECTION_ORIGIN:base,WORKBENCH_GITHUB_CONNECTION_KEY:Buffer.alloc(32,7).toString('base64url')},stdio:['ignore','pipe','pipe']});
const git=id=>execFileSync('git',['rev-parse',id],{encoding:'utf8'}).trim(),source=git('HEAD'),tree=git('HEAD^{tree}'),captures=[];
const profiles=[['desktop',1440,1000,false,false],['tablet-landscape',1180,820,false,true],['tablet-portrait',820,1180,false,true],['phone-landscape',880,400,true,true],['phone-portrait',400,880,true,true]];
let browser;
try{
 await new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error('fixture start')),10000);child.stdout.once('data',()=>{clearTimeout(t);resolve()});child.once('exit',reject)});
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--disable-background-networking','--disable-sync']});
 for(const [profile,width,height,isMobile,hasTouch] of profiles){
  const context=await browser.newContext({viewport:{width,height},isMobile,hasTouch}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));let consent=null;
  await context.route('**/*',async r=>{const url=new URL(r.request().url());if(url.origin===base)return r.continue();if(url.origin==='https://github.com'&&url.pathname==='/organizations/fixture-org/settings/apps/new'&&r.request().method()==='POST'){consent={url:url.href,manifest:JSON.parse(new URLSearchParams(r.request().postData()).get('manifest'))};return r.fulfill({status:200,contentType:'text/html',body:'<h1>Fictional provider consent intercepted; no network or credentials</h1>'})}return r.abort()});
  const screen=async state=>{const file=profile+'-'+state+'.png',raw=await page.screenshot({path:path.join(out,file),animations:'disabled'});captures.push({profile,state,filename:file,source,tree,sha256:createHash('sha256').update(raw).digest('hex'),bytes:raw.length,pixelWidth:raw.readUInt32BE(16),pixelHeight:raw.readUInt32BE(20)})};
  await page.goto(base+'/');await page.getByLabel('Owner Password').fill(password);await page.getByRole('button',{name:'Sign In'}).click();await page.getByRole('heading',{name:'Command Deck',exact:true}).first().waitFor();
  await page.getByRole('button',{name:'Settings',exact:true}).click();await page.getByRole('link',{name:'GitHub Connection (Optional)'}).waitFor();await screen('settings');await page.getByRole('link',{name:'GitHub Connection (Optional)'}).click();
  await page.getByRole('heading',{name:'GitHub Connection (Optional)'}).waitFor();await page.getByText('Setup Needed',{exact:true}).waitFor();await screen('setup-needed');
  await page.getByRole('button',{name:'Connect GitHub',exact:true}).click();await page.locator('#github-connect-form').getByLabel('GitHub Account Name').fill('fixture-org');await screen('connect');
  await page.getByRole('button',{name:'Continue To GitHub'}).click();await page.getByText('Fictional provider consent intercepted; no network or credentials').waitFor();assert.ok(consent);assert.deepEqual(consent.manifest.default_permissions,{metadata:'read',contents:'read',pull_requests:'read'});assert.equal(consent.manifest.public,false);assert.equal(consent.manifest.request_oauth_on_install,false);assert.equal(consent.manifest.hook_attributes.active,false);assert.equal(new URL(consent.url).searchParams.get('state').length,43);
  // UI-only response fixture: provider/crypto/DB end-to-end proof is independent
  // in github-app-connection.test. No live GitHub or credential is used here.
  await page.route(base+'/api/github-connection',r=>r.fulfill({status:200,contentType:'application/json',body:JSON.stringify({available:true,connections:[{account:'fixture-org',type:'Organization',access:'All Repositories',status:'Connected',version:1},{account:'fixture-team',type:'Organization',access:'Selected Repositories',status:'Access Missing',version:1}],pending:[{account:'fixture-pending',type:'Organization',id:'a'.repeat(64),status:'Setup Needed'}]})}));
  await page.goto(base+'/github-connection.html');await page.getByText('Connected · All Repositories',{exact:true}).waitFor();await page.getByText('Access Missing · Selected Repositories',{exact:true}).waitFor();await page.getByRole('button',{name:'Finish Setup'}).waitFor();await screen('connected-fixture');
  // Existing App recovery is exceptional, not another provider registration.
  let imported=null;await page.route(base+'/api/github-connection/recover',async r=>{imported=JSON.parse(r.request().postData());assert.equal(r.request().method(),'POST');return r.fulfill({status:200,contentType:'application/json',body:JSON.stringify({status:'Connected'})})});
  await page.getByRole('button',{name:'Use Existing GitHub App'}).click();const recoveryForm=page.locator('#github-recover-form');await recoveryForm.getByLabel('GitHub Account Name').fill('fixture-org');await recoveryForm.getByLabel('App ID').fill('12345');await recoveryForm.getByLabel('Private Key File').setInputFiles({name:'fixture.pem',mimeType:'application/x-pem-file',buffer:Buffer.from('fictional-browser-key-not-a-real-credential')});await screen('recover-existing');await Promise.all([page.waitForResponse(r=>r.url()===base+'/api/github-connection/recover'&&r.status()===200),page.getByRole('button',{name:'Connect Existing App',exact:true}).click()]);await recoveryForm.waitFor({state:'hidden'});assert.deepEqual(imported,{account:'fixture-org',type:'Organization',appId:12345,pem:'fictional-browser-key-not-a-real-credential'});assert.equal(new URL(page.url()).origin,base);assert.ok(!(await page.locator('body').innerText()).includes('fictional-browser-key'));assert.deepEqual(errors,[]);await context.close();
  console.log('PASS',profile,'owner settings, minimal guided connection, exact read-only GitHub manifest intercepted, connected/pending UI fixture');
 }
 await writeFile(path.join(out,'capture-manifest.json'),JSON.stringify({source,tree,runId:process.env.GITHUB_RUN_ID??null,attempt:process.env.GITHUB_RUN_ATTEMPT??null,captures},null,2)+'\n');
}finally{if(browser)await browser.close();if(child.exitCode===null){child.kill('SIGTERM');await new Promise(r=>child.once('exit',r))}await rm(dir,{recursive:true,force:true})}
