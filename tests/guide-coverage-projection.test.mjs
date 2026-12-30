import test from 'node:test';
import assert from 'node:assert/strict';
import {observeGuide,guideLinkProjection} from '../core/guide-link.mjs';
const now='2026-12-30T19:14:00.000Z',prior='2026-12-30T19:10:00.000Z',guide='https://guide.example.test',base={identity:{provider:'github',externalId:'1'},sourceUrl:'https://github.com/example/project'};
const coverage=(environment,source,status='current')=>({environment,release:'Exact '+source,source,status,evidenceUrl:guide});
function project(){return {...base,guideLink:{revision:1,known:{...base,url:guide,observedAt:prior},observation:{...base,url:guide,status:'exists',access:'owner_verified',observedAt:prior,reason:'Independent exact prior verification',evidenceUrl:guide,coverage:[coverage('Production','old-prod'),coverage('Canary','old-canary'),coverage('Merged Main','old-historical','historical')]}}}}
function report(p,records){return observeGuide(p,{type:'guide.link',reportId:'fresh-partial',projectId:'p',expectedRevision:1,observedAt:now,record:{...base,status:'exists',url:guide,access:'owner_verified',reason:'Independently observed exact scoped environment',evidenceUrl:guide,coverage:records}},now)}
test('updated Canary preserves independently verified current Production and previous historical release',()=>{
 const p=project();report(p,[coverage('Canary','new-canary')]);const records=guideLinkProjection(p,now).coverage;
 assert.ok(records.some(x=>x.environment==='Production'&&x.source==='old-prod'&&x.status==='current'),'valid Production remains current when refreshed Canary is the only reported environment');
 assert.ok(records.some(x=>x.environment==='Canary'&&x.source==='new-canary'&&x.status==='current'));
 assert.ok(records.some(x=>x.environment==='Canary'&&x.source==='old-canary'&&x.status==='historical'));
 assert.ok(records.some(x=>x.source==='old-historical'&&x.status==='historical'));
});
test('unverified Canary cannot leave superseded old Canary current but does not invalidate Production',()=>{
 const p=project();report(p,[coverage('Canary (QA)','unavailable-canary','unverified')]);const records=guideLinkProjection(p,now).coverage;
 assert.ok(records.some(x=>x.environment==='Production'&&x.status==='current'));
 assert.ok(!records.some(x=>x.source==='old-canary'&&x.status==='current'));
 assert.ok(records.some(x=>x.source==='unavailable-canary'&&x.status==='unverified'));
});
test('expired independent Production evidence is retained only as historical rather than renewed by Canary',()=>{
 const p=project();p.guideLink.observation.observedAt='2026-12-28T19:00:00.000Z';report(p,[coverage('Canary','new-canary')]);const records=guideLinkProjection(p,now).coverage;
 assert.ok(records.some(x=>x.environment==='Production'&&x.status==='historical'));
 assert.ok(!records.some(x=>x.environment==='Production'&&x.status==='current'));
});
test('equivalent canonical HTTPS root slash keeps existing Guide identity; changed path or query still conflicts',()=>{
 const make=(url,expectedRevision=1)=>({type:'guide.link',reportId:'canonical-url-'+expectedRevision,projectId:'p',expectedRevision,observedAt:now,record:{...base,status:'exists',url,access:'owner_verified',reason:'Verified exact equivalent URL spelling',evidenceUrl:guide,coverage:[coverage('Canary','new-canary')]}});
 const p=project();observeGuide(p,make(guide+'/'),now);assert.equal(p.guideLink.revision,2);
 assert.ok(guideLinkProjection(p,now).coverage.some(x=>x.source==='old-prod'&&x.status==='current'));
 for(const wrong of [guide+'/other',guide+'/?release=changed','https://other.example.test','https://owner@guide.example.test/'])assert.throws(()=>observeGuide(p,make(wrong,2),now),/canonical Guide URL|Verified canonical URL/);
});
