import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8'),app=read('web/app.js'),html=read('web/index.html'),css=read('web/styles.css'),native=read('mac/Sources/Views.swift');
test('actual connection renderer leaves no healthy header placeholder and restores unavailable status',()=>{
 const fn=app.match(/^function connection\(\)\{[^\n]+\}/m)?.[0];assert.ok(fn);
 const el={hidden:false,className:'',lastElementChild:{textContent:''}},context=vm.createContext({online:true,problem:'',$:id=>{assert.equal(id,'connection-status');return el}});
 vm.runInContext(fn+';connection()',context);assert.equal(el.hidden,true);assert.equal(el.className,'connection online');
 context.online=false;context.problem='Workspace service unavailable';vm.runInContext('connection()',context);assert.equal(el.hidden,false);assert.equal(el.className,'connection offline');assert.equal(el.lastElementChild.textContent,'Disconnected');
 context.problem='';vm.runInContext('connection()',context);assert.equal(el.hidden,false);assert.equal(el.lastElementChild.textContent,'Connecting…');
 context.online=true;vm.runInContext('connection()',context);assert.equal(el.hidden,true);
});
test('responsive CSS explicitly collapses hidden indicator and exposes accessible failure status',()=>{assert.match(css,/#connection-status\[hidden\]\s*\{[^}]*display\s*:\s*none/);assert.match(html,/<span id="connection-status"[^>]*role="status"/);assert.match(html,/<span class="indicator" aria-hidden="true"/);assert.match(app,/Showing the last loaded state\. Changes are not queued\. Reconnecting automatically\./);assert.match(app,/Workbench is unavailable\./);assert.match(app,/setInterval\([\s\S]*?},8000\)/);assert.match(app,/addEventListener\('online'/);assert.match(app,/button\('Retry',\(\)=>load\(\)/)});
test('native header suppresses healthy badge without changing recovery or footer sync behavior',()=>{const header=native.split('var header:some View{')[1].split('var footer:some View{')[0];assert.match(header,/else if m\.link != \.connected\s*\{Badge/);assert.match(header,/if m\.link == \.failed \{ButtonP\(title:"Try Again"/);assert.match(native,/var footer:some View\{[\s\S]*?m\.message/);assert.match(native,/Timer\.publish\(every:8/)});
