import {APIError} from "./state.mjs";
const fail=(m,s=400)=>{throw new APIError(m,s)};
const valid=(v,max=2048)=>typeof v==="string"&&v.trim().length>0&&v.length<=max;
const exact=(o,fields)=>o&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).every(k=>fields.includes(k));
const url=v=>{try{const u=new URL(v);return valid(v)&&u.protocol==="https:"&&!u.username&&!u.password}catch{return false}};
// The PM link parser serializes HTTPS with URL.href (including an origin-root slash).
// Compare that same canonical identity, not only its original spelling. Exact
// relative native Guide routes stay exact; distinct paths, queries and origins do not.
export function sameCanonicalGuideUrl(a,b){
 if(!valid(a)||!valid(b))return false;
 if(a===b&&/^\/field-guide\/index\.html\?project=[^&?#]+$/.test(a))return true;
 return url(a)&&url(b)&&new URL(a).href===new URL(b).href;
}
const sameIdentity=(a,b)=>a&&b&&a.provider===b.provider&&a.externalId===b.externalId;
const fresh=(value,now,ttl=86400000)=>Number.isFinite(Date.parse(value))&&Date.parse(value)<=Date.parse(now)+60000&&Date.parse(now)-Date.parse(value)<=ttl;
const localGuide=p=>Boolean(p.guide?.environments?.length);
const envKey=v=>String(v||"").toLowerCase().replace(/\s*\(qa\)\s*$/,"").trim()==="qa"?"canary":String(v||"").toLowerCase().replace(/\s*\(qa\)\s*$/,"").trim();
const coverageKey=c=>JSON.stringify([envKey(c.environment),c.release,c.source]);
function coverageTime(observation,c){return observation?.coverageObservedAt?.[coverageKey(c)]??observation?.observedAt;}
export const coverageEvidenceFresh=(observation,c,now)=>fresh(coverageTime(observation,c),now);
function currentCoverage(observation,now){return (observation?.coverage||[]).map(c=>["current","candidate"].includes(c.status)&&!fresh(coverageTime(observation,c),now)?{...c,status:"historical"}:c);}
function mergeCoverage(prior,incoming,at){
 const records=[...incoming],seen=new Set(records.map(coverageKey)),times=Object.fromEntries(records.map(c=>[coverageKey(c),at])),updated=new Set(records.filter(c=>c.status!=="historical").map(c=>envKey(c.environment)));
 // Never refresh one environment merely because another was checked. Its own
 // retained observation time governs freshness and its exact source remains intact.
 for(const old of prior?.coverage||[]){
  const key=coverageKey(old);if(seen.has(key))continue;
  const time=coverageTime(prior,old),active=["current","candidate"].includes(old.status);
  const keep=active&&(updated.has(envKey(old.environment))||!fresh(time,at))?{...old,status:"historical"}:old;
  seen.add(key);records.push(keep);times[key]=time;
 }
 // Preserve current and the recent retained ledger within the bounded native
 // projection; the canonical Guide remains the source of full historic menus.
 const bounded=records.slice(0,40),retained=Object.fromEntries(bounded.map(c=>[coverageKey(c),times[coverageKey(c)]]));
 return {coverage:bounded,coverageObservedAt:retained,...records.length>40?{historicalCoverageOmitted:records.length-40}:{}};
}

const bound=(p,x)=>sameIdentity(x?.identity,p.identity)&&x?.sourceUrl===p.sourceUrl;
function migrationView(p,now){
 const m=p.guideLink?.migration,former=(p.guideLink?.formerCanonical||[]).at(-1);
 return {...(former?{formerArchiveUrl:former.url}:{}),...(m&&m.expectedRevision===p.guideLink.revision&&fresh(m.observedAt,now,86400000)?{migration:{priorUrl:m.priorUrl,url:m.record.url,reportId:m.reportId,expectedRevision:m.expectedRevision,evidenceUrl:m.record.evidenceUrl,reason:m.record.reason}}:{})};
}
export function guideLinkProjection(p,now=new Date().toISOString()){
 const r=p.guideLink?.observation,request=p.guideLink?.request;
 const current=bound(p,r)&&fresh(r.observedAt,now);
 if(current&&r.status==="exists")return {state:"external",url:r.url,...migrationView(p,now),coverage:currentCoverage(r,now),...r.historicalCoverageOmitted?{historicalCoverageOmitted:r.historicalCoverageOmitted}:{},access:r.access,reason:r.reason,observedAt:r.observedAt,evidenceUrl:r.evidenceUrl};
 if(localGuide(p))return {state:"native",url:"/field-guide/index.html?project="+encodeURIComponent(p.id),reason:"Retained Guide inventory; current and historical release coverage are separately identified."};
 if(request?.status==="pending"&&bound(p,request))return {state:"pending",reason:"Guide creation requested; awaiting verified agent completion.",requestId:request.id};
 if(current&&r.status==="absent")return {state:"absent",reason:r.reason,observedAt:r.observedAt,evidenceUrl:r.evidenceUrl};
 return {state:bound(p,p.guideLink?.known)?"stale":"unavailable",...migrationView(p,now),reason:current?r.reason:"Existing Guide identity and access require reconciliation before creation."};
}
export function requestGuide(p,now){
 const previous=p.guideLink?.request;
 if(previous?.status==="pending"&&bound(p,previous))return {duplicate:true,request:previous};
 if(guideLinkProjection(p,now).state!=="absent")fail("Verified absence is required before requesting a new Guide",409);
 const request={id:"guide-request:"+crypto.randomUUID(),identity:structuredClone(p.identity),sourceUrl:p.sourceUrl,status:"pending",requestedAt:now,authority:"authenticated-instance-owner",absenceEvidence:p.guideLink.observation.evidenceUrl};
 p.guideLink={...p.guideLink,revision:(p.guideLink?.revision??0)+1,request};
 return {request};
}
const sameGuideLocation=(a,b)=>{try{const x=new URL(a),y=new URL(b);return url(a)&&url(b)&&x.origin===y.origin&&x.pathname.replace(/\/$/,"")===y.pathname.replace(/\/$/,"")}catch{return false}};
const fullCoverage=c=>/^[a-f0-9]{40}$/.test(c.source||"")&&/^[a-f0-9]{40}$/.test(c.tree||"")&&valid(c.deploymentId,200)&&valid(c.guideRevision,150)&&/^[a-f0-9]{64}$/.test(c.guideDigest||"");
function migrationCandidate(s,p,r){
 const active=p.queueControl?.activeIssueId,root=(s.issues||[]).find(i=>i.id===active&&i.projectId===p.id&&i.status==="open");
 if(active&&(!root||!bound(p,root.target)||!bound(p,root.approval?.target)||root.approval?.authority!=="authenticated-instance-owner"||root.approval.draftRevision!==root.draftRevision||root.approval.title!==root.title||root.approval.body!==root.body))fail("Exact approved selected candidate scope required for Guide rebind",409);
 if(root?.pm&&["pending","approved","changes_requested"].includes(root.pm.status))fail("Resolve the existing exact PM before moving its canonical Guide",409);
 const head=root?.external?.prHead;
 if(head&&(!/^[a-f0-9]{40}$/.test(head)||!url(root.external.prUrl)||root.external.provider!=="github"||root.external.repositoryId!==p.identity.externalId))fail("Exact provider candidate identity required for Guide rebind",409);
 if(head&&!r.coverage.some(c=>envKey(c.environment)==="canary"&&["candidate","current"].includes(c.status)&&c.source===head&&fullCoverage(c)))fail("Exact current candidate Guide coverage required for canonical rebind",409);
 const production=r.coverage.filter(c=>envKey(c.environment)==="production"&&c.status==="current");
 const old=p.guideLink?.observation?.coverage?.find(c=>envKey(c.environment)==="production"&&c.status==="current");
 if(production.length!==1||!fullCoverage(production[0]))fail("Exact current Production Guide coverage required for canonical rebind",409);
 // A scoped report may identify the newly verified current release only with
 // a matching current candidate tree; otherwise the known production identity must match.
 if(old&&(production[0].source!==old.source||production[0].tree!==old.tree||production[0].deploymentId!==old.deploymentId)){
  const candidate=r.coverage.find(c=>envKey(c.environment)==="canary"&&c.source===head&&fullCoverage(c));
  if(!candidate||candidate.tree!==production[0].tree||production[0].deploymentId===candidate.deploymentId)fail("Production Guide source does not match retained release or verified candidate tree",409);
 }
 return {issueId:root?.id??null,head:head??null,prUrl:root?.external?.prUrl??null};
}
export function rebindGuide(s,p,input,now){
 const prior=p.guideLink,m=prior?.migration;
 if(!exact(input,["projectId","expectedRevision","priorUrl","url","reportId","confirm"])||input.confirm!==true||!m||input.expectedRevision!==prior.revision||m.expectedRevision!==prior.revision||input.reportId!==m.reportId||!valid(m.reporterId,160)||input.priorUrl!==m.priorUrl||input.url!==m.record.url||!bound(p,prior.known)||!bound(p,m.record)||!sameCanonicalGuideUrl(prior.known.url,m.priorUrl)||!fresh(m.observedAt,now,86400000))fail("Fresh exact owner confirmation of verified canonical Guide move required",409);
 if(p.shelfRequested||p.status==="shelved")fail("Exact owner action requires enabled project",409);
 const current=migrationCandidate(s,p,m.record);if(JSON.stringify(current)!==JSON.stringify(m.candidate))fail("Exact current candidate changed before Guide rebind",409);
 const archiveId=p.id+":link_migration:"+crypto.randomUUID();
 const list=s.guideRecords??=[];list.push({id:archiveId,projectId:p.id,kind:"link_migration",former:{known:structuredClone(prior.known),observation:structuredClone(prior.observation)},proposal:structuredClone(m),decision:{authority:"authenticated-instance-owner",recordedAt:now,priorUrl:m.priorUrl,url:m.record.url,expectedRevision:input.expectedRevision,reportId:m.reportId},executionPermit:false});
 const oldCoverage={...prior.observation,coverage:(prior.observation?.coverage||[]).map(c=>({...c,status:"historical"}))};
 p.guideLink={revision:prior.revision+1,known:{identity:structuredClone(p.identity),sourceUrl:p.sourceUrl,url:m.record.url,observedAt:m.observedAt},observation:{...structuredClone(m.record),...mergeCoverage(oldCoverage,m.record.coverage,m.observedAt),observedAt:m.observedAt},formerCanonical:[...(prior.formerCanonical||[]),{url:m.priorUrl,archiveId,recordedAt:now,evidenceUrl:prior.observation?.evidenceUrl??m.priorUrl}],...(prior.request?{request:prior.request}:{})};
 return archiveId;
}
export function observeGuide(p,q,now,s,grant){
 if(!exact(q,["type","reportId","projectId","observedAt","expectedRevision","record","migrationFrom"]))fail("Unsupported Guide reconciliation field");
 const r=q.record??{},prior=p.guideLink;
 if((prior?.revision??0)!==q.expectedRevision)fail("Guide link revision changed",409);
 if(!exact(r,["identity","sourceUrl","status","url","access","coverage","reason","evidenceUrl","requestId"])||
    !exact(r.identity,["provider","externalId"])||!bound(p,r)||!fresh(q.observedAt,now,60000)||!valid(r.reason,1000)||!url(r.evidenceUrl)||!["exists","absent","unavailable"].includes(r.status))fail("Fresh exact-source Guide identity and evidence required");
 if(prior?.observation&&Date.parse(q.observedAt)<Date.parse(prior.observation.observedAt))fail("Guide observation older than current source",409);
 if(r.status==="exists"){
  if(!url(r.url)||!["owner_verified","public_verified"].includes(r.access)||!Array.isArray(r.coverage)||!r.coverage.length||r.coverage.length>20||r.coverage.some(c=>!exact(c,["environment","release","source","status","evidenceUrl","tree","deploymentId","guideRevision","guideDigest"])||!valid(c.environment,100)||!valid(c.release,150)||!valid(c.source,300)||!["current","historical","candidate","unverified"].includes(c.status)||!url(c.evidenceUrl)||(["tree","deploymentId","guideRevision","guideDigest"].some(k=>c[k]!==undefined)&&(!/^[a-f0-9]{40}$/.test(c.tree||"")||!valid(c.guideRevision,150)||!/^[a-f0-9]{64}$/.test(c.guideDigest||"")||c.deploymentId!==undefined&&!valid(c.deploymentId,200)))))fail("Verified canonical URL, access and explicit release coverage required");
  if(new Set(r.coverage.map(c=>JSON.stringify([c.environment,c.release,c.source]))).size!==r.coverage.length)fail("Duplicate Guide release coverage");
  if(q.migrationFrom!==undefined){
   if(!valid(grant?.id,160)||!bound(p,prior?.known)||!sameCanonicalGuideUrl(prior.known.url,q.migrationFrom)||sameCanonicalGuideUrl(prior.known.url,r.url)||prior.observation?.status!=="exists"||r.access!=="public_verified"||r.requestId!==undefined||p.shelfRequested||p.status==="shelved")fail("Exact existing canonical Guide and verified public move required",409);
   if(!sameGuideLocation(r.url,r.evidenceUrl)||r.coverage.some(c=>["current","candidate"].includes(c.status)&&!sameGuideLocation(r.url,c.evidenceUrl)))fail("New current Guide evidence must be at its verified public location",409);
   const candidate=migrationCandidate(s,p,r);
   p.guideLink={...prior,revision:prior.revision+1,migration:{priorUrl:prior.known.url,record:structuredClone(r),reportId:q.reportId,reporterId:grant.id,observedAt:q.observedAt,expectedRevision:prior.revision+1,candidate}};
   return {event:{summary:"Scoped public Guide migration evidence recorded; current canonical unchanged until exact owner action",context:{status:"recorded"}},receipt:{guideLinkRevision:p.guideLink.revision,guideLink:guideLinkProjection(p,now),executionPermit:false}};
  }
  if(bound(p,prior?.known)&&!sameCanonicalGuideUrl(prior.known.url,r.url))fail("Existing canonical Guide URL cannot be replaced without resolving its identity",409);
  const matching=prior?.request?.status==="pending"&&bound(p,prior.request);
  if(matching&&r.requestId!==prior.request.id)fail("Exact pending creation request must be reconciled",409);
 }else{
  if(q.migrationFrom!==undefined)fail("Guide migration requires verified existing new URL",409);
  if(r.url!==undefined||r.coverage!==undefined||r.access!==undefined||r.requestId!==undefined)fail("Unavailable or absent Guide cannot claim verified URL or coverage");
  if(r.status==="absent"&&(localGuide(p)||bound(p,prior?.known)))fail("Known existing Guide cannot be treated as absent",409);
 }
 let request=prior?.request;
 if(r.status==="exists"&&request?.status==="pending"&&bound(p,request))request={...request,status:"completed",completedAt:now,evidenceUrl:r.evidenceUrl,canonicalUrl:r.url};
 const known=r.status==="exists"?{identity:structuredClone(r.identity),sourceUrl:r.sourceUrl,url:r.url,observedAt:q.observedAt}:prior?.known;
 p.guideLink={revision:(prior?.revision??0)+1,...(known?{known}:{}),observation:{...structuredClone(r),...r.status==="exists"?mergeCoverage(prior?.observation?.status==="exists"?prior.observation:null,r.coverage,q.observedAt):{},observedAt:q.observedAt},...(request?{request}:{}),...(prior?.formerCanonical?{formerCanonical:prior.formerCanonical}:{})};
 return {event:{summary:"Scoped canonical Guide "+r.status+" observation",context:{status:"recorded"}},receipt:{guideLinkRevision:p.guideLink.revision,guideLink:guideLinkProjection(p,now),executionPermit:false}};
}
