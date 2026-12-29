import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const source=p=>readFileSync(new URL(p,import.meta.url),"utf8");
test("owner web and native Settings omit reconciliation configuration, retain actual evidence projections",()=>{
 const web=source("../web/app.js"),native=source("../mac/Sources/Views.swift");
 for(const ui of [web,native]){
  assert.doesNotMatch(ui,/Evidence Settings|Evidence Reconciliation|adapter\.configure|Deployment Evidence Environments|Interval Minutes/);
  assert.doesNotMatch(ui,/Configure Field Guide|Expected Current Environments|guide\.configure/);
  assert.match(ui,/Development Field Guide/);
  assert.match(ui,/Queue Settings/);
  assert.match(ui,/Agent Access/);
  assert.match(ui,/reconciliation/);
 }
 assert.match(web,/Matching Source Evidence/);
 const contract=source("../core/reconciliation.mjs");
 assert.match(contract,/adapter\.configure/);
 assert.match(contract,/adapter\.observe/);
 assert.match(contract,/Stale observation/);
 assert.match(contract,/Evidence does not match independently retained source receipt/);
});

 test("Guide release status is separately labeled from environment coverage",()=>{const guide=source("../web/field-guide/guide.js");assert.match(guide,/archiveStatus\.id="archive-status"/);assert.match(guide,/archiveContext\.replaceChildren\(archiveStatus\)/);assert.match(guide,/Object\.entries\(projection\.availability/);});
