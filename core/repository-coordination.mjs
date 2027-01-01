// Repository ledger is coordination evidence, never an owner decision. Only an
// append-only provider CAS can change it. Identifiers are opaque hashes; no
// private workspace IDs, credential material, hostnames or issue text.
export const COORDINATION_REF='refs/heads/workbench-coordination/v1';
export const LEASE_MS=20*60*1000;
export const hashToken=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
export const commitToken=x=>typeof x==='string'&&/^[a-f0-9]{40}$/.test(x);
const repoToken=x=>typeof x==='string'&&/^[1-9][0-9]{0,19}$/.test(x);
const time=x=>typeof x==='string'&&x.endsWith('Z')&&Number.isFinite(Date.parse(x));
const unique=x=>new Set(x).size===x.length;
const bad=(message)=>{throw Error(message)};
const exact=(x,fields)=>{if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).length!==fields.length||fields.some(k=>!Object.hasOwn(x,k)))bad('Invalid coordination record fields')};
const need=(x,fn,message)=>{if(!fn(x))bad(message);return x};
const integer=x=>Number.isSafeInteger(x)&&x>=0;
const bounded=(x,n)=>Array.isArray(x)&&x.length<=n;
const plainPaths=x=>typeof x==='string'&&x.length<=240&&!x.includes('..')&&!x.includes('//')&&!x.startsWith('/')&&!x.endsWith('/')&&/^[a-zA-Z0-9_.@/-]+$/.test(x);
export const stable=x=>Array.isArray(x)?x.map(stable):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,stable(x[k])])):x;
export const emptyCoordination=repositoryId=>({version:1,repositoryId,revision:0,updatedAt:null,actors:[],work:[],staging:[],queue:[],release:null});
export async function publicCoordinationHash(value){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),v=>v.toString(16).padStart(2,'0')).join('')}
export function validateCoordination(s,repositoryId){
 exact(s,['version','repositoryId','revision','updatedAt','actors','work','staging','queue','release']);
 if(s.version!==1||s.repositoryId!==repositoryId||!repoToken(repositoryId)||!integer(s.revision)||(s.revision===0?s.updatedAt!==null:!time(s.updatedAt)))bad('Invalid repository ledger identity');
 if(!bounded(s.actors,256)||!bounded(s.work,64)||!bounded(s.staging,64)||!bounded(s.queue,64)||!unique(s.actors.map(x=>x.teamId))||!unique(s.work.map(x=>x.teamId))||!unique(s.staging.map(x=>x.target))||!unique(s.queue.map(x=>x.teamId)))bad('Invalid bounded ledger reservations');
 for(const a of s.actors){exact(a,['teamId','runId','seq','op','digest','receipt']);if(!hashToken(a.teamId)||!hashToken(a.runId)||!integer(a.seq)||a.seq<1||!Object.hasOwn(specific,a.op)||!hashToken(a.digest)||a.receipt!==null&&!hashToken(a.receipt))bad('Invalid ledger replay identity')}
 for(const w of s.work){exact(w,['teamId','runId','fence','main','issueIds','paths','expiresAt','checkpoint']);if(!hashToken(w.teamId)||!hashToken(w.runId)||!integer(w.fence)||w.fence<1||w.fence>s.revision||!commitToken(w.main)||!time(w.expiresAt)||w.checkpoint!==null&&!hashToken(w.checkpoint)||!bounded(w.issueIds,5)||!w.issueIds.length||!unique(w.issueIds)||w.issueIds.some(x=>!repoToken(x))||!bounded(w.paths,32)||!w.paths.length||!s.actors.some(a=>a.teamId===w.teamId))bad('Invalid work reservation');
  for(const p of w.paths){exact(p,['exact','ancestors']);if(!hashToken(p.exact)||!bounded(p.ancestors,20)||!unique(p.ancestors)||p.ancestors.some(x=>!hashToken(x)))bad('Invalid path fingerprint')}}
 for(let n=0;n<s.work.length;n++)for(let j=n+1;j<s.work.length;j++)if(s.work[n].issueIds.some(x=>s.work[j].issueIds.includes(x))||conflicts(s.work[n].paths,s.work[j].paths,UNKNOWN_PATH))bad('Conflicting retained work reservations');
 const scope=(x)=>{if(!hashToken(x.teamId)||!hashToken(x.runId)||!integer(x.fence)||!s.work.some(w=>w.teamId===x.teamId&&w.runId===x.runId&&w.fence===x.fence)||!hashToken(x.target)||!commitToken(x.candidate)||!commitToken(x.tree))bad('Invalid retained coordination scope')};
 for(const x of s.staging){exact(x,['teamId','runId','fence','target','candidate','tree']);scope(x)}
 for(const x of s.queue){exact(x,['teamId','runId','fence','target','candidate','tree','review','main']);scope(x);if(!hashToken(x.review)||!commitToken(x.main))bad('Invalid release queue binding')}
 if(s.release){const x=s.release;exact(x,['teamId','runId','fence','target','candidate','tree','review','main','merged']);scope(x);if(x.merged!==null&&!commitToken(x.merged)||!hashToken(x.review)||!commitToken(x.main)||!s.queue.length||JSON.stringify(s.queue[0])!==JSON.stringify(Object.fromEntries(Object.entries(x).filter(([k])=>k!=='merged'))))bad('Invalid active release reservation')}
 if(new TextEncoder().encode(JSON.stringify(s)).length>256*1024)bad('Repository coordination ledger exceeds bounded snapshot');
 return s;
}
function fingerprints(paths,hash){
 if(!bounded(paths,32)||!paths.length||!unique(paths)||paths.some(p=>p!=='*'&&!plainPaths(p)))bad('Paths must be bounded repository-relative scopes');
 if(paths.includes('*'))return [{exact:hash('path:*'),ancestors:[]}];
 const result=paths.map(p=>{const bits=p.split('/');if(bits.length>20)bad('Path scope too deep');return {exact:hash('path:'+p),ancestors:bits.slice(0,-1).map((_,n)=>hash('path:'+bits.slice(0,n+1).join('/')))}});
 return result;
}
const UNKNOWN_PATH='5c8344da0fa67838fbec1b76b0edb3b8edf89075fc1c56364ac6b2ac029aea0a';
const conflicts=(a,b,unknown)=>a.some(x=>b.some(y=>x.exact===unknown||y.exact===unknown||x.exact===y.exact||x.ancestors.includes(y.exact)||y.ancestors.includes(x.exact)));
const specific={
 'work.claim':['main','issueIds','paths'],'work.continue':['priorRunId','fence','main','checkpoint'],'work.renew':['fence','main','checkpoint'],'work.release':['fence','closure'],
 'stage.claim':['fence','target','candidate','tree'],'stage.release':['fence','target','candidate'],
 'release.enqueue':['fence','target','main','candidate','tree','review'],'release.claim':['fence','main'],
 'release.defer':['fence','review','reason'],'release.merged':['fence','candidate','merged'],
 'release.finish':['fence','candidate','merged','verification']
};
export function transitionCoordination(prior,c,{main,now,hash}){
 validateCoordination(prior,prior.repositoryId);if(!time(now)||prior.updatedAt&&Date.parse(now)<Date.parse(prior.updatedAt)||!commitToken(main)||typeof hash!=='function')bad('Fresh provider main and monotonic observation required');
 const fields=specific[c?.op];if(!fields)bad('Unsupported coordination operation');exact(c,['teamId','runId','seq','op',...fields]);
 const teamId=need(c.teamId,hashToken,'Opaque team ID required'),runId=need(c.runId,hashToken,'Opaque run ID required');if(!integer(c.seq)||c.seq<1)bad('Invalid operation sequence');
 const digest=hash(JSON.stringify(stable(c)));const actor=prior.actors.find(x=>x.teamId===teamId);
 if(actor?.seq===c.seq){if(actor.digest!==digest)bad('Sequence replay changed');return {state:prior,duplicate:true}}
 if(c.seq!==(actor?.seq??0)+1)bad('Stale or discontinuous operation sequence');
 const s=structuredClone(prior),revision=s.revision+1,owns=x=>x.teamId===teamId&&x.runId===runId,work=s.work.find(x=>x.teamId===teamId);
 const fresh=()=>{if(!work||!owns(work))bad('Outside exact work claim scope');if(c.fence!==work.fence)bad('Stale work fencing token');if(Date.parse(work.expiresAt)<=Date.parse(now))bad('Work claim expired; exact reconciliation required');return work};
 const sameWork=()=>{if(!work||!owns(work)||c.fence!==work.fence)bad('Outside exact work claim scope or stale fence');return work};
 const checkout=()=>{if(c.main!==main)bad('Latest provider main changed; compatibility required')};
 const value=()=>{for(const k of ['candidate','tree'])need(c[k],commitToken,'Exact candidate and tree required');need(c.target,hashToken,'Opaque target required');return {teamId,runId,fence:c.fence,target:c.target,candidate:c.candidate,tree:c.tree}};
 const queued=s.queue.find(owns),slot=s.release;const hasSlot=()=>{if(!slot||!owns(slot)||slot.fence!==c.fence)bad('Exact retained release slot required');return slot};
 switch(c.op){
  case 'work.claim':{
   checkout();if(work)bad('Team already has an active work claim');if(!bounded(c.issueIds,5)||!c.issueIds.length||!unique(c.issueIds)||c.issueIds.some(x=>!repoToken(x)))bad('Exact provider issue IDs required');
   const paths=fingerprints(c.paths,hash);if(s.work.some(w=>w.issueIds.some(id=>c.issueIds.includes(id))||conflicts(paths,w.paths,hash('path:*'))))bad('Overlapping work reserved by another team');
   s.work.push({teamId,runId,fence:revision,main,issueIds:c.issueIds,paths,expiresAt:new Date(Date.parse(now)+LEASE_MS).toISOString(),checkpoint:null});break;
  }
  case 'work.continue':{
   checkout();need(c.priorRunId,hashToken,'Exact prior worker identity required');need(c.checkpoint,hashToken,'Exact prior terminal or reconciliation proof required');
   if(!work||work.runId!==c.priorRunId||work.fence!==c.fence||runId===work.runId)bad('Exact prior retained work fence required');
   const priorOwn=x=>x.teamId===teamId&&x.runId===c.priorRunId;
   if(s.staging.some(priorOwn)||s.queue.some(priorOwn)||s.release&&priorOwn(s.release))bad('Release or defer exact prior Staging and release reservations before continuation');
   work.runId=runId;work.fence=revision;work.main=main;work.checkpoint=c.checkpoint;work.expiresAt=new Date(Date.parse(now)+LEASE_MS).toISOString();break;
  }
  case 'work.renew':{
   sameWork();checkout();need(c.checkpoint,hashToken,'Exact reconciliation checkpoint required');
   // Even an expired claim remains owned; explicit exact recovery increments
   // the fence and updates only that team's stage/queue/slot in one CAS.
   work.fence=revision;work.main=main;work.checkpoint=c.checkpoint;work.expiresAt=new Date(Date.parse(now)+LEASE_MS).toISOString();
   for(const x of [...s.staging,...s.queue,...s.release?[s.release]:[]])if(owns(x))x.fence=revision;break;
  }
  case 'work.release':{sameWork();need(c.closure,hashToken,'Exact closure receipt required');if(s.staging.some(owns)||queued||slot&&owns(slot))bad('Retained Staging/release reservation must finish first');s.work=s.work.filter(x=>!owns(x));break;}
  case 'stage.claim':{fresh();const row=value();if(s.staging.some(x=>x.target===row.target))bad('Shared Staging target reserved');s.staging.push(row);break;}
  case 'stage.release':{fresh();const row=s.staging.find(x=>x.target===c.target);if(!row||!owns(row)||row.candidate!==c.candidate||row.fence!==c.fence)bad('Exact Staging candidate reservation required');s.staging=s.staging.filter(x=>x!==row);break;}
  case 'release.enqueue':{fresh();checkout();need(c.review,hashToken,'Exact approved review digest required');if(queued||slot&&owns(slot))bad('Release already queued or retained');s.queue.push({...value(),review:c.review,main});break;}
  case 'release.claim':{fresh();checkout();if(slot)bad('Repository release already reserved');if(!queued||s.queue[0]!==queued)bad('Only first queued team can claim release');if(queued.main!==main)bad('Latest main changed; release compatibility recheck required');s.release={...queued,merged:null};break;}
  case 'release.defer':{fresh();if(!queued||queued.review!==c.review||!['compatibility','pm-review','failed-premerge'].includes(c.reason))bad('Exact queued review and supported deferral required');if(slot&&owns(slot)){if(slot.merged)bad('Merged slot retained until verified delivery');s.release=null;}s.queue=s.queue.filter(x=>!owns(x));break;}
  case 'release.merged':{fresh();const x=hasSlot();if(x.merged||x.candidate!==c.candidate||!commitToken(c.merged)||c.merged!==main||c.merged===x.main)bad('Exact actual new main merge required; never duplicate merge');x.merged=c.merged;break;}
  case 'release.finish':{sameWork();const x=hasSlot();if(!x.merged||x.candidate!==c.candidate||x.merged!==c.merged||main!==x.merged)bad('Exact retained merge and unchanged latest main required');need(c.verification,hashToken,'Verified delivery digest required');s.release=null;s.queue=s.queue.filter(x=>!owns(x));break;}
 }
 s.revision=revision;s.updatedAt=now;s.actors=s.actors.filter(x=>x.teamId!==teamId);s.actors.push({teamId,runId,seq:c.seq,op:c.op,digest,receipt:c.closure??c.verification??c.checkpoint??null});validateCoordination(s,s.repositoryId);return {state:s,duplicate:false};
}
