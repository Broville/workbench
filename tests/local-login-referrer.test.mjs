import test from 'node:test';import assert from 'node:assert/strict';import {spawn} from 'node:child_process';import {mkdtemp,writeFile,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import path from 'node:path';import net from 'node:net';
test('local sign-in form retains same-origin POST without weakening strict origin or global referrer protection',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'wb-rest-login-origin-')),file=path.join(dir,'owner'),password='fictional-only-owner-password-123456789';await writeFile(file,password,{mode:0o600});const listener=net.createServer();await new Promise(r=>listener.listen(0,'127.0.0.1',r));const port=listener.address().port;await new Promise(r=>listener.close(r));const base='http://127.0.0.1:'+port;
 const child=spawn(process.execPath,['server/local.mjs','--demo','--data',path.join(dir,'state.json'),'--port',String(port)],{env:{...process.env,REST_API_ENABLED:'1',WORKBENCH_LOCAL_AUTH:'1',WORKBENCH_LOCAL_OWNER_SECRET_FILE:file},stdio:['ignore','pipe','pipe']});
 try{
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('fixture start')),5000);child.stdout.once('data',()=>{clearTimeout(timer);resolve()});child.once('exit',reject)});
  const page=await fetch(base+'/login');assert.equal(page.status,200);assert.equal(page.headers.get('referrer-policy'),'same-origin');
  const login=(origin,pw)=>fetch(base+'/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({username:'owner',password:pw}),redirect:'manual'});
  assert.equal((await login('null',password)).status,403);assert.equal((await login('https://evil.test',password)).status,403);
  const bad=await login(base,'incorrect');assert.equal(bad.status,401);assert.equal(bad.headers.get('referrer-policy'),'same-origin');
  const result=await login(base,password);assert.equal(result.status,303);const cookie=result.headers.get('set-cookie');assert.match(cookie,/^__Host-workbench-session=.*; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=86400$/);
  const state=await fetch(base+'/api/state',{headers:{cookie:cookie.split(';')[0]}});assert.equal(state.status,200);assert.equal(state.headers.get('referrer-policy'),'no-referrer');
 }finally{if(child.exitCode===null){child.kill('SIGTERM');await new Promise(r=>child.once('exit',r))}await rm(dir,{recursive:true,force:true})}
});
