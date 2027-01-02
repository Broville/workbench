import {reviewHistoryIndex} from "../core/review-history.mjs";
import {APIError} from "../core/state.mjs";
const categories=[["issues","issue_draft"],["pmReviews","pm_testing"],["questions","question"],["reviews","visual"]];
const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
const key=(kind,r)=>JSON.stringify([kind,r.id,kind==="issue_draft"?r.draftRevision:kind==="visual"?r.draftRevision??1:r.revision??1]);
const format=n=>String.fromCharCode(65+Math.floor(n/6760000))+String.fromCharCode(65+Math.floor(n/260000)%26)+String.fromCharCode(65+Math.floor(n/10000)%26)+"-"+String(n%10000).padStart(4,"0");
const random=()=>{const a=crypto.getRandomValues(new Uint32Array(1))[0];return a%175760000};
async function allocate(db,kind,r,generate){
 const k=key(kind,r);let row=await stmt(db,"SELECT display_id FROM workbench_review_ids WHERE scope_key=?",k).first();if(row)return row.display_id;
 for(let n=0;n<24;n++){
  const display=format(generate());await stmt(db,"INSERT OR IGNORE INTO workbench_review_ids(scope_key,display_id,project_id,record_id,kind,title,revision) VALUES(?,?,?,?,?,?,?)",k,display,r.projectId,r.id,kind,r.title,kind==="issue_draft"?r.draftRevision:r.revision??r.draftRevision??1).run();
  row=await stmt(db,"SELECT display_id FROM workbench_review_ids WHERE scope_key=?",k).first();if(row)return row.display_id;
 }
 throw new APIError("Review identifier allocation unavailable; retry",503);
}
export async function reviewIdentifiers(db,state,generate=random,{history=true}={}){
 const s=structuredClone(state);if(s.issues)s.issues=s.issues.filter(r=>r.status!=="purged");const keys=categories.flatMap(([field,kind])=>(s[field]||[]).map(r=>key(kind,r)));let saved=[];if(history){saved=(await stmt(db,"SELECT scope_key,display_id,project_id,record_id,kind,title,revision FROM workbench_review_ids").all()).results||[];}else for(let n=0;n<keys.length;n+=80){saved.push(...((await stmt(db,"SELECT scope_key,display_id FROM workbench_review_ids WHERE scope_key IN (SELECT value FROM json_each(?))",JSON.stringify(keys.slice(n,n+80))).all()).results||[]));}const ids=new Map(saved.map(r=>[r.scope_key,r.display_id]));
 for(const [field,kind] of categories)for(const r of s[field]||[])r.displayId=ids.get(key(kind,r))??await allocate(db,kind,r,generate);
 for(const a of s.commandDeck?.attention||[]){const field=categories.find(x=>x[1]===(a.kind==="workshop"?"visual":a.kind))?.[0];const r=s[field]?.find(x=>x.id===a.entityId||x.id===a.id||x.id===a.reviewId||x.id===a.targetId);if(r)a.displayId=r.displayId;}
 if(history&&s.projects&&s.events&&s.commandDeck)s.reviewHistory=reviewHistoryIndex(s,saved);
 return s;
}
export async function lookupReview(db,state,projectId,value){
 if(typeof value!=="string"||!value.trim()||value.length>160)throw new APIError("Invalid review reference");const ref=value.trim(),scoped=Object.fromEntries(categories.map(([field])=>[field,(state[field]||[]).filter(r=>r.projectId===projectId)])),s=await reviewIdentifiers(db,scoped);
 const current=categories.flatMap(([field,kind])=>(s[field]||[]).filter(r=>r.projectId===projectId).map(r=>({id:r.id,kind,displayId:r.displayId,title:r.title,revision:r.draftRevision??r.revision??1,candidate:r.candidate??null,status:r.status})));
 const match=current.filter(r=>r.displayId===ref.toUpperCase()||r.title.toLowerCase()===ref.toLowerCase()&&["pending","draft","changes_requested"].includes(r.status));
 if(match.length>1)throw new APIError("Ambiguous review title; use exact identifier",409);
 if(match.length)return {...match[0],historical:!["pending","draft","changes_requested"].includes(match[0].status)};
 if(/^[A-Z]{3}-[0-9]{4}$/i.test(ref)){const h=await stmt(db,"SELECT * FROM workbench_review_ids WHERE display_id=? AND project_id=?",ref.toUpperCase(),projectId).first();if(h&&h.title&&(state.issues||[]).some(i=>i.id===h.record_id&&i.status==="purged")===false)return {id:h.record_id,kind:h.kind,title:h.title,displayId:h.display_id,revision:h.revision,historical:true};}
 throw new APIError("Scoped review reference not found",404);
}
