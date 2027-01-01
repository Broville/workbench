// Uses the caller's existing authorized Git transport, never reads/stores a
// token. A dedicated orphan ledger branch is updated using ordinary non-force
// fast-forward pushes. The application source and production refs are not written.
import {spawnSync} from 'node:child_process';import {createHash} from 'node:crypto';import {mkdirSync,existsSync,lstatSync} from 'node:fs';import path from 'node:path';
import {COORDINATION_REF,emptyCoordination,validateCoordination,transitionCoordination,commitToken} from '../core/repository-coordination.mjs';
const hash=s=>createHash('sha256').update(s).digest('hex');
export function createGitCoordinator({repositoryId,remote,workspace,clock=()=>new Date().toISOString(),allowLocalTest=false}){
 if(typeof remote!=='string'||!/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\.git)?$/.test(remote)&&!(allowLocalTest&&path.isAbsolute(remote)))throw Error('Exact credential-free GitHub repository or isolated synthetic remote required');
 if(typeof workspace!=='string'||!path.isAbsolute(workspace))throw Error('Dedicated absolute coordinator workspace required');
 if(existsSync(workspace))throw Error('Coordinator requires a new isolated workspace');
 mkdirSync(workspace,{mode:0o700});if(lstatSync(workspace).isSymbolicLink())throw Error('Invalid workspace');
 const env={...process.env,GIT_AUTHOR_NAME:'Workbench Coordination',GIT_AUTHOR_EMAIL:'workbench-coordination@users.noreply.github.com',GIT_COMMITTER_NAME:'Workbench Coordination',GIT_COMMITTER_EMAIL:'workbench-coordination@users.noreply.github.com',GIT_TERMINAL_PROMPT:'0'};
 for(const k of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_COMMON_DIR','GIT_TRACE','GIT_TRACE_PACKET','GIT_TRACE_CURL','GIT_CURL_VERBOSE'])delete env[k];
 const run=(args,{input,allowFail=false}={})=>{let r=spawnSync('git',args,{cwd:workspace,env,input,encoding:'utf8',timeout:30000,maxBuffer:1024*1024});if(r.error||r.signal||r.status!==0&&!allowFail)throw Error('Repository coordination Git operation failed');return {ok:r.status===0,stdout:r.stdout?.trim()??''}};
 run(['init','--bare','--quiet']);
 // Read provider-native repository identity through the existing GitHub CLI
 // before any remote ledger operation; no credential is logged or copied.
 if(!allowLocalTest){const repo=new URL(remote).pathname.slice(1).replace(/\.git$/,'');const v=spawnSync('gh',['api','--hostname','github.com','repos/'+repo,'--jq','.id'],{cwd:workspace,env,encoding:'utf8',timeout:15000,maxBuffer:4096});if(v.error||v.status!==0||v.stdout.trim()!==repositoryId)throw Error('Provider repository identity unavailable or mismatched');}
 const rewrites=run(['config','--get-regexp','^url\\..*\\.pushinsteadof$'],{allowFail:true}).stdout;
 if(rewrites.split('\n').some(line=>{const m=line.match(/^\S+\s+(.+)$/);return m&&remote.startsWith(m[1])}))throw Error('Git push URL rewrite not allowed');
 if(run(['ls-remote','--get-url',remote]).stdout!==remote)throw Error('Git remote URL rewrite not allowed');
 const ref=(name)=>{const r=run(['ls-remote','--refs',remote,name]).stdout;if(!r)return null;const rows=r.split('\n');if(rows.length!==1)throw Error('Ambiguous provider reference');const [sha,n]=rows[0].split(/\s+/);if(n!==name||!commitToken(sha))throw Error('Invalid exact provider ref');return sha};
 const inspect=()=>{const main=ref('refs/heads/main'),head=ref(COORDINATION_REF);if(!main)throw Error('Current provider main unavailable');
  if(!head)return {head:null,main,state:emptyCoordination(repositoryId)};
  run(['fetch','--quiet','--no-tags',remote,COORDINATION_REF]);if(run(['rev-parse','FETCH_HEAD']).stdout!==head)throw Error('Provider ledger changed during read; inspect again');
  const names=run(['ls-tree','--name-only',head]).stdout;if(names!=='ledger.json')throw Error('Invalid dedicated ledger tree');
  const blob=run(['show',head+':ledger.json']).stdout;if(Buffer.byteLength(blob)>256*1024)throw Error('Ledger exceeds bound');
  return {head,main,state:validateCoordination(JSON.parse(blob),repositoryId)};
 };
 const pending=new WeakSet();
 const prepare=command=>{const old=inspect(),transition=transitionCoordination(old.state,command,{main:old.main,now:clock(),hash});if(transition.duplicate){const p={parent:old.head,head:old.head,main:old.main,duplicate:true,state:old.state};pending.add(p);return p}
  const blob=run(['hash-object','-w','--stdin'],{input:JSON.stringify(transition.state)+'\n'}).stdout;const tree=run(['mktree'],{input:'100644 blob '+blob+'\tledger.json\n'}).stdout;
  const args=['commit-tree',tree,...old.head?['-p',old.head]:[],'-m','Workbench coordination CAS '+transition.state.revision];const head=run(args).stdout;if(!commitToken(head))throw Error('Invalid prepared ledger commit');
  const p={parent:old.head,head,main:old.main,duplicate:false,state:transition.state};Object.freeze(p);pending.add(p);return p;
 };
 const publish=p=>{if(!pending.has(p))throw Error('Only exact locally prepared operation can publish');pending.delete(p);if(p.duplicate)return {accepted:true,duplicate:true,...inspect()};
  if(ref('refs/heads/main')!==p.main)return {accepted:false,conflict:true,reason:'Provider main changed before CAS'};
  let pushed={ok:false};try{pushed=run(['push','--porcelain',remote,p.head+':'+COORDINATION_REF],{allowFail:true});}catch{/* Potential lost reply. One actual provider reconciliation below; never retry push. */}
  // No retry or force. Reconcile actual provider head even if the response was
  // lost, and never grant a stale claim if another actor already advanced it.
  const actual=inspect();if(actual.head===p.head)return {accepted:true,duplicate:!pushed.ok,...actual};
  if(actual.head){const ancestor=run(['merge-base','--is-ancestor',p.head,actual.head],{allowFail:true});if(ancestor.ok)return {accepted:true,advanced:true,duplicate:!pushed.ok,...actual}}
  return {accepted:false,conflict:true,...actual};
 };
 return Object.freeze({inspect,prepare,publish,apply:command=>publish(prepare(command))});
}
