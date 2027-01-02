import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const f=await import('../web/delivery-workflow.mjs').catch(e=>{if(e.code==='ERR_MODULE_NOT_FOUND'&&e.message.includes('delivery-workflow.mjs'))return null;throw e});
const titles=['Ideation','Refine And Draft','Create And Queue','Plan And Implement','Verify And Qualify','Production Release','Verify Release','Close Issue','Cleanup And Continue'];
test('approved nine phases and exactly two explicit approval gates; capability-gated universal UX learning',()=>{
 assert.ok(f?.deliveryPhases);assert.deepEqual(f.deliveryPhases.map(x=>x.title),titles);assert.deepEqual(f.deliveryPhases.filter(x=>x.gate).map(x=>x.gate),['Issue Draft PM Approval','PM Testing Approval']);assert.match(f.deliveryPhases[3].detail,/universal UX/i);assert.match(f.deliveryPhases[4].detail,/universal lessons|UX feedback/i);assert.match(f.deliveryPhases[4].detail,/disabled|not automatic/i);
});
test('current pre-production environment shows Staging; historical and explicit true Canary rollout names preserved',()=>{
 assert.ok(f?.currentEnvironmentLabel);assert.equal(f.currentEnvironmentLabel('Canary',{current:true}), 'Staging');assert.equal(f.currentEnvironmentLabel('Canary',{current:false}), 'Canary');assert.equal(f.currentEnvironmentLabel('Canary',{current:true,productionRollout:true}), 'Canary');assert.equal(f.currentEnvironmentLabel('Production',{current:true}),'Production');
 assert.equal(f.releaseDisplayLabel({environment:'Canary',label:'Canary · 1.0.0'},true),'Staging · 1.0.0');assert.equal(f.releaseDisplayLabel({environment:'Canary',label:'Canary · 1.0.0'},false),'Canary · 1.0.0');
});
test('web exposes concise Delivery Workflow and direct immutable Request Issue and retained agreement refinement, preserves route and old history',()=>{
 const app=read('web/app.js'),guide=read('web/field-guide/guide.js');assert.match(app,/button\(['"]Delivery Workflow['"]/);assert.match(app,/intake\.request/);assert.doesNotMatch(app,/Save Agreement/);assert.match(app,/Agreed Requests Awaiting Draft|Refine And Draft/);assert.match(app,/request-issue-global/);assert.match(app,/Open App \/ Staging/);assert.doesNotMatch(app,/Retire Selected Root/);assert.match(guide,/releaseDisplayLabel/);assert.match(guide,/legacySets\)addOption\(legacySelect,s\.id,s\.label\)/);
 assert.match(app,/data-canary/); // legacy provisioning selector remains stable
});
test('native presents same workflow and direct immutable Request Issue, current Staging label and existing historical routes',()=>{
 const view=read('mac/Sources/Views.swift'),issues=read('mac/Sources/Issues.swift'),guide=read('mac/Sources/FieldGuide.swift'),review=read('mac/Sources/StructuredReview.swift');
 assert.match(view,/Delivery Workflow/);for(const title of titles)assert.ok(view.includes(title),title);assert.match(view,/PM Testing Approval/);assert.doesNotMatch(issues,/Save Agreement/);assert.match(issues,/intake\.request/);assert.match(issues,/Refine And Draft/);assert.match(view,/Request Issue/);assert.doesNotMatch(issues,/Retire Selected Root/);assert.match(review,/App \/ Staging/);assert.match(guide,/currentEnvironmentLabel/);assert.match(guide,/pr\.archives/);
});
test('operational docs explain actual provider CAS, no new gate, current Staging with historical config preserved, actual cleanup safety',()=>{
 const d=read('docs/delivery.md'),c=read('docs/canary.md');for(const t of titles)assert.ok(d.includes(t),t);assert.match(d,/workbench-coordination\/v1/);assert.match(d,/non-force|fast-forward/);assert.match(d,/no (additional|separate|third) (release |owner )?approval|no extra approval/i);assert.match(d,/read-only|read credential/i);assert.match(d,/cleanup|own merged branch/i);assert.match(c,/# Disposable Workbench Staging/);assert.match(c,/`canary: \{/); 
});
