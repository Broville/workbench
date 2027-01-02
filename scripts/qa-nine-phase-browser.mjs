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
const out=path.resolve(process.env.WORKBENCH_PROOF_DIR||'.tmp/nine-phase-proof');await mkdir(out,{recursive:true});
const dir=await mkdtemp(path.join(tmpdir(),'wb-nine-phase-')),data=path.join(dir,'state.json');
const sock=net.createServer();await new Promise(r=>sock.listen(0,'127.0.0.1',r));const port=sock.address().port;await new Promise(r=>sock.close(r));const base='http://127.0.0.1:'+port;
const legacy=demoState();await writeFile(data,JSON.stringify(legacy));
const store=localStore(data+'.sqlite',legacy),initial=await store.readSnapshot(),seed=applyAction(initial,{revision:initial.revision,type:'project.create',payload:{name:'Fictional Workflow Project',identity:{provider:'local',externalId:'workflow-fixture'},sourceUrl:'https://example.test/workflow'}});
assert.equal(await store.commit(initial,seed),true);store.db.close();
const child=spawn(process.execPath,['server/local.mjs','--data',data,'--port',String(port)],{stdio:['ignore','pipe','pipe']});
const git=id=>execFileSync('git',['rev-parse',id],{encoding:'utf8'}).trim(),source=git('HEAD'),tree=git('HEAD^{tree}'),captures=[];
const profiles=[['desktop',1440,1000,false,false],['tablet-landscape',1180,820,false,true],['tablet-portrait',820,1180,false,true],['phone-landscape',880,400,true,true],['phone-portrait',400,880,true,true]];
let browser;
try{
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('fixture start')),15000);child.stdout.once('data',()=>{clearTimeout(timer);resolve()});child.once('exit',reject)});
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||chromium.executablePath(),headless:true,args:['--disable-background-networking','--disable-sync']});
 for(const [profile,width,height,isMobile,hasTouch] of profiles){
  const context=await browser.newContext({viewport:{width,height},isMobile,hasTouch}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await context.route('**/*',r=>r.request().url().startsWith(base+'/')?r.continue():r.abort());
  const screen=async(state)=>{const file=profile+'-'+state+'.png',raw=await page.screenshot({path:path.join(out,file),animations:'disabled'});captures.push({profile,state,filename:file,source,tree,sha256:createHash('sha256').update(raw).digest('hex'),bytes:raw.length,pixelWidth:raw.readUInt32BE(16),pixelHeight:raw.readUInt32BE(20)})};
  await page.goto(base+'/');await page.getByRole('heading',{name:'Command Deck',exact:true}).first().waitFor();
  await page.locator('#settings-mobile').click();await page.getByRole('button',{name:'Delivery Workflow',exact:true}).click();await page.getByText('9. Cleanup And Continue',{exact:true}).waitFor();
  const layer=page.locator('#detail-layer');assert.equal(await layer.getByText('Issue Draft PM Approval',{exact:true}).count(),1);assert.equal(await layer.getByText('PM Testing Approval',{exact:true}).count(),1);await screen('workflow');await page.locator('#detail-close').click();
  await page.locator('#request-issue-global').click();const dlg=page.locator('#dialog');const state=()=>page.request.get(base+'/api/state').then(r=>r.json());const before=await state(),project=before.projects.find(p=>p.identity&&!p.queueControl?.activeIssueId)||before.projects.find(p=>p.identity);assert.ok(project);
  await dlg.getByLabel('Project',{exact:true}).selectOption(project.id);const text='Fictional request for '+profile;await dlg.getByLabel('Request',{exact:true}).fill(text);await screen('request-issue');assert.equal(await dlg.getByRole('button',{name:'Save Agreement',exact:true}).count(),0);await dlg.getByRole('button',{name:'Prepare Draft',exact:true}).click();await dlg.waitFor({state:'hidden'});
  const requested=await state(),record=requested.intakes.find(i=>i.input.text===text);assert.ok(record);assert.equal(requested.issues.length,before.issues.length+1);assert.ok(requested.issues.some(i=>i.requestId===record.id&&i.status==='draft'&&!i.external));
  // Pre-existing source agreements still refine through Issue Library, rather
  // than reappearing as independent user Notes or a new ideation surface.
  const priorText='Fictional retained agreement for '+profile,priorSource='legacy-agreement-'+profile;
  const legacyAgreement=await page.request.post(base+'/api/actions',{data:{revision:requested.revision,type:'intake.agree',payload:{projectId:project.id,channel:'workbench',sourceId:priorSource,text:priorText,artifactIds:[]}}});assert.equal(legacyAgreement.status(),200);
  const agreed=await state(),prior=agreed.intakes.find(i=>i.input.text===priorText);assert.equal(prior.agreement.status,'agreed');
  await page.goto(base+'/#issues');await page.getByLabel('Issue Project',{exact:true}).selectOption(project.id);
  await page.locator('article').filter({hasText:priorText}).getByRole('button',{name:'Refine And Draft',exact:true}).click();await dlg.getByRole('button',{name:'Prepare Draft',exact:true}).waitFor();await screen('retained-agreement-refine');await dlg.getByRole('button',{name:'Prepare Draft',exact:true}).click();await dlg.waitFor({state:'hidden'});
  const refined=await state();assert.equal(refined.intakes.find(i=>i.id===prior.id).agreement.status,'refined');assert.ok(refined.issues.some(i=>i.requestId===prior.id&&!i.external));assert.deepEqual(errors,[]);await context.close();console.log('PASS',profile,'nine phases, two gates, direct immutable request and retained agreement refinement');
 }
 await writeFile(path.join(out,'capture-manifest.json'),JSON.stringify({source,tree,runId:process.env.GITHUB_RUN_ID??null,attempt:process.env.GITHUB_RUN_ATTEMPT??null,captures},null,2)+'\n');
}finally{if(browser)await browser.close();if(child.exitCode===null){child.kill('SIGTERM');await new Promise(r=>child.once('exit',r))}await rm(dir,{recursive:true,force:true})}
