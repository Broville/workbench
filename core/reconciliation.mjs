import {APIError} from "./state.mjs";
const kinds=["issue","pull_request","checks","work_status","field_guide","deployment"];
const fail=(s,c=400)=>{throw new APIError(s,c)};
const validId=v=>typeof v==="string"&&/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,99}$/.test(v);
const short=v=>typeof v==="string"&&v.trim()&&v.length<=1000;
const validTime=(s,now)=>typeof s==="string"&&s.endsWith("Z")&&Number.isFinite(Date.parse(s))&&Date.parse(s)<=Date.parse(now)+120000&&Date.parse(s)>=Date.parse(now)-7*86400000;
export const isAdapterAction=t=>t==="adapter.configure";
export const isAdapterReport=t=>["adapter.event","adapter.due","adapter.observe"].includes(t);
const get=(s,p)=>s.projects.find(x=>x.id===p.projectId)||fail("Project unavailable",404);
export function adapterAction(s,t,p,now){const pr=get(s,p);if(!Array.isArray(p.kinds)||new Set(p.kinds).size!==p.kinds.length||p.kinds.some(k=>!kinds.includes(k))||!Number.isInteger(p.intervalMinutes)||p.intervalMinutes<5||p.intervalMinutes>1440||!Array.isArray(p.deploymentEnvironments)||p.deploymentEnvironments.some(e=>!validId(e)))fail("Invalid reconciliation settings");pr.adapter={kinds:p.kinds,intervalMinutes:p.intervalMinutes,deploymentEnvironments:p.deploymentEnvironments,configuredAt:now,observations:pr.adapter?.observations||{}};return {projectId:p.projectId,summary:"Configured read-only evidence reconciliation",context:{status:"recorded"}};}
const guideCoverageReady=p=>Boolean(p.guide?.environments?.length)&&p.guide.environments.every(e=>{const a=p.guide.availability?.[e];return a?.status==="verified"&&Boolean(a.archiveId&&a.manifestDigest)});
export function reconcileStatus(p,now){if(!p.adapter)return [];return p.adapter.kinds.map(kind=>{const o=p.adapter.observations[kind];return {kind,...(o||{status:"unavailable",reason:"No observation submitted"}),effectiveStatus:!o?"unavailable":o.status==="verification_pending"||kind==="field_guide"&&o.status==="verified"&&!guideCoverageReady(p)||Date.parse(o.expiresAt)<=Date.parse(now)?"verification_pending":o.status};})}
export function adapterReport(s,p,now){const pr=get(s,p),a=pr.adapter;if(!a)fail("Adapter not configured",409);const q=p.record||{};const events=(s.adapterEvents??=[]);
 if(p.type==="adapter.due"){return {readOnly:true,receipt:{due:a.kinds.map(kind=>({kind,due:!a.observations[kind]||a.observations[kind].status==="verification_pending"||kind==="field_guide"&&a.observations[kind].status==="verified"&&!guideCoverageReady(pr)||Date.parse(a.observations[kind].expiresAt)<=Date.parse(now)||events.some(e=>e.projectId===p.projectId&&e.kind===kind&&Date.parse(e.observedAt)>Date.parse(a.observations[kind].observedAt))})),executionPermit:false}}}
 if(!a.kinds.includes(q.kind)||!validTime(p.observedAt,now)||!short(q.reason))fail("Invalid scoped observation");
 if(p.type==="adapter.event"){if(!validId(q.eventId))fail("Invalid event identity");const key=p.projectId+":"+q.eventId;const old=events.find(e=>e.id===key);if(old){if(old.kind!==q.kind||old.reason!==q.reason||old.observedAt!==p.observedAt)fail("Event identity reused",409);return {readOnly:true,receipt:{duplicateEvent:true,executionPermit:false}};}events.push({id:key,projectId:p.projectId,kind:q.kind,observedAt:p.observedAt,reason:q.reason});return {event:{summary:"Evidence hint recorded",context:{status:"reported"}},receipt:{executionPermit:false}};}
 if(!["reported","verified","unavailable"].includes(q.status))fail("Invalid evidence status");
 if(q.kind==="deployment"&&(!a.deploymentEnvironments.includes(q.environment)||q.status==="verified"))fail("Deployment not independently verified");
 const old=a.observations[q.kind];if(old&&Date.parse(old.observedAt)>=Date.parse(p.observedAt))fail("Stale observation",409);
 if(q.status==="verified"){let matches=false;
 if(q.kind==="field_guide"){const c=pr.guide,complete=e=>{const a=c?.availability[e];return a?.status==="verified"&&(s.guideRecords||[]).some(x=>x.projectId===p.projectId&&x.kind==="release"&&x.complete&&x.environment===e&&x.key===a.archiveId&&x.manifestDigest===a.manifestDigest)};matches=Boolean(c?.environments?.length)&&c.environments.every(complete)&&c.environments.some(e=>c.availability[e].manifestDigest===q.sourceRevision);}
 else if(["issue","pull_request","checks"].includes(q.kind))matches=(s.issues||[]).some(x=>{const e=x.external;if(x.projectId!==p.projectId||!e?.receipt?.observedAt||Date.parse(e.receipt.observedAt)<Date.parse(now)-86400000)return false;return q.kind==="issue"?e.externalId===q.sourceRevision&&e.url===q.evidenceUrl:q.kind==="pull_request"?e.prHead===q.sourceRevision&&e.prUrl===q.evidenceUrl:e.prHead===q.sourceRevision&&e.checksUrl===q.evidenceUrl;});
 else if(q.kind==="work_status")matches=pr.worker?.runId===q.sourceRevision&&pr.worker?.leaseExpiresAt&&Date.parse(pr.worker.leaseExpiresAt)>Date.parse(now);
 if(!matches)fail("Evidence does not match independently retained source receipt",409);}
 let url="";if(q.evidenceUrl){try{const u=new URL(q.evidenceUrl);if(u.protocol!=="https:"||u.username||u.password)throw Error();url=u.href;}catch{fail("Invalid evidence URL")}}
 a.observations[q.kind]={status:q.status,reason:q.reason,evidenceUrl:url,sourceRevision:q.sourceRevision||null,observedAt:p.observedAt,expiresAt:new Date(Date.parse(p.observedAt)+a.intervalMinutes*60000).toISOString(),lastVerified:q.status==="verified"?{observedAt:p.observedAt,sourceRevision:q.sourceRevision,evidenceUrl:url}:old?.lastVerified||null};
 return {event:{summary:q.reason,context:{status:q.status,evidenceUrl:url}},receipt:{executionPermit:false}};
}
