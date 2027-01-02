import test from 'node:test';
import assert from 'node:assert/strict';
import {browserLanes,runBrowserLanes} from '../scripts/verify-browser-suites.mjs';

test('exact existing coverage is partitioned; independently bound fixture lane has two suites',()=>{
  const expected='qa-browser qa-lifecycle-browser qa-pipeline-browser qa-workshop-browser qa-workshop-mode-browser qa-pm-browser qa-command-deck-browser qa-adoption-browser qa-layered-browser qa-terminal-recovery-browser qa-draft-purge-browser qa-guide-rebind-browser qa-in-tab-browser qa-unified-batch-browser qa-duplicate-auto-batch-browser qa-wave-browser qa-manager-office-experimental qa-shared-bottom-nav-browser qa-rest-access-browser qa-github-connection-browser qa-nine-phase-browser qa-form-controls-browser'.split(' ');
  assert.deepEqual([...browserLanes.flat()].sort(),expected.sort());
  assert.deepEqual(browserLanes[1],['qa-guide-rebind-browser','qa-wave-browser']);
});
test('bounded lanes run concurrently, remain serial within each lane and propagate any failure',async()=>{
  const active=new Set(),seen=[],max={count:0};
  const failures=await runBrowserLanes(async suite=>{
    assert.equal(active.has(suite),false);
    const lane=browserLanes.findIndex(l=>l.includes(suite));
    assert.equal([...active].some(s=>browserLanes[lane].includes(s)),false);
    active.add(suite);seen.push(suite);max.count=Math.max(max.count,active.size);
    await new Promise(resolve=>setTimeout(resolve,2));
    active.delete(suite);
    if(suite==='qa-wave-browser')throw Error('relevant verification failure');
  });
  assert.equal(max.count,2);
  assert.equal(seen.length,22);
  assert.deepEqual(failures.map(x=>x.suite),['qa-wave-browser']);
});
