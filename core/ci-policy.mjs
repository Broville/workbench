// Owner policy describes eligible verification routes, never machine permissions,
// provider status, workflow changes or authority to execute a runner.
import {APIError} from "./state.mjs";
const fail=(message,status=400)=>{throw new APIError(message,status)};
const exactKeys=(x,allowed)=>{if(!x||typeof x!=="object"||Array.isArray(x)||Object.keys(x).some(k=>!allowed.includes(k)))fail("Invalid CI policy fields")};
export const CI_LANES=["standardLinux","linux","macos","windows"];
const defaultRoute=()=>({github:true,local:true,priority:"github"});
export function defaultCIPolicy(){return {revision:0,standardLinux:defaultRoute(),compatibility:{linux:{required:false,...defaultRoute()},macos:{required:false,...defaultRoute()},windows:{required:false,...defaultRoute()}}};}
export const effectiveCIPolicy=p=>p.ciPolicy??defaultCIPolicy();
function route(x,optional=false){
 exactKeys(x,["github","local","priority",...optional?["required"]:[]]);
 if(typeof x.github!=="boolean"||typeof x.local!=="boolean"||!["github","local"].includes(x.priority)||optional&&typeof x.required!=="boolean")fail("Invalid CI runner selection");
 return {...optional?{required:x.required}:{},github:x.github,local:x.local,priority:x.priority};
}
export function configureCI(project,input,now){
 exactKeys(input,["projectId","policyRevision","standardLinux","compatibility"]);
 const current=effectiveCIPolicy(project);
 if(!Number.isSafeInteger(input.policyRevision)||input.policyRevision!==current.revision)fail("CI policy changed; review current configuration",409);
 exactKeys(input.compatibility,["linux","macos","windows"]);
 project.ciPolicy={revision:current.revision+1,standardLinux:route(input.standardLinux),compatibility:Object.fromEntries(["linux","macos","windows"].map(os=>[os,route(input.compatibility[os],true)])),updatedAt:now,authority:"authenticated-instance-owner"};
}
// A pure advisory planner for one exact candidate. Independent observations are
// inputs; it cannot execute jobs, grant access, change settings or report CI pass.
export function planCI(policy,input){
 const p=policy??defaultCIPolicy(),out=[];
 exactKeys(input,["head","tree","checks","observations","runners","requirementsVerified"]);
 const sha=v=>typeof v==="string"&&/^[a-f0-9]{40}$/.test(v);
 if(!sha(input.head)||!sha(input.tree)||!Array.isArray(input.checks)||!Array.isArray(input.observations)||!Array.isArray(input.runners)||input.requirementsVerified!==true)fail("Exact candidate and independently verified requirement inventory needed",409);
 const checks=input.checks,keys=new Set();
 for(const c of checks){
  exactKeys(c,["id","lane","os","command","required","providerRequired"]);
  if(typeof c.id!=="string"||!c.id||keys.has(c.id)||!CI_LANES.includes(c.lane)||c.os!==(c.lane==="standardLinux"?"linux":c.lane)||typeof c.command!=="string"||!c.command.trim()||typeof c.required!=="boolean"||typeof c.providerRequired!=="boolean")fail("Check must have exact identity, lane, OS and command");
  keys.add(c.id);
 }
 const needed=lane=>lane==="standardLinux"||p.compatibility[lane]?.required===true;
 const eligible=(r,c)=>r&&r.os===c.os&&r.kind&&["github","local"].includes(r.kind)&&r.online===true&&r.toolchain===true&&r.resources===true&&r.authorized===true&&r.permissionSatisfied===true&&r.paid===false&&typeof r.runnerId==="string"&&!!r.runnerId&&typeof r.location==="string"&&!!r.location;
 const exact=(o,c)=>o.checkId===c.id&&o.head===input.head&&o.tree===input.tree&&o.os===c.os&&o.command===c.command&&["github","local"].includes(o.kind)&&o.verified===true&&typeof o.runnerId==="string"&&!!o.runnerId&&typeof o.location==="string"&&!!o.location&&typeof o.evidenceUrl==="string"&&/^https:\/\//.test(o.evidenceUrl);
 const requiredLanes=CI_LANES.filter(needed);
 for(const lane of requiredLanes)if(!checks.some(c=>c.lane===lane))out.push({lane,status:"blocked",reason:"Required lane has no independently verified check definition"});
 for(const c of checks.filter(c=>needed(c.lane)||c.required||c.providerRequired)){
  const route=c.lane==="standardLinux"?p.standardLinux:p.compatibility[c.lane],e=input.observations.filter(o=>exact(o,c));
  const result=(status,reason,extra={})=>out.push({checkId:c.id,lane:c.lane,os:c.os,status,reason,...extra});
  // A real failure cannot be hidden by switching to another runner.
  if(e.some(o=>o.status==="failed"&&o.executed===true)){result("blocked","Actual exact candidate check failed; resolve failure, do not fall back");continue;}
  const success=e.find(o=>o.status==="passed"&&o.executed===true&&(!c.providerRequired||o.kind==="github"&&o.providerCheckVerified===true));
  if(success){result("reuse","Exact successful evidence already exists",{kind:success.kind,location:success.location,evidenceUrl:success.evidenceUrl});continue;}
  if(e.some(o=>["running","queued"].includes(o.status))){result("pending","Exact check is already queued or running; no duplicate execution");continue;}
  const order=route.priority==="local"?["local","github"]:["github","local"];
  const available=order.filter(k=>route[k]&&(!c.providerRequired||k==="github")&&input.runners.some(r=>r.kind===k&&eligible(r,c))&&!e.some(o=>o.kind===k&&o.status==="unavailable"&&o.executed===false));
  if(!available.length){result("blocked",c.providerRequired?"Required provider check cannot be replaced; no authorized eligible GitHub runner":"No enabled, authorized, compatible runner available for required "+c.os);continue;}
  const kind=available[0],runner=input.runners.find(r=>r.kind===kind&&eligible(r,c));result("recommend",kind===order[0]?"Preferred eligible runner":"Qualified alternate; preferred unavailable or disabled",{kind,runnerId:runner.runnerId,location:runner.location});
 }
 return {head:input.head,tree:input.tree,policyRevision:p.revision,checks:out,executionPermit:false,approval:false,providerStatusWritten:false};
}
