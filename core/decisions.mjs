import {APIError} from "./state.mjs";

/**
 * Read-only projection of recorded review preferences, never owner workspace state.
 * A total order by (decision time, review id) prevents same-millisecond decisions from being skipped.
 */
export function decisionQuery(grant,url){
 if(!grant||(grant.projects!=="all"&&!Array.isArray(grant.projects)))throw new APIError("Reader not configured",403);
 const q=url.searchParams;
 if([...q.keys()].some(k=>!["after","afterId","limit"].includes(k)))throw new APIError("Unsupported query");
 const after=q.get("after"),afterId=q.get("afterId")??"";
 if(afterId&&!after)throw new APIError("afterId requires after");
 if(afterId.length>240||!/^[-a-z0-9_.:]*$/i.test(afterId))throw new APIError("Invalid cursor ID");
 const boundary=after?Date.parse(after):-Infinity;
 if(after&&(!/Z$/.test(after)||!Number.isFinite(boundary)))throw new APIError("Invalid cursor timestamp");
 const rawLimit=q.get("limit")??"50";
 if(!/^[1-9][0-9]{0,2}$/.test(rawLimit)||Number(rawLimit)>100)throw new APIError("Limit must be 1–100");
 const limit=Number(rawLimit);
 return {after:after?new Date(boundary).toISOString():null,boundary,afterId,limit};
}
export function decisionInbox(state,grant,url){
 const {boundary,afterId,limit}=decisionQuery(grant,url);
 const entries=[];
 for(const r of state.reviews){
  if(r.status!=="decided"||!r.decision||!(grant.projects==="all"||grant.projects.includes(r.projectId)))continue;
  const d=r.decision,t=Date.parse(d.createdAt),p=state.projects.find(x=>x.id===r.projectId),option=r.options.find(o=>o.id===d.optionId);
  if(!p||!option||!Number.isFinite(t))continue;
  if(t<boundary||t===boundary&&r.id<=afterId)continue;
  entries.push({reviewId:r.id,projectId:p.id,projectName:p.name,title:r.title,optionId:d.optionId,optionLabel:option.label,grade:d.grade,notes:d.notes,decidedAt:new Date(t).toISOString(),reviewPath:"/#reviews/"+encodeURIComponent(r.id)});
 }
 entries.sort((a,b)=>Date.parse(a.decidedAt)-Date.parse(b.decidedAt)||(a.reviewId<b.reviewId?-1:a.reviewId>b.reviewId?1:0));
 const decisions=entries.slice(0,limit),last=decisions.at(-1);
 return {decisions,nextCursor:last?{after:last.decidedAt,afterId:last.reviewId}:null,hasMore:entries.length>limit};
}
