import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import {spawn} from "node:child_process";
import net from "node:net";
async function launch(data,port){const p=spawn(process.execPath,["server/local.mjs","--data",data,"--port",String(port)],{stdio:["ignore","pipe","pipe"]});await new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error("startup timed out")),5000);p.once("exit",code=>{clearTimeout(t);reject(Error("server exited "+code))});p.stdout.once("data",()=>{clearTimeout(t);resolve()})});return p}
async function stop(p){await new Promise(resolve=>{p.once("exit",resolve);p.kill()})}
test("loopback API persists, rejects cross-origin/host, concurrent revisions and malformed action",async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),"wb-test-")),data=path.join(dir,"state.json");
 const listener=net.createServer();await new Promise(resolve=>listener.listen(0,"127.0.0.1",resolve));const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));let p=await launch(data,port);const base="http://127.0.0.1:"+port;
 const state=async()=>await (await fetch(base+"/api/state")).json();
 const post=(rev,text,headers={})=>fetch(base+"/api/actions",{method:"POST",headers:{"content-type":"application/json",...headers},body:JSON.stringify({revision:rev,type:"event.record",payload:{type:"fixture",summary:text}})});
 try{
  assert.equal((await state()).revision,0);
  assert.equal((await post(0,"bad",{origin:"https://evil.example"})).status,403);
  const statuses=(await Promise.all([post(0,"first"),post(0,"second")])).map(r=>r.status).sort();assert.deepEqual(statuses,[200,409]);
  assert.equal((await state()).revision,1);assert.equal((await state()).events.length,1);assert.deepEqual((await state()).captures,[]);
  assert.equal(JSON.parse(await readFile(data,"utf8")).revision,0); // frozen v1 backup
  await stop(p);p=await launch(data,port);assert.equal((await state()).revision,1);
  const forbidden=await fetch(base+"/api/actions",{method:"POST",headers:{"content-type":"text/plain"},body:"invalid"});assert.equal(forbidden.status,415);
 }finally{await stop(p);await rm(dir,{recursive:true,force:true});}
});
