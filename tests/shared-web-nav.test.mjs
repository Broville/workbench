import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const html=read('web/index.html'),css=read('web/styles.css'),app=read('web/app.js');
test('one shared accessible nav and header; desktop sidebar is removed from DOM',()=>{
 const nav=[...html.matchAll(/<nav\b[^>]*aria-label="Main navigation"[^>]*>/g)];
 assert.equal(nav.length,1,'one semantic main navigation must exist at every viewport');
 assert.match(nav[0][0],/id="mobile-nav"/);
 assert.doesNotMatch(html,/<aside\b[^>]*class="sidebar"/);
 assert.match(html,/id="request-issue-global"[^>]*aria-label="Request Issue"/);
 for(const id of ['manager-entry-mobile','request-issue-global','settings-mobile','connection-status'])assert.equal((html.match(new RegExp('id="'+id+'"','g'))||[]).length,1,id);
 assert.doesNotMatch(html,/id="(?:desktop-nav|manager-entry-desktop|settings-desktop|sidebar-connection|accent)"/);
});
test('shared layout uses available width and fixed safe-area bottom navigation outside media-only mode',()=>{
 assert.doesNotMatch(css,/\.shell\s*\{[^}]*grid-template-columns/);
 assert.doesNotMatch(css,/\.sidebar\s*\{/);
 assert.match(css,/\.shell\s*\{[^}]*display:block/);
 assert.match(css,/\.mobile-nav\s*\{[^}]*position:fixed[^}]*bottom:0[^}]*safe-area-inset-bottom/);
 assert.match(css,/main\s*\{[^}]*max-width:none[^}]*padding-bottom:[^}]*safe-area-inset-bottom/);
 assert.match(css,/body\.manager-mode #mobile-nav\s*\{[^}]*repeat\(5,minmax\(0,1fr\)\)/);
});
test('single nav rendering and common accessible controls preserve routes, Manager, accent and in-place detail',()=>{
 assert.doesNotMatch(app,/desktop-nav|manager-entry-desktop|settings-desktop|sidebar-connection|\$\('accent'\)/);
 assert.match(app,/\$\('mobile-nav'\)/);
 assert.match(app,/navigationGlyph/);assert.match(app,/routeHref\(r\.id\)/);assert.match(app,/aria-current/);
 assert.match(app,/managerSection===key/);
 assert.match(app,/\$\('manager-entry-mobile'\)\.addEventListener/);
 assert.match(app,/\$\('settings-mobile'\)\.addEventListener/);
 assert.match(app,/field\('Accent'/);assert.match(app,/localStorage\.setItem\('workbench-accent'/);
 assert.match(app,/window\.addEventListener\('hashchange'/);
 assert.match(app,/detailOrigin/);
});
test('real five-profile browser contract plus exact 780px boundary and Manager coverage are wired into existing hosted verification',()=>{
 const file=new URL('../scripts/qa-shared-bottom-nav-browser.mjs',import.meta.url);
 assert.ok(existsSync(file),'dedicated actual browser script required');
 const script=readFileSync(file,'utf8'),workflow=read('.github/workflows/verify.yml');
 for(const profile of ['desktop','tablet-landscape','tablet-portrait','phone-landscape','phone-portrait'])assert.ok(script.includes(profile),profile);
 for(const width of [779,780,781])assert.ok(script.includes(String(width)),'transition '+width);
 assert.match(script,/Manager/);assert.match(script,/aria-current/);assert.match(script,/screenshot/);assert.match(workflow,/node scripts\/verify-browser-suites\.mjs \|\| failed=1/);assert.match(readFileSync(new URL("../scripts/verify-browser-suites.mjs",import.meta.url),"utf8"),/qa-shared-bottom-nav-browser/);
});
