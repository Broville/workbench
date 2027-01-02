import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('owner credential creation presents exactly two exclusive presets, explicit service expiration, and preserves legacy visibility',()=>{
 const js=read('web/api-access.js');
 assert.match(js,/type:'radio',name:'preset'/);
 assert.match(js,/Read Only/); assert.match(js,/Full Agent Access/);
 assert.match(js,/No Expiration/); assert.match(js,/noExpiration:true/);
 assert.match(js,/Legacy/); assert.match(js,/original access/i);
 assert.doesNotMatch(js,/grid\(view\.(projects|scopes)/);
 assert.doesNotMatch(js,/localStorage|sessionStorage|console\.|innerHTML/);
});
test('published REST contract documents full guarded operations, two human gates, and unchanged legacy grants',()=>{
 const doc=JSON.parse(read('docs/openapi.json'));
 for(const route of ['/api/v1/skill-version','/api/v1/projects/{projectId}/workflow','/api/v1/projects/{projectId}/workflow/active','/api/v1/projects/{projectId}/workflow/changes','/api/v1/projects/{projectId}/workflow/records/{kind}/{recordId}','/api/v1/projects/{projectId}/workflow/intakes','/api/v1/projects/{projectId}/workflow/reports','/api/v1/projects/{projectId}/attachments/sets/{setId}','/api/v1/projects/{projectId}/attachments/abandon'])assert.ok(doc.paths[route],route);
 const advisory=doc.paths['/api/v1/skill-version'].get.responses['200'].content['application/json'].schema.properties;assert.equal(advisory.versionKind.const,'pinned-supported-release');assert.equal(advisory.latestVersion.type,'null');assert.equal(advisory.latestCompatibleMustBeIndependentlyResolved.const,true);
 const md=read('docs/rest-api.md');
 for(const phrase of ['Read Only','Full Agent Access','Legacy','Issue Draft','PM Testing','No Expiration','Idempotency-Key','If-Match','coordination'])assert.ok(md.includes(phrase),phrase);
});
