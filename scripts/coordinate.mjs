// Agent-owned provider coordination. Use the existing authorized Git/GitHub
// transport; do not call a mutating operation until the exact issue/PM permits
// it. The output is provider evidence, not permission or an owner decision.
import {mkdtempSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import path from 'node:path';import {createGitCoordinator} from '../server/repository-coordinator.mjs';
const argv=process.argv.slice(2);if(argv.length!==3||!['observe','apply'].includes(argv[0])){console.error('Usage: node scripts/coordinate.mjs observe|apply <numeric-repository-id> <canonical-HTTPS-repository>');process.exit(2)}
const [op,repositoryId,remote]=argv;const folder=mkdtempSync(path.join(tmpdir(),'workbench-coordinator-'));
try{
 const c=createGitCoordinator({repositoryId,remote,workspace:path.join(folder,'ledger')});
 let r;if(op==='observe')r=c.inspect();else{let data='';for await(const chunk of process.stdin){data+=chunk.toString();if(Buffer.byteLength(data)>16384)throw Error('Coordination command exceeds bounded input');}r=c.apply(JSON.parse(data))}
 // All fields are opaque source/receipt IDs; no owner text, credential or host
 // data enters the ledger. A conflict is a real unresolved result.
 console.log(JSON.stringify(r));if(r.accepted===false)process.exitCode=3;
}catch(e){console.error(e.message);process.exitCode=1}finally{rmSync(folder,{recursive:true,force:true})}
