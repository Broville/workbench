import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {seedWorkshopFixture} from './workshop-fixture.mjs';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
const profiles=[['desktop',1440,1000],['tablet-landscape',1180,820],['tablet-portrait',820,1180],['phone-landscape',880,400],['phone',400,880]];
try{for(const [name,width,height] of profiles)for(const configured of [false,true]){
 const dir=await mkdtemp(path.join(tmpdir(),'wb-workshop-mode-fictional-')),data=path.join(dir,'state.json'),fixture=await seedWorkshopFixture(data),sock=net.createServer();
 await new Promise(r=>sock.listen(0,'127.0.0.1',r));const port=sock.address().port;await new Promise(r=>sock.close(r));
 const adapter=path.join(dir,'controlled-provider.mjs');
 // This is the real local adapter and persistent reducer, with a controlled
 // synthetic transport at the fixed official provider boundary. No cloud call.
 await writeFile(adapter,`const original=globalThis.fetch;globalThis.fetch=async(url,init)=>{if(String(url)!=='https://ollama.com/api/chat')throw Error('Unexpected external fetch');const request=JSON.parse(init.body);if(new Headers(init.headers).get('authorization')!=='Bearer fictional-browser-key'||request.model!=='fictional-browser-model'||request.stream!==true||!request.messages.every(m=>Object.keys(m).sort().join(',')==='content,role'))throw Error('Unexpected controlled request');const prompt=request.messages.at(-1).content,interrupt=prompt.includes('interrupt'),encoder=new TextEncoder(),packet=(content,done)=>encoder.encode(JSON.stringify({model:request.model,message:{role:'assistant',content},done,...done?{done_reason:'stop'}:{}})+'\\n');return new Response(new ReadableStream({start(c){c.enqueue(packet('Actual controlled partial ',false));let timer;if(!interrupt)timer=setTimeout(()=>{try{c.enqueue(packet('reply.',true));c.close()}catch{}},1200);init.signal.addEventListener('abort',()=>{clearTimeout(timer);try{c.error(new DOMException('cancelled','AbortError'))}catch{}},{once:true})}}),{headers:{'content-type':'application/x-ndjson'}})};`);
 const env={...process.env};delete env.WORKSHOP_OLLAMA_API_KEY;delete env.WORKSHOP_OLLAMA_MODEL;if(configured){env.WORKSHOP_OLLAMA_API_KEY='fictional-browser-key';env.WORKSHOP_OLLAMA_MODEL='fictional-browser-model'}
 const child=spawn(process.execPath,['--import',adapter,'server/local.mjs','--data',data,'--port',String(port)],{env,stdio:['ignore','pipe','pipe']});
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('server startup timeout')),5000);child.once('exit',c=>reject(Error('server '+c)));child.stdout.once('data',()=>{clearTimeout(timer);resolve()})});
 const page=await browser.newPage({viewport:{width,height},isMobile:name.startsWith('phone'),hasTouch:name!=='desktop'});page.setDefaultTimeout(6500);const errors=[];page.on('pageerror',e=>errors.push(e.message));const base='http://127.0.0.1:'+port,dialog=page.locator('#dialog'),detail=page.locator('#detail-layer'),state=async()=>await(await page.request.get(base+'/api/state')).json();const close=async()=>{await detail.getByRole('button',{name:'Close',exact:true}).click();await detail.waitFor({state:'hidden'})};
 try{
  const before=await state();
  await page.goto(base+'/#workshops');await page.getByRole('heading',{name:'Activity',exact:true}).waitFor();
  assert.equal(await page.locator('nav a[href="#workshops"]').count(),0);
  await page.locator('#settings-mobile:visible').first().click();await detail.getByRole('heading',{name:'Settings',exact:true}).waitFor();
  assert.equal(await detail.getByRole('heading',{name:'Workshop Provider',exact:true}).count(),0);
  assert.equal(await detail.getByText(/Ollama Cloud Configured|Live Provider/).count(),0);await close();
  await page.goto(base+'/#workshops/fixture-chat-one');await detail.getByRole('heading',{name:'Historical Workshop',exact:true}).waitFor();
  assert.equal(await detail.getByLabel('Message',{exact:true}).count(),0);
  assert.equal(await detail.getByRole('button',{name:'Send Message',exact:true}).count(),0);
  assert.equal(await detail.getByRole('button',{name:'Generate Issues',exact:true}).count(),0);
  assert.equal(await detail.getByRole('button',{name:'Stop Live Reply',exact:true}).count(),0);
  const oldLive=await page.request.post(base+'/api/workshop/live',{data:{projectId:fixture.projectId,sessionId:'fixture-chat-one',expectedRevision:1,requestId:'blocked',messageId:'blocked'}});
  assert.ok([400,403,404,405,410].includes(oldLive.status()),'removed Live route must fail closed');
  assert.equal((await state()).revision,before.revision);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert.deepEqual(errors,[]);console.log(name,configured?'old provider configured':'old provider unconfigured','PASS: no active Workshop or provider controls/write routes');
 }finally{await page.close();child.kill();await new Promise(r=>child.once('exit',r));await rm(dir,{recursive:true,force:true});}
}}finally{await browser.close();}
