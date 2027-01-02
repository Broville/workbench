// Full hosted browser coverage, with a maximum of two independent fixture lanes.
// Most suites reserve a temporary port then start a child service: keep those
// serial to avoid a cross-suite port handoff race. These two in-memory fixtures
// bind port 0 directly for the test's lifetime, use unique proof paths and never
// mutate shared source/assets. Guide parity still runs after all browser suites.
import {spawn} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import path from 'node:path';

export const browserLanes=Object.freeze([
  Object.freeze('qa-browser qa-lifecycle-browser qa-pipeline-browser qa-workshop-browser qa-workshop-mode-browser qa-pm-browser qa-command-deck-browser qa-adoption-browser qa-layered-browser qa-terminal-recovery-browser qa-draft-purge-browser qa-in-tab-browser qa-unified-batch-browser qa-duplicate-auto-batch-browser qa-manager-office-experimental qa-shared-bottom-nav-browser qa-rest-access-browser qa-github-connection-browser qa-nine-phase-browser qa-form-controls-browser'.split(' ')),
  Object.freeze(['qa-guide-rebind-browser','qa-wave-browser'])
]);
export async function runBrowserLanes(execute){
  const lanes=await Promise.all(browserLanes.map(async suites=>{
    const failed=[];
    for(const suite of suites){try{await execute(suite)}catch(error){failed.push({suite,error});}}
    return failed;
  }));
  return lanes.flat();
}
function runSuite(suite){
  return new Promise((resolve,reject)=>{
    const start=Date.now();
    console.log('Qualifying '+suite);
    const child=spawn(process.execPath,[`scripts/${suite}.mjs`],{
      env:{...process.env,WORKBENCH_PROOF_DIR:path.resolve('.tmp/proofs',suite)},stdio:'inherit'
    });
    child.once('error',reject);
    child.once('close',(code,signal)=>{
      console.log(`Qualified ${suite}: ${code===0?'passed':'failed'} in ${Date.now()-start}ms`);
      if(code===0)resolve();else reject(Error(`Exit ${code}, signal ${signal??'none'}`));
    });
  });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const start=Date.now(),failures=await runBrowserLanes(runSuite);
  for(const failure of failures)console.error(`::error::Browser suite failed: ${failure.suite}`);
  console.log(`Full browser suites elapsed: ${Date.now()-start}ms; ${failures.length} failure(s)`);
  if(failures.length)process.exitCode=1;
}
