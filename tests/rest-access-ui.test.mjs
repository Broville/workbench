import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {LocalDatabase} from '../server/local-store.mjs';
import {SqlStore} from '../server/store.mjs';
import {demoState} from '../core/state.mjs';
import {createWorker} from '../server/worker.mjs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('owner settings exposes opt-in API Access through a real accessible page without persisting raw keys',()=>{
 const app=read('web/app.js');assert.match(app,/restAccess\?\.enabled/);assert.match(app,/API Access/);
 const html=read('web/api-access.html'),js=read('web/api-access.js');assert.match(html,/API Access/);assert.match(html,/Personal API Key/);assert.match(html,/Service Account/);assert.match(html,/No Expiration/);assert.match(js,/required=\!never.checked/);assert.match(html,/role="status"/);
 assert.match(js,/\/api\/v1\/access/);assert.match(js,/\/rotate/);assert.match(js,/\/revoke/);assert.match(js,/textContent\s*=\s*body\.token/);assert.doesNotMatch(js,/localStorage|sessionStorage|console\.|innerHTML|location\.hash/);
});
test('OpenAPI endpoint inventory, two provider modes, scoped machine authorization and human-only policy documented',()=>{
 const d=JSON.parse(read('docs/openapi.json'));assert.match(d.openapi,/^3\./);
 for(const route of ['/api/v1/access','/api/v1/access/credentials','/api/v1/access/credentials/{credentialId}/rotate','/api/v1/access/credentials/{credentialId}/revoke','/api/v1/projects','/api/v1/projects/{projectId}/issues','/api/v1/projects/{projectId}/queues','/api/v1/projects/{projectId}/workstreams','/api/v1/projects/{projectId}/reviews','/api/v1/projects/{projectId}/notes','/api/v1/projects/{projectId}/attachments','/api/v1/projects/{projectId}/activity','/api/v1/projects/{projectId}/settings','/api/v1/projects/{projectId}/reports'])assert.ok(d.paths[route],route);
 const docs=read('docs/rest-api.md');for(const term of ['Cloudflare Access','local sign-in','human-only','Idempotency-Key','If-Match','REST_API_ENABLED','rollback','401','403','409','429','attachment','revocation'])assert.ok(docs.includes(term),term);
});
test('owner state advertises API management only when enabled; prior machine and human endpoints remain separate',async t=>{
 const db=new LocalDatabase(':memory:');t.after(()=>db.close());db.seedLegacy(demoState());await new SqlStore(db).migrate();
 const worker=createWorker({verify:async req=>req.headers.get('fictional-human')==='yes',reporter:async()=>null,decisionReader:async()=>null});
 const access=(on,pathname='/api/state',human=true)=>worker.fetch(new Request('https://fixture.test'+pathname,{headers:human?{'fictional-human':'yes'}:{}}),{DB:db,...on?{REST_API_ENABLED:'1'}:{}});
 let r=await access(false);assert.equal(r.status,200);assert.ok(!(await r.json()).restAccess?.enabled);
 r=await access(true);assert.equal(r.status,200);assert.deepEqual((await r.json()).restAccess,{enabled:true,provider:'cloudflare'});
 r=await access(false,'/api/v1/access');assert.equal(r.status,404);r=await access(true,'/api/v1/access',false);assert.equal(r.status,403);
});
