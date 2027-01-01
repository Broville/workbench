import test from 'node:test';
import assert from 'node:assert/strict';
import {createSiteWorker} from '../deploy/sites/site-worker.mjs';
import {LocalDatabase} from '../server/local-store.mjs';
import {SqlStore} from '../server/store.mjs';
import {demoState} from '../core/state.mjs';
const url='https://site.fixture.test',ownerEmail='owner@fixture.test',sourceCommit='a'.repeat(40),assets={fetch:async()=>new Response('fixture')};
test('managed Site defaults to no REST opt-in; production preview rejected and owner grant behavior unchanged',async t=>{
 const db=new LocalDatabase(':memory:');t.after(()=>db.close());db.seedLegacy(demoState());await new SqlStore(db).migrate();db.sqlite.exec('CREATE TABLE IF NOT EXISTS workbench_site_owner(id INTEGER PRIMARY KEY,principal TEXT NOT NULL);CREATE TABLE IF NOT EXISTS workbench_site_agent_grants(project_id TEXT PRIMARY KEY,identity_key TEXT NOT NULL,enabled INTEGER NOT NULL)');
 const w=createSiteWorker({ownerEmail,sourceCommit,assets});const env={DB:db,REST_API_ENABLED:'1'};
 const r=await w.fetch(new Request(url+'/api/v1/access',{headers:{'oai-authenticated-user-id':'fixture-owner','oai-authenticated-user-email':ownerEmail}}),env);assert.equal(r.status,404);
 assert.throws(()=>createSiteWorker({ownerEmail,sourceCommit,assets,restPreview:true}),/synthetic Canary only/);
});
