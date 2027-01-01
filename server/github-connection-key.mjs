// Optional Node host secret path. A missing, ambiguous or malformed setup
// key must never prevent the existing Workbench owner/agent server starting.
// Encrypted connections still fail closed in the shared reader.
import {readFile} from 'node:fs/promises';
import {b64url,unb64} from '../core/github-app-auth.mjs';
export async function connectionEnvironment(env,read=readFile){
 const out={...env};
 try{
  const direct=env.WORKBENCH_GITHUB_CONNECTION_KEY,file=env.WORKBENCH_GITHUB_CONNECTION_KEY_FILE;
  let raw;if(direct&&file)throw Error('ambiguous');
  if(file){if(typeof file!=='string'||file.length>4096)throw Error('invalid file');raw=(await read(file,'utf8')).trim()}else raw=direct;
  if(!raw||unb64(raw).length!==32||b64url(unb64(raw))!==raw)throw Error('invalid key');
  out.WORKBENCH_GITHUB_CONNECTION_KEY=raw;
 }catch{delete out.WORKBENCH_GITHUB_CONNECTION_KEY}
 delete out.WORKBENCH_GITHUB_CONNECTION_KEY_FILE;return out;
}
