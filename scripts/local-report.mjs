// Local trusted OS account adapter port. No network, no new bearer service or external execution.
// The caller must have the same private-file access as the loopback owner process and provide explicit grants.
import {readFile,stat} from "node:fs/promises";
import {LocalDatabase} from "../server/local-store.mjs";
import {SqlStore,reportSelectors} from "../server/store.mjs";
import {applyReport} from "../core/report.mjs";
const [data,grantPath,reportPath]=process.argv.slice(2);
if(!data||!grantPath||!reportPath||process.argv.length!==5)throw Error("Usage: node scripts/local-report.mjs <existing private state.json> <private grant.json> <private report.json>");
async function privateJSON(file,max){const st=await stat(file);if(!st.isFile()||(st.mode&0o077)!==0||st.size>max)throw Error("Expected owner-private bounded regular file");return JSON.parse(await readFile(file,"utf8"))}
const legacy=await privateJSON(data,8*1024*1024);const grant=await privateJSON(grantPath,65536),report=await privateJSON(reportPath,65536);
if(grant.enabled!==true||typeof grant.id!=="string"||!Array.isArray(grant.projects)||!Array.isArray(grant.workstreams)||!Array.isArray(grant.types))throw Error("Explicit enabled scoped grant required");
await stat(data+".sqlite");
const db=new LocalDatabase(data+".sqlite"),store=new SqlStore(db);
try{
 db.seedLegacy(legacy);
 for(let attempt=0;attempt<3;attempt++){
  const before=await store.readMutation(reportSelectors(report,grant)),a=await applyReport(before,report,grant);
  if(a.readOnly||a.receipt.duplicate||await store.commit(before,a.state)){console.log(JSON.stringify(a.receipt));break}
  if(attempt===2)throw Error("Concurrent update; retry exact report ID (never repeat external creation)");
 }
}finally{db.close()}
