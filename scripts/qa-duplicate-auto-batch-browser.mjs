// Five responsive profiles against disposable local fictional GitHub evidence.
// No public/provider write, live data, or GH104 navigation redesign.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {localStore} from '../server/local-store.mjs';
import {demoState,applyAction} from '../core/state.mjs';
import {applyReport} from '../core/report.mjs';
import {duplicateFixtureReport} from '../tests/fixtures/duplicate-qualified.mjs';
const out=path.resolve(process.env.WORKBENCH_PROOF_DIR||'.tmp/duplicate-auto-batch');
await mkdir(out,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||chromium.executablePath(),headless:true,args:['--no-sandbox']});
const now=new Date().toISOString(),repo='https://github.com/example/atlas',pid='atlas',repositoryId='123456';
let s=demoState();const p=s.projects.find(x=>x.id===pid);p.identity={provider:'github',externalId:repositoryId};p.sourceUrl=repo;
const act=(type,payload)=>{s=applyAction(s,{revision:s.revision,type,payload},{now})};
act('intake.request',{projectId:pid,channel:'chat',sourceId:'dup-provisional',text:'Fictional new renderer control'});
act('intake.request',{projectId:pid,channel:'chat',sourceId:'dup-match',text:'Fictional already tracked renderer'});
const pending=s.issues.find(i=>i.requestId==='chat:dup-provisional'),match=s.issues.find(i=>i.requestId==='chat:dup-match');
const report=duplicateFixtureReport(match,'draft',now,'browser-match'),grant={id:'fictional-browser',label:'Fictional Browser',projects:[pid],types:['issue.duplicate_check','issue.auto_batch'],workstreams:[]};
report.record.outcome='match';report.record.coverage.issuesExamined=1;
report.record.candidates=[{externalId:'34567',number:42,title:'Existing fictional renderer',url:repo+'/issues/42',state:'open',relation:'duplicate',bodyDigest:'a'.repeat(64),reason:'Same acceptance and outcome'}];
s=(await applyReport(s,report,grant,{now})).state;
const q=()=>s.projects.find(x=>x.id===pid).queueControl;
act('queue.settings',{projectId:pid,queueRevision:q().revision,autoImplementation:false,autoOrder:false,autoBatch:true});
for(const [n,title] of [[51,'Fictional compatible renderer layout'],[52,'Fictional compatible renderer accessibility']]){
 const id='fictional-auto-'+n,body='Distinct approved synthetic scope '+n,target={identity:{provider:'github',externalId:repositoryId},sourceUrl:repo};
 s.issues.push({id,projectId:pid,requestId:'fictional:'+n,target,title,body,draftRevision:1,approval:{authority:'authenticated-instance-owner',draftRevision:1,title,body,target,approvedAt:now},status:'open',queued:true,position:n-50,external:{provider:'github',repositoryId,externalId:String(90000+n),number:n,url:repo+'/issues/'+n,state:'open',receipt:{observedAt:now,evidenceUrl:repo+'/issues/'+n,source:'scoped-provider-adapter'}},createdAt:now,updatedAt:now});
}
const sourceCommit='c'.repeat(40), sourceTree='d'.repeat(40);
const members=[51,52].map(n=>({issueId:'fictional-auto-'+n,draftRevision:1,providerIssueId:String(90000+n),paths:['src/renderer-'+n+'.mjs'],resources:[],dependsOn:n===52?['fictional-auto-51']:[],acceptance:'Fictional separate acceptance '+n,evidenceUrl:repo+'/issues/'+n}));
s=(await applyReport(s,{type:'issue.auto_batch',projectId:pid,reportId:'browser-auto-plan',observedAt:now,queueRevision:q().revision,source:{repositoryId,commit:sourceCommit,tree:sourceTree,evidenceUrl:repo+'/commit/'+sourceCommit},members,excluded:[],reason:'Fictional compatible renderer improvements, sequenced safely',releasePath:'Same fictional release path',integratedTests:['node --test fictional-renderer.test.mjs']},grant,{now})).state;
assert.equal(q().activeIssueId,null);
try{
 for(const [name,width,height] of [['desktop',1440,1000],['tablet-landscape',1180,820],['tablet-portrait',820,1180],['phone-landscape',880,400],['phone',400,880]]){
  const dir=await mkdtemp(path.join(tmpdir(),'wb-dup-auto-')),file=path.join(dir,'state.json'),legacy=demoState();
  await writeFile(file,JSON.stringify(legacy));
  const store=localStore(file+'.sqlite',legacy),before=await store.readSnapshot(),next=structuredClone(s);next.revision=before.revision+1;assert.equal(await store.commit(before,next),true);store.db.close();
  const sock=net.createServer();await new Promise(r=>sock.listen(0,'127.0.0.1',r));const port=sock.address().port;await new Promise(r=>sock.close(r));
  const child=spawn(process.execPath,['server/local.mjs','--data',file,'--port',String(port)],{stdio:['ignore','pipe','pipe']});
  await new Promise((r,j)=>{const t=setTimeout(()=>j(Error('fixture startup')),10000);child.stdout.once('data',()=>{clearTimeout(t);r()});child.stderr.on('data',v=>process.stderr.write(v));child.once('exit',c=>j(Error('Fixture exit '+c)))});
  const page=await browser.newPage({viewport:{width,height},isMobile:name.startsWith('phone'),hasTouch:name!=='desktop'}),errors=[];page.on('pageerror',e=>errors.push(e.message));
  const base='http://127.0.0.1:'+port,gear=page.locator('#settings-desktop:visible,#settings-mobile:visible').first(),layer=page.locator('#detail-layer');
  try{
   await page.goto(base+'/#issues');await page.getByRole('heading',{name:'Issue Library',exact:true}).waitFor();await page.getByLabel('Issue Project',{exact:true}).selectOption(pid);
   await page.getByText('Repository duplicate check required before draft review.',{exact:true}).waitFor();
   const linked=page.getByRole('link',{name:'#42 · Existing fictional renderer',exact:true});await linked.waitFor();assert.equal(await linked.getAttribute('href'),repo+'/issues/42');
   assert.equal(await page.getByRole('button',{name:'Approve Draft',exact:true}).count(),0);
   await page.getByRole('heading',{name:'Planned Batch · 2 Issues',exact:true}).waitFor();
   await page.getByText('Auto-Batch Evidence',{exact:true}).click();await page.getByText('Same fictional release path',{exact:true}).waitFor();
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await page.screenshot({path:path.join(out,name+'-duplicate-plan.png')});
   await gear.click();await layer.getByRole('combobox',{name:'Project',exact:true}).selectOption(pid);await layer.getByRole('button',{name:'Queue Settings',exact:true}).click();
   const dlg=page.locator('#dialog');assert.equal(await dlg.getByLabel('Auto-Batch',{exact:true}).isChecked(),true);
   await page.screenshot({path:path.join(out,name+'-auto-settings.png')});await dlg.getByLabel('Auto-Batch',{exact:true}).uncheck();await dlg.getByRole('button',{name:'Save Settings',exact:true}).click();await dlg.waitFor({state:'hidden'});
   const state=await page.request.get(base+'/api/state').then(r=>r.json()),project=state.projects.find(p=>p.id===pid);
   assert.equal(project.queueControl.autoBatch,false);assert.equal(project.queueControl.autoImplementation,false);assert.equal(project.queueControl.activeIssueId,null);assert.equal(project.queueControl.plannedBatches.length,1);
   assert.equal(state.issues.find(i=>i.id===pending.id).status,'duplicate_pending');assert.equal(state.issues.find(i=>i.id===match.id).status,'duplicate_match');assert.deepEqual(errors,[]);
   console.log(name+' PASS duplicate preflight, matching issue link, exact planned batch evidence and independent Auto-Batch toggle');
  }finally{await page.close();if(child.exitCode===null){child.kill();await new Promise(r=>child.once('exit',r))}await rm(dir,{recursive:true,force:true})}
 }
}finally{await browser.close()}
