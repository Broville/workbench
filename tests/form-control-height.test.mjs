import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const css=readFileSync(new URL('../web/styles.css',import.meta.url),'utf8').replace(/\/\*[\s\S]*?\*\//g,'');
const rules=[...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([,selector,body])=>({selectors:selector.trim().split(',').map(x=>x.trim()),declarations:Object.fromEntries(body.split(';').filter(x=>x.includes(':')).map(x=>{const k=x.indexOf(':');return [x.slice(0,k).trim(),x.slice(k+1).trim()]}))}));
const selectors=['input:not([type])','input[type=text]','input[type=search]','input[type=email]','input[type=url]','input[type=number]','input[type=password]','input[type=tel]','input[type=date]','input[type=time]','input[type=datetime-local]','select'];
const singleRule=()=>rules.find(r=>r.selectors.includes('input[type=search]')&&r.selectors.includes('select'));
test('single-line form inputs and selects share the restored accessible compact design token',()=>{
 const r=singleRule();assert.ok(r,'Shared single-line form rule is missing');for(const s of selectors)assert.ok(r.selectors.includes(s),s);
 assert.equal(r.declarations['min-height'],'44px');assert.equal(r.declarations['font-size'],'1rem');assert.equal(r.declarations['line-height'],'1.2');assert.equal(r.declarations.padding,'12px 13px');assert.equal(r.declarations['max-width'],'100%');assert.equal(r.declarations.resize,undefined);
});
test('the multiline height and resizing declarations apply only to textareas',()=>{
 const resize=rules.filter(r=>r.declarations.resize==='vertical'&&r.declarations['min-height']==='108px');
 assert.ok(resize.length);for(const r of resize)assert.ok(r.selectors.every(s=>s==='.field textarea'),'Multiline size must not inflate input or select: '+r.selectors.join(','));
});
test('normalization neither sizes special inputs as text controls nor removes focus affordance',()=>{
 const r=singleRule();assert.ok(r);for(const s of r.selectors)assert.ok(!/checkbox|radio|range|file|hidden/.test(s));assert.ok(!r.selectors.includes('.field input'));
 const focus=rules.find(r=>r.selectors.includes('input:focus-visible')&&r.selectors.includes('select:focus-visible'));assert.equal(focus?.declarations.outline,'2px solid var(--accent)');assert.equal(focus.declarations['outline-offset'],'3px');
});
