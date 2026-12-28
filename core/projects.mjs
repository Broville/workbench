import {APIError} from "./state.mjs";
const invalid=message=>{throw new APIError(message);};
export function providerIdentity(value){
 if(value===undefined||value===null)return null;
 if(!value||typeof value!=="object"||Array.isArray(value)||Object.keys(value).some(k=>!["provider","externalId"].includes(k)))invalid("Invalid provider identity");
 const provider=typeof value.provider==="string"?value.provider.trim().toLowerCase():"";
 const externalId=typeof value.externalId==="string"?value.externalId.trim():"";
 if(!/^[a-z][a-z0-9-]{0,31}$/.test(provider)||!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,159}$/.test(externalId))invalid("Provide a stable provider and provider-native project ID");
 if(provider==="github"&&!/^[1-9][0-9]{0,19}$/.test(externalId))invalid("GitHub identity must be the numeric repository ID, not its name");
 return {provider,externalId};
}
export function identityKey(identity){return identity?JSON.stringify([identity.provider,identity.externalId]):null;}
export function registerSource(project,p,projects,now){
 const next=p.identity===undefined?project.identity??null:providerIdentity(p.identity);
 if(project.identity&&identityKey(next)!==identityKey(project.identity))throw new APIError("Registered provider identity is immutable",409);
 if(next&&projects.some(x=>x.id!==project.id&&identityKey(x.identity)===identityKey(next)))throw new APIError("Provider project is already registered",409);
 if(next){
  if(next.provider==="github"){
   let u;try{u=new URL(project.sourceUrl);}catch{invalid("GitHub project needs a repository source URL");}
   if(u.protocol!=="https:"||u.hostname!=="github.com"||u.port||u.username||u.password||u.search||u.hash||!/^\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/?$/.test(u.pathname))invalid("GitHub source must be an HTTPS repository URL");
   const names=u.pathname.split("/").filter(Boolean);
   if(names.some(n=>n==="."||n===".."||!n.length))invalid("Invalid GitHub repository URL");
  }else if(next.provider!=="local"&&!project.sourceUrl)invalid("Registered hosted projects need an HTTPS source link");
  project.identity=next;
 }
 // Owner-attested source evidence never implies an external provider verification.
 if(p.sourceEvidenceUrl!==undefined){
  const evidenceUrl=p.sourceEvidenceUrl;
  if(evidenceUrl){
   if(!next)invalid("Source evidence requires a registered provider identity");
   if(typeof evidenceUrl!=="string"||evidenceUrl.length>2048)invalid("Invalid source evidence URL");
   let u;try{u=new URL(evidenceUrl);}catch{invalid("Invalid source evidence URL");}
   if(u.protocol!=="https:"||u.username||u.password)invalid("Source evidence must use HTTPS");
   project.sourceReceipt={sourceUrl:project.sourceUrl,identity:next,evidenceUrl:u.href,observedAt:now,provenance:"owner-attested"};
  }else delete project.sourceReceipt;
 }
 if(project.sourceReceipt&&(project.sourceReceipt.sourceUrl!==project.sourceUrl||identityKey(project.sourceReceipt.identity)!==identityKey(next)))delete project.sourceReceipt;
 return project;
}
