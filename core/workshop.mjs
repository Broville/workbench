import {APIError} from "./state.mjs";
import {isRaster} from "./attachment-validation.mjs";
const fail=(m,s=400)=>{throw new APIError(m,s)};
const str=(v,n,max,required=false)=>{if(v===undefined)v="";if(typeof v!=="string"||v.length>max||required&&!v.trim())fail("Invalid "+n);return v.trim()};
const id=(v,n)=>{if(typeof v!=="string"||!(/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,159}$/.test(v)))fail("Invalid "+n);return v};
const allow=(p,fields)=>{if(!p||typeof p!=="object"||Array.isArray(p)||Object.keys(p).some(k=>!fields.includes(k)))fail("Unsupported workshop field")};
const grades=new Set(["","A++","A+","A","A-","B+","B","B-","C+","C","C-","D+","D","D-","F"]);
const optionId=()=> "V-"+crypto.randomUUID().toUpperCase();
export function boundArtifacts(s,refs,scope,{legacy=false,reuse=[]}={}){
 if(refs===undefined)return [];
 if(!Array.isArray(refs)||refs.length>5||new Set(refs).size!==refs.length)fail("Provide up to five distinct private attachment references");
 return refs.map(ref=>{
  id(ref,"artifact ID");const meta=(s.artifacts||[]).find(a=>a.id===ref&&a.ownerNamespace==="instance-owner"),b=(s.artifactBindings||[]).find(a=>a.id===ref);
  if(!meta)fail("Unknown private artifact reference");
  if(!b){if(legacy)return ref;fail("Attachment bytes are not verified and sealed",409)}
  if(!b.verified||b.scope.projectId!==scope.projectId||(!reuse.includes(ref)&&(b.scope.kind!==scope.kind||b.scope.sourceId!==scope.sourceId)))fail("Attachment belongs to another source scope",403);
  return ref
 })
}
export const workshopTypes=["review.workshop_save","review.workshop_publish","review.workshop_rate","review.workshop_decide"];
export const isWorkshopAction=t=>workshopTypes.includes(t);
const review=(s,k)=>{const r=s.reviews.find(x=>x.id===k&&x.mode==="workshop");if(!r)fail("Workshop review not found",404);return r};
const current=(r,p)=>{if(r.draftRevision!==p.draftRevision)fail("Workshop revision changed",409)};
function ratings(r,input){
 if(input===undefined)return [];
 if(!Array.isArray(input)||input.length>r.options.length)fail("Invalid option ratings");
 const seen=new Set();return input.map(x=>{allow(x,["optionId","grade","notes"]);if(seen.has(x.optionId)||!r.options.some(o=>o.id===x.optionId))fail("Duplicate or unknown rated option");seen.add(x.optionId);const grade=str(x.grade,"grade",3);if(!grades.has(grade))fail("Unsupported grade");return {optionId:x.optionId,grade,notes:str(x.notes,"option notes",3000)}})
}
export function applyWorkshop(s,type,p,now){
 if(type==="review.workshop_save"){
  allow(p,["projectId","draftId","draftRevision","title","description","previousReviewId","options","artifactIds"]);
  const project=s.projects.find(x=>x.id===p.projectId);if(!project)fail("Project not found",404);
  const draftId=id(p.draftId,"workshop draft ID"),rid="workshop:"+draftId,existing=s.reviews.find(r=>r.id===rid);
  let r=existing,previous;const prior=existing?structuredClone(existing):null;
  if(existing){if(r.mode!=="workshop"||r.projectId!==project.id||r.status!=="draft"||r.previousReviewId!==(p.previousReviewId??null))fail("Workshop draft identity or status changed",409);current(r,p);if(r.previousReviewId){previous=review(s,r.previousReviewId);if(previous.nextReviewId!==r.id||previous.projectId!==r.projectId)fail("Workshop revision lineage changed",409)}}
  else{
   if(p.draftRevision!==0)fail("Unknown draft revision",409);
   if(p.previousReviewId){previous=review(s,p.previousReviewId);if(previous.projectId!==project.id||previous.nextReviewId||!["pending","decided"].includes(previous.status))fail("Prior workshop cannot be revised again",409)}
   r={id:rid,projectId:project.id,mode:"workshop",rootReviewId:previous?.rootReviewId??rid,previousReviewId:previous?.id??null,iteration:previous?previous.iteration+1:1,draftId,draftRevision:0,status:"draft",options:[],artifactIds:[],decision:null,createdAt:now};
  }
  if(!Array.isArray(p.options)||p.options.length>5)fail("Provide zero to five workshop draft options");
  const scope={projectId:project.id,kind:"review",sourceId:draftId};
  const reuse=[...(r.options||[]).map(o=>o.artifactId),...(r.artifactIds||[]),...(previous?.options||[]).map(o=>o.artifactId),...(previous?.artifactIds||[])].filter(Boolean);
  // When resuming a saved revision, retained previous artifact refs remain valid by exact id.
  const refs=[];const seen=new Set();s.visualOptions??=[];
  const opts=p.options.map(x=>{allow(x,["label","description","artifactId"]);const aid=id(x.artifactId,"option artifact");if(seen.has(aid))fail("Each option requires a distinct raster artifact");seen.add(aid);boundArtifacts(s,[aid],scope,{reuse});const binding=s.artifactBindings.find(b=>b.id===aid);if(!isRaster(binding.mime)||!binding.width||!binding.height)fail("Workshop option needs verified original raster");
    const prior=r.options.find(o=>o.artifactId===aid),vid=prior?.id??optionId();
    if(!prior){if(s.visualOptions.some(v=>v.id===vid))fail("Visual ID collision; retry",409);s.visualOptions.push({id:vid,reviewId:rid,artifactId:aid,createdAt:now})}
    refs.push(aid);return {id:vid,visualId:vid,label:str(x.label,"option label",160,true),description:str(x.description,"option description",1500),artifactId:aid,mediaUrl:"/api/attachments/files/"+aid,width:binding.width,height:binding.height}
  });
  r.title=str(p.title,"workshop title",160,true);r.description=str(p.description,"workshop description",3000);r.options=opts;r.artifactIds=boundArtifacts(s,p.artifactIds||[],scope,{reuse});r.draftRevision++;r.updatedAt=now;
  if(!existing){s.reviews.push(r);if(previous){previous.nextReviewId=r.id;if(previous.status==="pending")previous.status="superseded"}}
  return {projectId:r.projectId,summary:"Workshop draft saved · revision "+r.draftRevision,context:{entityId:r.id,title:r.title,status:r.status,...prior?{prior}:{}}}
 }
 const r=review(s,p.id);current(r,p);
 if(type==="review.workshop_publish"){
  allow(p,["id","draftRevision"]);if(r.status!=="draft"||r.options.length<2)fail("Workshop needs two or more verified options",409);r.status="pending";r.publishedAt=now;
 }else if(type==="review.workshop_rate"){
  allow(p,["id","draftRevision","ratingRevision","ratings","optionId","notes"]);if((r.ratingRevision??0)!==p.ratingRevision)fail("Workshop ratings changed",409);if(r.status!=="pending")fail("Workshop is not awaiting review",409);
  const chosen=p.optionId??"";if(chosen&&!r.options.some(o=>o.id===chosen))fail("Unknown selected direction");
  r.ratingDraft={ratings:ratings(r,p.ratings),optionId:chosen,notes:str(p.notes,"review notes",3000),savedAt:now};r.ratingRevision=(r.ratingRevision??0)+1;
 }else if(type==="review.workshop_decide"){
  allow(p,["id","draftRevision","ratingRevision","optionId","ratings","notes"]);if((r.ratingRevision??0)!==p.ratingRevision)fail("Workshop ratings changed",409);if(r.status!=="pending"||!r.options.some(o=>o.id===p.optionId))fail("Review already decided or exact direction missing",409);
  const recorded=ratings(r,p.ratings),selected=recorded.find(x=>x.optionId===p.optionId);r.decision={optionId:p.optionId,grade:selected?.grade??"",notes:str(p.notes,"review notes",3000),ratings:recorded,createdAt:now};r.status="decided";
 }else fail("Unsupported workshop action");
 r.updatedAt=now;
 return {projectId:r.projectId,summary:type==="review.workshop_decide"?"Visual direction recorded; no code approval":type==="review.workshop_rate"?"Workshop ratings draft saved":"Workshop review requested",context:{entityId:r.id,title:r.title,status:r.status}}
}
