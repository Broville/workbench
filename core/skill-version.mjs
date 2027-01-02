// Independent, advisory-only skill metadata: never authority for installation or work.
import {APIError} from './state.mjs';
const release=Object.freeze({skill:'workbench',version:'1.27.1',source:Object.freeze({repository:'https://github.com/Broville/skills',commit:'84d66c2b2f87194a49b6abcdacec7dda7c3c858e',tree:'f79e0f4b8b105bb2e563969018d7e4c5b8d32df5',path:'skills/software-dev/workbench'}),startupContract:1,versionKind:'pinned-supported-release',latestVersion:null,latestCompatibleMustBeIndependentlyResolved:true,advisory:true,authorizesActions:false,checkFrequency:'once-at-startup'});
export const skillVersionSignal=()=>structuredClone(release);
const bad=(m,status=400)=>{throw new APIError(m,status)};
const id=x=>typeof x==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,79}$/.test(x);
const ver=x=>x===null||typeof x==='string'&&/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(x);
const failures=new Set(['network-unavailable','source-unavailable','version-unavailable','unknown-integrity','integrity-mismatch','incompatible','refresh-unavailable','refresh-failed','rollback-uncertain','host-unavailable','other']);
const results=new Set(['current','updated','compatible-outdated','check_failed']);
export function skillDiagnosticKey(p){if(p?.type!=='skill.version'||p.result!=='check_failed'||!id(p.projectId)||!ver(p.installedVersion)||!ver(p.candidateVersion)||!failures.has(p.failureCategory))return null;return 'skill-diagnosis:'+JSON.stringify([p.projectId,p.installedVersion,p.candidateVersion,p.failureCategory])}
const digest=async v=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(v))))].map(x=>x.toString(16).padStart(2,'0')).join('');
export async function skillVersionReport(current,p,grant,{now,uuid,reporterId,reporterLabel}){
 if(Object.keys(p).some(k=>!['type','projectId','reportId','startupId','observedAt','installedVersion','candidateVersion','result','failureCategory'].includes(k)))bad('Unsupported skill version report field');
 if(!id(p.projectId)||!id(p.startupId)||p.reportId!=='skill-startup:'+p.startupId||!ver(p.installedVersion)||!ver(p.candidateVersion)||!results.has(p.result)||p.result==='check_failed'&&!failures.has(p.failureCategory)||p.result!=='check_failed'&&(p.failureCategory!==null||p.installedVersion===null))bad('Invalid skill version report');
 if(!grant.projects.includes(p.projectId)||!grant.types.includes(p.type)||!current.projects.some(x=>x.id===p.projectId))bad('Report outside scope',403);
 const observed=Date.parse(p.observedAt),at=Date.parse(now);if(typeof p.observedAt!=='string'||!p.observedAt.endsWith('Z')||!Number.isFinite(observed)||observed>at+120000||observed<at-7*86400000)bad('Invalid skill version observation');
 const normalized={type:p.type,projectId:p.projectId,reportId:p.reportId,startupId:p.startupId,observedAt:new Date(observed).toISOString(),installedVersion:p.installedVersion,candidateVersion:p.candidateVersion,result:p.result,failureCategory:p.failureCategory},d=await digest(normalized),rows=current.reportReceipts??[],existing=rows.find(r=>r.reporterId===reporterId&&r.reportId===p.reportId);
 if(existing){if(existing.digest!==d)bad('Report ID reused with different content',409);return {state:current,receipt:{accepted:true,duplicate:true,reportId:p.reportId,diagnosis:existing.skillDiagnosis==='requested'?'already-recorded':existing.skillDiagnosis??'none',executionPermit:false}}}
 const k=skillDiagnosticKey(p),prior=k&&rows.find(r=>r.reporterId===reporterId&&r.reportId===k),diagnosis=k?(prior?'already-recorded':'requested'):'none',state=structuredClone(current);state.reportReceipts??=[];const eventId=prior?.eventId??uuid();
 // No additional event or diagnostic dispatch for repeated distinct-startup failure.
 // The receipt requests a separate nonblocking local diagnosis, not an issue or actual dispatch.
 if(!prior){state.events.push({id:eventId,projectId:p.projectId,type:'agent.skill.version',summary:p.result==='check_failed'?'Workbench skill check needs separate non-blocking diagnosis':'Workbench skill startup observation recorded',createdAt:now,observedAt:normalized.observedAt,evidenceUrl:'',reporterId,reporterLabel,skillVersion:{installedVersion:p.installedVersion,candidateVersion:p.candidateVersion,result:p.result,failureCategory:p.failureCategory,advisory:true,authority:'agent-observation',diagnosis}});if(k)state.reportReceipts.push({reportId:k,reporterId,digest:await digest(k),eventId,createdAt:now,skillDiagnosis:'requested'})}
 state.reportReceipts.push({reportId:p.reportId,reporterId,digest:d,eventId,createdAt:now,skillDiagnosis:diagnosis});state.revision++;return {state,receipt:{accepted:true,duplicate:false,reportId:p.reportId,diagnosis,executionPermit:false}};
}
