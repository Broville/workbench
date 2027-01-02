import {approvalActionDigest,approvalReceiptIdentity,approvalReceiptURL,compactApprovalType,matchesApprovalReceipt} from './action-reconcile.mjs';
import {deliveryPhases,currentEnvironmentLabel} from './delivery-workflow.mjs';
import {apiAccessPanel} from './api-access.js';
import {markdownBlock} from "./markdown.mjs";
'use strict';
import {actionKey} from './action-keys.mjs';
import {managerOffice,managerOfficeView} from './manager-office.mjs';
import {attachmentPicker,sizeLabel,raster} from './attachments.mjs';
import {activityGroups,projectPalette,pendingReviewEntries} from './activity.mjs';
import {workshopListEntries} from './workshop-list.mjs';
import {pmLinkKind,evidenceBinding,attachmentPreviewKind,decodeVerifiedEvidence} from './pm-evidence.mjs';
const $ = id => document.getElementById(id);
const icons = {
  today:'<path d="M4 6h16v14H4zM4 10h16M8 3v5M16 3v5"/><path d="M8 14h2m4 0h2m-8 3h2"/>',
  projects:'<path d="M3 7h7l2-3h9v16H3z"/><path d="M3 9h18"/>',
  reviews:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16M7 12l2 2m5-1 2 2 3-4"/>',
  workshops:'<path d="M3 4h18v12H9l-6 5zM7 8h10m-10 4h7"/>',
  activity:'<path d="M3 12h4l3-7 4 14 3-7h4"/>',
  issues:'<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>',
  capture:'<path d="M12 4v16M4 12h16"/>',
  refresh:'<path d="M20 7v5h-5M4 17v-5h5"/><path d="M5 8a8 8 0 0 1 14-1l1 5M4 12l1 5a8 8 0 0 0 14-1"/>',
  download:'<path d="M12 3v13m-5-5 5 5 5-5M5 20h14"/>',
  close:'<path d="m6 6 12 12M18 6 6 18"/>',
  arrow:'<path d="M4 12h15m-6-6 6 6-6 6"/>',
  external:'<path d="M13 5h6v6m0-6-8 8M19 13v6H5V5h6"/>',
  chevron:'<path d="m9 6 6 6-6 6"/>'
};
const routes = [{id:'manager',name:'Manager’s Office',mobile:'Manager'}, {id:'today',name:'Command Deck',mobile:'Command Deck'},{id:'projects',name:'Projects',mobile:'Projects'},{id:'issues',name:'Issue Library',mobile:'Issues'},{id:'reviews',name:'Review Studio',mobile:'Review'},{id:'workshops',name:'Workshop',mobile:'Workshop'},{id:'activity',name:'Activity',mobile:'Activity'}];
const states = ['queued','running','waiting','blocked','verified','paused'];
const grades = ['','A++','A+','A','A-','B+','B','B-','C+','C','C-','D','F'];
let legacyCapture=false,showArchivedNotes=false,managerSection='today',managerPatchProject='all';
let data = null, online = false, busy = false, problem = '', current = 'today', selectedReview = '', selectedHistory = '', selectedWorkshop = '', detailRoute = null, requestSerial = 0, noticeTimer, query = '', projectFilter = 'all', issueProject = '';
const pendingApprovalKey='workbench.pending-approvals.v1';
const pendingApprovals=new Map(),pendingApprovalChecks=new Set(),pendingApprovalAttempts=new Map();
try{const rows=JSON.parse(sessionStorage.getItem(pendingApprovalKey)||'[]');if(Array.isArray(rows))for(const x of rows.slice(0,8))if(approvalReceiptIdentity(x?.id,x?.digest))pendingApprovals.set(x.id,x.digest);}catch{}
function persistApprovalIdentity(){try{sessionStorage.setItem(pendingApprovalKey,JSON.stringify([...pendingApprovals].map(([id,digest])=>({id,digest}))));}catch{}}
function forgetApprovalIdentity(id){pendingApprovals.delete(id);pendingApprovalAttempts.delete(id);persistApprovalIdentity();}
async function inspectApprovalOutcome(id,digest){const r=await fetch(approvalReceiptURL(id,digest),{credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json'},signal:AbortSignal.timeout(6000)});if(r.status===409)return 'conflict';if(!r.ok)return 'unknown';const receipt=await r.json();return matchesApprovalReceipt(receipt,id,digest)?'committed':'unknown';}
async function recoverApprovals(){for(const [id,digest] of pendingApprovals){if(pendingApprovalChecks.has(id))continue;const attempts=pendingApprovalAttempts.get(id)||0;if(attempts>=3)continue;pendingApprovalChecks.add(id);pendingApprovalAttempts.set(id,attempts+1);try{const outcome=await inspectApprovalOutcome(id,digest);if(outcome==='committed'){forgetApprovalIdentity(id);toast('Approval saved.');if(!busy)void load({quiet:true});}else if(outcome==='conflict'){forgetApprovalIdentity(id);toast('Approval confirmation conflicted. Review the current scope.',true);}else if(attempts===0){toast('Previous approval outcome unknown. Checking confirmation.',true);}}catch{}finally{pendingApprovalChecks.delete(id);}}}
const drafts = new Map();
const draftStorageKey=k=>'workbench.session.draft.'+k;
const dget=(key,fallback={})=>{if(drafts.has(key))return drafts.get(key);try{const v=JSON.parse(sessionStorage.getItem(draftStorageKey(key))||'null');if(v&&typeof v==='object'){drafts.set(key,v);return v;}}catch{}return fallback;};
const dset=(key,patch)=>{const value={...dget(key),...patch};drafts.set(key,value);try{sessionStorage.setItem(draftStorageKey(key),JSON.stringify(value));}catch{}};
const dclear=key=>{drafts.delete(key);try{sessionStorage.removeItem(draftStorageKey(key));}catch{}};
function el(tag,attrs={},...children){
  const e=document.createElement(tag);
  for(const [k,v] of Object.entries(attrs)){
    if(v==null||v===false)continue;
    if(k==='class')e.className=v;
    else if(k==='text')e.textContent=String(v);
    else if(k.startsWith('on')&&typeof v==='function')e.addEventListener(k.slice(2).toLowerCase(),v);
    else if(k==='htmlFor')e.htmlFor=v;
    else if(k==='checked'||k==='selected'||k==='disabled'||k==='required')e[k]=Boolean(v);
    else if(k==='value')e.value=String(v);
    else e.setAttribute(k,v===true?'':String(v));
  }
  for(const child of children.flat(Infinity)){
    if(child==null||child===false)continue;
    e.append(child instanceof Node?child:document.createTextNode(String(child)));
  }
  return e;
}
function icon(name){
  const n=document.createElementNS('http://www.w3.org/2000/svg','svg');
  n.setAttribute('viewBox','0 0 24 24');n.setAttribute('class','nav-icon');n.setAttribute('aria-hidden','true');
  // The only markup assigned directly is this fixed, source-owned icon dictionary.
  n.innerHTML=icons[name]||icons.arrow;
  return n;
}
function button(label,action,{kind='',symbol='',title='',disabled=false}={}){
  return el('button',{type:'button',class:kind,title:title||undefined,disabled,onClick:action},symbol?icon(symbol):null,label);
}
function link(label,href,kind=''){
  const safe=safeURL(href);
  return safe ? el('a',{class:kind,href:safe,target:'_blank',rel:'noopener noreferrer',referrerpolicy:'no-referrer'},label,kind==='button-link'?icon('external'):null) : null;
}
function safeURL(raw){
  if(typeof raw!=='string'||!raw.trim()||raw.length>2048)return '';
  try{
    const u=new URL(raw,location.origin);
    if(u.username||u.password)return '';
    if(u.origin===location.origin && ['http:','https:'].includes(u.protocol))return u.href;
    return u.protocol==='https:'?u.href:'';
  }catch{return '';}
}
function dateTime(value,opts={}){const t=new Date(value);return Number.isFinite(t.getTime())?t.toLocaleString(undefined,opts):'Unknown date';}
function when(value){const t=new Date(value);if(!Number.isFinite(t.getTime()))return 'Unknown time';
  const age=Date.now()-t.getTime();if(age>=0&&age<60000)return 'Just now';if(age>=0&&age<3600000)return Math.floor(age/60000)+'m ago';if(age>=0&&age<86400000)return Math.floor(age/3600000)+'h ago';
  return dateTime(value,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
}
function project(id){return data?.projects.find(x=>x.id===id);}
function projectName(id){return id?project(id)?.name||'Unknown project':'Unassigned';}
function wsStatus(w){if(w.status!=='running')return w.status;const o=w.observation;return o?.effectiveStatus==='running' && Number.isFinite(Date.parse(o.expiresAt)) && Date.now()<Date.parse(o.expiresAt)?'running':'stale';}
const lanes={needs_review:"Needs Review",working:"Working",verifying:"Verifying",queued:"Queued",deploying:"Deploying",blocked:"Blocked",on_hold:"On Hold",idle:"Idle",shelved:"Shelved"};
function activeWorker(p){return online&&!!p?.lifecycle?.activeWorker&&Number.isFinite(Date.parse(p.worker?.leaseExpiresAt))&&Date.now()<Date.parse(p.worker.leaseExpiresAt);}
const legacyLane={needs_me:"needs_review",actively_working:"working",verification_pending:"verifying",waiting:"queued",releasing:"deploying",completed:"idle",on_hold:"on_hold",shelved:"shelved"};
function catalog(key){return data?.statusCatalog?.[key]||{key,label:lanes[key]||({closed:"Closed",canceled:"Canceled"})[key]||"Verifying",tone:({needs_review:"pending",working:"running",verifying:"stale",queued:"waiting",deploying:"pending",blocked:"blocked",on_hold:"paused",closed:"complete",canceled:"paused",idle:"waiting",shelved:"shelved"})[key]||"stale"};}
function projectLane(p){const key=p?.presentationStatus?.key||legacyLane[p?.lifecycle?.lane]||(p?.status==="shelved"?"shelved":"verifying");return key==="working"&&!activeWorker(p)?"verifying":key;}
function statusBadge(value){const v=catalog(typeof value==="string"?value:value?.key);return el("span",{class:"status "+v.tone,"data-lifecycle-status":v.key,text:v.label});}
function projectBadge(p){return statusBadge(projectLane(p));}
function projectReason(p){if(projectLane(p)==="verifying"&&p.presentationStatus?.key==="working")return online?"Worker lease expired; retained ownership needs reconciliation":"Cannot verify current worker lease while disconnected";return p.presentationStatus?.reason||p.lifecycle?.reason||"No verified worker lease";}
function status(s){return s==="pending"?statusBadge("needs_review"):el("span",{class:"row-meta",text:({decided:"Decision Recorded",answered:"Response Recorded",approved:"Approved",superseded:"Superseded"})[s]||catalog(({queued:"queued",running:"verifying",blocked:"blocked",paused:"on_hold",stale:"verifying",verified:"verifying",draft:"queued"})[s]||"verifying").label});}
function issueBadge(i){const p=project(i.projectId),k=i.presentationStatus?.key||({draft:"needs_review",closed:"closed",retired:"canceled",superseded:"canceled",open:"queued",approved:"queued",changes_requested:"queued"})[i.status]||"verifying";return statusBadge(k==="working"&&!activeWorker(p)?"verifying":k);}
function progressBadge(w){return statusBadge(w.presentationStatus?.key==="working"&&!activeWorker(project(w.projectId))?"verifying":w.presentationStatus?.key||projectLane(project(w.projectId)));}
function sorted(list,field='createdAt'){return [...list].reverse().sort((a,b)=>(Date.parse(b[field])||0)-(Date.parse(a[field])||0));}
function prioritizedWork(list){const priority={blocked:0,running:1,stale:2,waiting:3,queued:4};return sorted(list,'updatedAt').sort((a,b)=>(priority[wsStatus(a)]??5)-(priority[wsStatus(b)]??5));}
function routeHref(name,id=''){return '#'+(id&&name!==current?current+'/detail/'+name:name)+(id?'/'+encodeURIComponent(id):'');}
function page(name,id=''){const href=routeHref(name,id);if(location.hash===href&&id){void load({quiet:true});return;}location.hash=href;}
function parseRoute(){const [r,...rest]=location.hash.replace(/^#/,'').split('/');legacyCapture=r==='capture';current=routes.some(x=>x.id===r)?r:'today';selectedReview='';selectedHistory='';selectedWorkshop='';detailRoute=null;try{const kind=rest[0]==='detail'?rest[1]:current;const id=decodeURIComponent((rest[0]==='detail'?rest.slice(2):rest).join('/'));if(id&&routes.some(x=>x.id===kind)){detailRoute={kind,id};if(kind==='reviews')selectedReview=id;if(kind==='activity')selectedHistory=id;if(kind==='workshops')selectedWorkshop=id;}}catch{}}
const navRaster={today:'command-deck',projects:'projects',issues:'issues',reviews:'review',workshops:'workshops',activity:'activity'};
function navigationGlyph(id){return el('img',{class:'navigation-raster',src:'/assets/nav-'+navRaster[id]+'.png',width:28,height:28,alt:'','aria-hidden':'true'});}
function nav(){
  const container=$('mobile-nav');
  document.body.classList.toggle('manager-mode',current==='manager');
  $('manager-entry-mobile').setAttribute('aria-pressed',String(current==='manager'));
  if(current==='manager'){
    const views=[['today','Today','today'],['roadmap','Roadmap','issues'],['decisions','Decisions','reviews'],['completed','Completed','activity'],['patchNotes','Patch Notes','activity']];
    syncChildren(container,views.map(([key,name,glyph])=>el('button',{type:'button',class:'nav-item','aria-label':name,title:name,'aria-current':managerSection===key?'page':undefined,onClick:()=>{managerSection=key;render();void load({quiet:true});window.scrollTo(0,0)}},navigationGlyph(glyph),el('span',{class:'nav-label',text:name}))));
    return;
  }
  const n=data?pendingReviewEntries(data).length:0;
  syncChildren(container,routes.filter(r=>r.id!=='manager').map(r=>el('a',{class:'nav-item',href:routeHref(r.id),'aria-label':r.mobile,title:r.mobile,'aria-current':current===r.id?'page':undefined},navigationGlyph(r.id),el('span',{class:'nav-label',text:r.mobile}),r.id==='reviews'&&n?el('span',{class:'nav-count','aria-label':n+' pending reviews',text:n}):null)));
}
function toast(text,error=false){clearTimeout(noticeTimer);const n=$('notice');n.className='notice'+(error?' error':'');n.textContent=text;n.hidden=false;noticeTimer=setTimeout(()=>n.hidden=true,error?9000:3500);}
function connection(){const c=$('connection-status');c.className='connection '+(online?'online':problem?'offline':'');c.lastElementChild.textContent=online?'Connected':problem?'Disconnected':'Connecting…';}
function setProblem(message){problem=message;online=false;connection();}
function validateState(x){if(!x||x.schemaVersion!==1||!Number.isInteger(x.revision)||!['projects','workstreams','reviews','captures','events'].every(k=>Array.isArray(x[k])))throw Error('The service returned an unexpected state format.');return x;}
let workspaceFlight=null,workspaceQueued=false,workspaceLegacy=false;
function requestedWorkspaceView(){if(current==='manager'&&['completed','patchNotes'].includes(managerSection))return 'activity';if(!detailRoute)return current;const {kind,id}=detailRoute;if(kind==='activity'||!data)return 'detail';if(kind==='reviews'&&!activeReviewReference(id)&&!data?.reviews?.some(r=>r.id===id))return 'detail';if(kind==='issues'&&!data?.issues?.some(i=>i.id===id)&&!project(id))return 'detail';return kind;}
async function load({quiet=false}={}){
  if(busy){workspaceQueued=true;return false;}
  const desired=requestedWorkspaceView();
  if(workspaceFlight){if(workspaceFlight.view!==desired||workspaceFlight.serial!==requestSerial||workspaceFlight.hash!==location.hash)workspaceQueued=true;return workspaceFlight.promise;}
  const serial=++requestSerial;
  const flight={view:desired,serial,hash:location.hash,promise:null};workspaceFlight=flight;
  flight.promise=loadWorkspace({quiet,desired,serial,hash:location.hash}).finally(()=>{workspaceFlight=null;if(workspaceQueued&&!busy){workspaceQueued=false;void load({quiet:true});}});
  return flight.promise;
}
async function loadWorkspace({quiet,desired,serial,hash}){
  
  try{
    const options={credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json'},signal:AbortSignal.timeout(12000)};
    const q=new URLSearchParams({view:desired});if(data?.view===desired&&data.observedAt){q.set('since',String(data.revision));q.set('observedAt',data.observedAt);}
    let r=await fetch(workspaceLegacy?'/api/state':'/api/v3/workspace?'+q,options);
    if(r.status===404&&!workspaceLegacy){workspaceLegacy=true;r=await fetch('/api/state',{...options,signal:AbortSignal.timeout(12000)});}
    if(!r.ok)throw Error('Workspace service unavailable ('+r.status+').');
    const raw=await r.json();
    if(serial!==requestSerial||hash!==location.hash||busy)return false;
    if(raw.unchanged===true){if(raw.schemaVersion!==3||raw.view!==desired||raw.revision!==data?.revision||data.view!==desired)throw Error('Invalid unchanged workspace receipt.');const wasOnline=online;online=true;problem='';connection();if(current==='manager'||!wasOnline)render({quiet:true});if(detailState?.statusDetail&&$('detail-layer').open&&!wasOnline)drawDetail();if(detailRoute&&!detailState)openReviewRoute();if(pendingApprovals.size)void recoverApprovals();return true;}
    const result=validateState(raw);if(!workspaceLegacy&&result.view!==desired)throw Error('Unexpected workspace view.');
    const changed=!data||data.view!==result.view||data.revision!==result.revision||JSON.stringify(data.projects.map(p=>[p.presentationStatus?.key,p.lifecycle?.lane,p.lifecycle?.activeWorker,p.lifecycle?.leaseExpired]))!==JSON.stringify(result.projects.map(p=>[p.presentationStatus?.key,p.lifecycle?.lane,p.lifecycle?.activeWorker,p.lifecycle?.leaseExpired]))||JSON.stringify((data.workshopSessions||[]).map(w=>[w.id,w.responseStatus,w.available]))!==JSON.stringify((result.workshopSessions||[]).map(w=>[w.id,w.responseStatus,w.available]))||!online;
    const previous=data;data=result;online=true;problem='';connection();if(!quiet||changed||current==='manager'){render({quiet:!!previous});if(detailState&&$('detail-layer').open&&detailState.review&&!redirectResolvedReview()){const a=reviewRecord(previous,selectedReview),b=reviewRecord(result,selectedReview);if(JSON.stringify(a)!==JSON.stringify(b)){const target=$('detail-content');if(!target.querySelector('.stale-review-notice'))target.prepend(el('p',{class:'offline-banner stale-review-notice',role:'status',text:'This review changed. Close and reopen to see the current exact scope.'}));for(const form of target.querySelectorAll('form'))form.requiresReconfirmation=true;}}}
    if(detailState?.statusDetail&&$('detail-layer').open&&changed)drawDetail();
    if(detailState?.workshop&&$('detail-layer').open&&!redirectResolvedReview())syncWorkshopChat();
    if(pendingApprovals.size)void recoverApprovals();
    if(detailRoute&&!detailState)openReviewRoute();
    if(!quiet)toast('Connected.');
    return true;
  }catch(e){
    if(serial===requestSerial){setProblem(e.message||'Could not reach the workspace.');render({quiet:!!data});if(detailState?.statusDetail&&$('detail-layer').open)drawDetail();if(!quiet)toast('Refresh failed. Check the connection and try again.',true);}
    return false;
  }finally{if(serial===requestSerial)void 0;}
}
function offlineBanner(){
  if(!problem)return null;
  return el('div',{class:'offline-banner',role:'status'},el('span',{text:data?'Showing the last loaded state. Changes are not queued. Reconnecting automatically.':'Workspace unavailable.'}),button('Retry',()=>load(),{symbol:'refresh'}));
}
function head(title,subtitle,action,date=''){return el('header',{class:'heading'},el('div',{},date?el('div',{class:'date-label',text:date}):null,el('h1',{text:title}),subtitle?el('p',{text:subtitle}):null),action);}
function section(title,content,navName,navText='View all'){return el('section',{class:'section'},el('div',{class:'section-title'},el('h2',{text:title}),navName?el('a',{class:'section-link',href:routeHref(navName)},navText+' →'):null),content);}
function empty(title,copy,action=null){return el('div',{class:'empty'},el('h3',{text:title}),el('p',{text:copy}),action);}
function previewImage(option){
  const safe=safeURL(option.mediaUrl);
  if(!safe)return el('div',{class:'media-missing',text:'Preview unavailable'});
  if(new URL(safe).origin!==location.origin)return el('div',{class:'media-missing'},link('Open External Preview',safe));
  const img=el('img',{src:safe,alt:(option.label||'Review option')+' preview',loading:'lazy',referrerpolicy:'no-referrer'});
  img.addEventListener('error',()=>img.replaceWith(el('div',{class:'media-missing',text:'Preview unavailable'})));
  return img;
}
function smallReview(r){if(r.kind)return structuredTeaser(r);return el('article',{class:'review-teaser'},el('div',{class:'row-meta',text:projectName(r.projectId)+(r.reporterLabel?" · "+r.reporterLabel+" reported":"")}),el('h3',{text:r.title}),r.description?el('p',{text:r.description}):null,el('div',{class:'review-previews'},(r.options||[]).slice(0,2).map(o=>el('figure',{},previewImage(o),el('figcaption',{text:o.label})))),el('a',{class:'button-link',href:routeHref('reviews',r.id)},'Review options',icon('arrow')));}
function workRow(w,{projectVisible=true}={}){
  return el('article',{class:'row'},el('div',{class:'row-main'},el('h3',{text:w.title}),w.nextStep?el('p',{text:w.nextStep}):null,el('div',{class:'meta-line'},statusBadge(wsStatus(w)==="stale"?"verifying":w.presentationStatus?.key||"verifying"),projectVisible?el('span',{class:'row-meta',text:projectName(w.projectId)}):null,el('span',{class:'row-meta',text:when(w.updatedAt)}),w.observation?.reporterLabel?el('span',{class:'row-meta',text:'Reported by '+w.observation.reporterLabel}):null,link('Evidence',w.evidenceUrl))),w.orphanRemovalEligible?button('Remove Orphan',()=>removeOrphanDialog(w),{kind:'row-action',disabled:!online}):null);
}
const activityPrefs={projectColor:true,statusColor:true,raw:false};
try{const saved=JSON.parse(localStorage.getItem("workbench.activity.preferences")||"{}");for(const k of Object.keys(activityPrefs))if(typeof saved[k]==="boolean")activityPrefs[k]=saved[k];}catch{}

function activityControl(key,label){return el("label",{class:"activity-control"},el("input",{type:"checkbox",checked:activityPrefs[key],onChange:e=>{activityPrefs[key]=e.target.checked;try{localStorage.setItem("workbench.activity.preferences",JSON.stringify(activityPrefs));}catch{}render();}}),label);}
function activityStatus(value){return el("span",{class:"activity-status"+(activityPrefs.statusColor?" status-"+value:" neutral"),text:value[0].toUpperCase()+value.slice(1)});}
function eventList(groups,recent=false){
 if(!groups.length)return empty('Nothing recorded','Workspace changes and reported evidence appear here.');
 return el("div",{class:"event-list milestone-list"},groups.map(g=>{
 const e=g.latest;const stripe=activityPrefs.projectColor?projectPalette[e.palette]:"var(--line)";
 const meta=el("div",{class:"milestone-meta"},el("span",{class:"milestone-project",text:e.project}),e.presentationStatus?el("span",{class:"activity-status"+(activityPrefs.statusColor?" status-"+e.presentationStatus.tone:" neutral"),text:e.presentationStatus.label}):activityStatus(e.status),el("span",{class:"row-meta",text:when(e.createdAt)}));

 return el("article",{class:"milestone",style:"--project-color:"+stripe},meta,el("h3",{text:activityPrefs.raw?e.summary:e.title}),!activityPrefs.raw&&e.title!==e.summary?el("p",{class:"milestone-short",text:e.summary}):null,g.events.length>1?el("p",{class:"row-meta",text:g.events.length+" related updates"}):null,button("View Activity Details",()=>openDetail("Activity Details",()=>el("div",{class:"milestone-detail"},el("div",{},el("strong",{text:"What changed"}),el("p",{text:e.summary})),el("div",{},el("strong",{text:"Verification"}),el("p",{text:g.reportedVerification})),el("div",{},el("strong",{text:!recent&&e.currentStep?"Current next step":"Next step"}),el("p",{text:e.nextStep||(!recent?e.currentStep:"")||"Not recorded"})),el("div",{},el("strong",{text:"Evidence"}),g.evidence.length?g.evidence.map((url,i)=>el("p",{},link("Open evidence"+(g.evidence.length>1?" "+(i+1):""),url))):el("p",{text:"No evidence link supplied."})),el("p",{class:"fineprint",text:(e.reporterLabel?"Reported by "+e.reporterLabel+". ":"")+"Links and reported statuses are not independent verification."}),g.events.length>1?el("section",{class:"milestone-raw"},el("h3",{text:"Related History ("+g.events.length+")"}),g.events.map(v=>el("div",{class:"raw-event"},el("span",{class:"row-meta",text:when(v.createdAt)+" · "+v.type}),el("p",{text:v.summary}),link("Evidence",v.evidenceUrl)))):activityPrefs.raw?el("p",{class:"row-meta",text:e.type}):null)),{kind:"text-button"}));
 }));
}
// Use the server's exact counted units. On legacy snapshots derive a minimal
// compatible unit list; only a locally expired/disconnected lease is downgraded.
function statusUnits(){
 const supplied=data.commandDeck?.statusItems;if(Array.isArray(supplied))return supplied;
 return [...(data.issues||[]).filter(i=>!i.batchRootId&&!i.plannedBatchId).map(i=>({id:i.id,kind:"issue",projectId:i.projectId,title:i.title,issueIds:[i.id],presentationStatus:i.presentationStatus||catalog("verifying")})),...data.projects.flatMap(p=>(p.batchAvailability?.plannedBatches||[]).map(b=>({id:b.id,kind:"planned_batch",projectId:p.id,title:"Planned Batch · "+b.issueIds.length+" Issues",issueIds:b.issueIds,presentationStatus:{...catalog(b.blockedReason?"blocked":"queued"),reason:b.blockedReason}})))];
}
function unitKey(u){const k=u.presentationStatus?.key||"verifying";return k==="working"&&!activeWorker(project(u.projectId))?"verifying":k;}
function unitReason(u){return u.presentationStatus?.key==="working"&&unitKey(u)==="verifying"?(online?"Worker lease expired; retained ownership needs reconciliation":"Cannot verify current worker lease while disconnected"):u.presentationStatus?.reason||"";}
function activeProgress(w){const k=w.presentationStatus?.key;if(k==="working"&&!activeWorker(project(w.projectId)))return false;return w.activeEvidence??(w.working===true||!!w.releaseLabel&&["deploying","verifying"].includes(k));}
function statusUnitRow(u){
 const selected=(data.commandDeck?.progress||[]).find(w=>w.id===u.id&&w.projectId===u.projectId);if(selected)return selectedWorkRow(selected,u);
 const planned=u.kind==="planned_batch";return el("article",{class:"row","data-status-item-id":u.id},el("div",{class:"row-main"},el("span",{class:"row-meta",text:projectName(u.projectId)}),el("h3",{text:u.title}),statusBadge(unitKey(u)),unitReason(u)?el("span",{class:"row-meta status-item-reason",text:unitReason(u)}):null,planned?el("span",{class:"row-meta",text:(u.issueIds||[]).map(id=>data.issues?.find(i=>i.id===id)?.title||"Retained member").join(" · ")}):null,el("div",{class:"project-actions"},el("a",{class:"button-link",href:routeHref("issues",planned?u.projectId:u.id),text:planned?"Issue Library":"Open Issue"}))));
}
function statusDetail(key){openDetail(catalog(key).label,()=>{const units=statusUnits().filter(u=>unitKey(u)===key);return units.length?el("div",{class:"row-list"},units.map(statusUnitRow)):empty("No Current Issue Records","");},{statusDetail:true});}
function today(){
  const pending=data.commandDeck?.attention||[],units=statusUnits(),selected=data.commandDeck?.progress||[],actual=selected.filter(activeProgress),activeIds=new Set(actual.map(w=>w.id)),waiting=units.filter(u=>!activeIds.has(u.id)&&(["queued","blocked","on_hold","verifying"].includes(unitKey(u))||unitKey(u)==="needs_review"&&selected.some(w=>w.id===u.id)));
  const stat=(count,label,action,key,emphasis=false)=>el('button',{type:'button',id:'summary-'+key,class:'summary-stat'+(emphasis?' emphasis':''),'aria-label':label+' · '+count,disabled:count===0,onClick:action},el('strong',{text:count}),el('span',{text:label}));
  const left=el('div',{},section('Needs Review · '+pending.length,pending.length?pending.slice(0,3).map(attentionCard):empty('You’re caught up','No requests need your attention.',el('a',{href:'#reviews',class:'text-button'},'Open Review Studio')),'reviews','Review Studio'),section('Work In Progress',actual.length?el('div',{class:'row-list'},actual.map(w=>selectedWorkRow(w,units.find(u=>u.id===w.id)))):empty('No Active Work','No current worker or delivery checks are active.')),section('Waiting Or Queued',waiting.length?el('div',{class:'row-list'},waiting.map(statusUnitRow)):empty('No Waiting Work','No selected or queued work is waiting.')));
  const right=el('div',{},section('Recent Activity',eventList(activityGroups(data).filter(g=>!pending.some(a=>a.title===g.latest.title||g.events.some(e=>e.entityId===a.targetId))).slice(0,3),true),'activity'),section('Notes To Revisit',activeNotes().length?el('div',{class:'row-list'},sorted(activeNotes()).slice(0,3).map(c=>el('article',{class:'row capture-row'},el('div',{class:'row-main'},el('p',{text:c.text}),el('span',{class:'row-meta',text:projectName(c.projectId)+' · '+when(c.createdAt)}))))):empty('No notes yet','Capture an idea before it slips away.')));
  return [head('Command Deck',''),el('div',{class:'summary-strip'},stat(pending.length,'Needs Review · Action Cards',()=>openDetail('Needs Review',()=>el('div',{class:'row-list'},(data.commandDeck?.attention||[]).map(attentionCard)),{statusDetail:true}),'attention',true),...['queued','working','verifying','deploying','blocked','on_hold'].map(k=>stat(units.filter(u=>unitKey(u)===k).length,catalog(k).label,()=>statusDetail(k),k))),el('div',{class:'overview'},left,right)];
}
function selectedWorkRow(w,u){
 const reason=u?unitReason(u)||w.reason:w.reason;
 return el('article',{class:'row','data-progress-id':w.id,'data-status-item-id':w.id},el('div',{class:'row-main'},el('span',{class:'row-meta',text:w.projectName+(w.batchCount>1?' · '+w.batchCount+' Related Issues':'')}),el('h3',{text:w.title}),u?statusBadge(unitKey(u)):progressBadge(w),!activeProgress(w)&&reason?el('span',{class:'row-meta status-item-reason',text:reason}):null,el('div',{class:'project-actions'},el('a',{class:'button-link',href:routeHref('issues',w.id),text:'Open Issue'}),w.reviewId?el('a',{class:'button-link',href:routeHref('reviews',w.reviewId),text:'Open Review'}):null,link('Source Issue',w.sourceIssue),link('PR',w.sourcePR),link('Checks',w.sourceChecks),link('Release Evidence',w.releaseEvidenceUrl),link('CI Evidence',w.ciEvidenceUrl))));
}
function attentionAction(a){page(a.kind==='workshop'?'workshops':'reviews',a.targetId);}
function reviewIdButton(id){return id?button(id,async()=>{try{await navigator.clipboard.writeText(id);toast('Copied '+id)}catch{toast('Clipboard unavailable',true)}},{kind:'text-button','aria-label':'Copy Review ID '+id}):null}
function attentionCard(a){return el('article',{class:'attention-card','data-attention-kind':a.kind,'data-target-id':a.targetId},el('div',{class:'attention-copy'},el('span',{class:'row-meta',text:projectName(a.projectId)+' · '+({issue_draft:'Issue Draft Approval',pm_testing:'PM Testing Approval',question:'Response Required',visual:'Visual Preference',workshop:'Visual Workshop'}[a.kind]||'Review')}),el('h3',{text:a.title}),reviewIdButton(a.displayId)),button(a.actionLabel,()=>attentionAction(a),{kind:'primary'}));}
function projects(){
  const wanted=data.projects.filter(p=>(projectFilter==='all'||projectLane(p)===projectFilter)&&(!query||[p.name,p.description,p.objective].join(' ').toLowerCase().includes(query.toLowerCase())));
  const search=el('input',{type:'search',placeholder:'Search Projects',value:query,'aria-label':'Search projects',onInput:e=>{query=e.target.value;renderProjectResults();}});
  const filter=el('select',{'aria-label':'Filter project status',onChange:e=>{projectFilter=e.target.value;renderProjectResults();}},['all',...Object.keys(lanes)].map(v=>el('option',{value:v,selected:v===projectFilter,text:v==='all'?'All Statuses':lanes[v]})));
  return [head('Projects','',button('New Project',()=>projectDialog(),{kind:'primary',symbol:'capture',disabled:!online})),el('div',{class:'controls-bar'},search,filter),el('div',{id:'project-results'},projectResults(wanted))];
}
function projectResults(wanted){return wanted.length?Object.keys(lanes).filter(l=>wanted.some(p=>projectLane(p)===l)).map(l=>el("section",{class:"project-lane"},el("h2",{class:"lane-heading",text:lanes[l]+' · '+wanted.filter(p=>projectLane(p)===l).length}),...wanted.filter(p=>projectLane(p)===l).map(projectCard))):[empty(data.projects.length?'No matching projects':'Create your first project',data.projects.length?'Change the search or status filter.':'Give your work a name and an objective.',data.projects.length?null:button('New project',()=>projectDialog(),{kind:'primary',disabled:!online}))];}
function renderProjectResults(){const wanted=data.projects.filter(p=>(projectFilter==='all'||projectLane(p)===projectFilter)&&(!query||[p.name,p.description,p.objective].join(' ').toLowerCase().includes(query.toLowerCase())));$('project-results')?.replaceChildren(...projectResults(wanted));}
function workerPanel(p){
 const w=p.worker;if(!w)return null;
 const terminal=["succeeded","failed","cancelled"].includes(w.phase),controls=[];
 if(!terminal){
  if(["running","resume_requested","recovery_requested"].includes(w.phase))controls.push(["pause","Request Pause"]);
  if(w.phase==="paused"&&w.checkpoint&&p.status!=="shelved"&&!p.shelfRequested)controls.push(["resume","Request Resume"]);
  if(w.phase==="running"&&!activeWorker(p)&&w.checkpoint&&p.status!=="shelved"&&!p.shelfRequested)controls.push(["recover","Request Recovery"]);
  if(w.phase!=="cancel_requested")controls.push(["cancel","Request Cancellation"]);
 }
 return el("div",{class:"worker-panel"},el("h3",{text:"Worker Lifecycle"}),el("p",{text:w.lastSummary||"Awaiting worker observation"}),w.hold&&["paused","hold_ready","resume_requested"].includes(w.phase)?el("div",{class:"hold-detail"},el("p",{},el("strong",{text:"Hold Reason: "}),w.hold.reason),el("p",{},el("strong",{text:"Resume Condition: "}),w.hold.resumeCondition),w.hold.requiresOwnerResume?el("p",{class:"row-meta",text:"Owner Resume Required"}):null):null,el("div",{class:"meta-line"},el("span",{class:"row-meta",text:w.reporterLabel||"Attributed worker"}),el("span",{class:"row-meta",text:!activeWorker(p)&&["running","pause_requested"].includes(w.phase)?(w.phase==="running"?"Last Reported Running · Lease Unverified":"Pause Requested · Lease Unverified"):w.phase.replaceAll("_"," ")}),activeWorker(p)?el("span",{class:"row-meta",text:"Lease expires "+dateTime(w.leaseExpiresAt)}):null),el("section",{class:"layer-section"},el("h3",{text:"Task And Evidence"}),el("dl",{class:"worker-facts"},el("dt",{text:"Task"}),el("dd",{text:w.taskId}),el("dt",{text:"Run"}),el("dd",{text:w.runId+" · Generation "+w.generation}),el("dt",{text:"Last Worker Observation"}),el("dd",{text:dateTime(w.lastObservedAt)}),w.checkpoint?el("dt",{text:"Checkpoint"}):null,w.checkpoint?el("dd",{},w.checkpoint.id," ",link("Evidence",w.checkpoint.evidenceUrl)):null,w.terminal?el("dt",{text:"Terminal Receipt"}):null,w.terminal?el("dd",{},w.terminal.outcome+" · ",link("Evidence",w.terminal.evidenceUrl)):null,el("dt",{text:"Latest Evidence"}),el("dd",{},link("Open",w.evidenceUrl)||"Not supplied")),el("p",{class:"fineprint",text:"Authenticated worker reports and lease receipts; not independent execution verification."})),controls.length?el("div",{class:"project-actions"},controls.map(([code,label])=>button(label,()=>projectControl(p,code,label),{disabled:!online}))):null);
}
const evidenceLabel=v=>String(v||"").split("_").map(k=>k.charAt(0).toUpperCase()+k.slice(1)).join(" ");
function reconciliationPanel(p){return el("div",{class:"project-actions"},...(p.reconciliation||[]).map(x=>el("p",{class:"row-meta",text:evidenceLabel(x.kind)+" · "+evidenceLabel(x.effectiveStatus)+" · "+x.reason})));}

function ciStatusPanel(p,detail=false){const c=p.ciMonitoring;if(!c||c.health==="disabled")return null;const alerts=c.alerts||[],a=alerts.find(o=>o.status==="failed"||o.priorFailure)||alerts[0];if(!detail&&!a)return null;return el('div',{class:'project-actions','data-ci-monitor':p.id},el('span',{class:'row-meta',text:a?(a.status==="failed"||a.priorFailure?"CI Remediation Pending":a.status==="unavailable"?"CI Runner Unavailable":"CI Verification Pending"):"CI Monitoring · "+evidenceLabel(c.health)}),a?link("CI Evidence",a.evidenceUrl):null,detail?el('p',{class:'row-meta',text:"Monitoring: "+evidenceLabel(c.health)+" · "+c.reason}):null,detail?alerts.map(o=>el('p',{class:'row-meta'},o.jobKey+" · "+evidenceLabel(o.status)+" · ",link("Evidence",o.evidenceUrl))):null);}
function projectCard(p){
 const next=data.commandDeck?.projectActions?.find(x=>x.projectId===p.id);
 const card=el('article',{class:'project-card','data-project-id':p.id},el('header',{},el('div',{},el('h2',{},button(p.name,()=>openProject(p.id),{kind:'project-title-button'})),p.description?el('p',{text:p.description}):null),projectBadge(p)),
 el("p",{class:"row-meta",text:projectReason(p)}),ciStatusPanel(p),projectLane(p)==="on_hold"&&p.worker?.hold?el("p",{class:"row-meta",text:"Resume Condition: "+p.worker.hold.resumeCondition}):null,next?.nextAction?el('div',{class:'project-next'},el('div',{},el('span',{class:'row-meta',text:'Next Action'}),el('strong',{text:next.nextAction.title})),button(next.nextAction.actionLabel,()=>attentionAction(next.nextAction),{kind:'primary'})):next?.activeIssueTitle?el('div',{class:'project-next'},el('span',{text:next.activeIssueTitle})):null,next?.sourceIssue||next?.sourcePR||next?.sourceChecks?el('div',{class:'project-actions'},next.sourceIssue?link('GitHub Issue',next.sourceIssue,'button-link'):null,next.sourcePR?link('GitHub PR',next.sourcePR,'button-link'):null,next.sourceChecks?link('GitHub Checks',next.sourceChecks,'button-link'):null):null,null,
 p.shelfRequested?el("p",{class:"row-meta",text:"Shelf requested; waiting for worker acknowledgement."}):null,

 el('div',{class:'project-actions'},p.identity?button('Issue Library',()=>page('issues',p.id),{kind:'text-button'}):null,p.identity?button('Request Issue',()=>requestIssueDialog(p.id),{kind:'text-button',disabled:!online}):null));
 card.addEventListener('click',e=>{if(!e.target.closest('button,a,input,select,textarea,label')&&!window.getSelection()?.toString()){card.querySelector('.project-title-button').focus({preventScroll:true});openProject(p.id)}});return card;
}
function guideControl(p){
 const g=p.guideAccess,m=g?.migration;
 const move=m?button('Move Field Guide Link',()=>dialog('Move Field Guide Link',[el('p',{text:'Only the canonical link changes. The former private Guide archive and existing evidence remain unchanged.'}),el('p',{},'Current Guide: ',link(m.priorUrl,m.priorUrl)),el('p',{},'Verified New Guide: ',link(m.url,m.url)),link('Verification Evidence',m.evidenceUrl),el('label',{},el('input',{type:'checkbox',name:'confirm',required:true}),' Record this exact requested Guide move.')],'guide.rebind',f=>({projectId:p.id,expectedRevision:m.expectedRevision,priorUrl:m.priorUrl,url:m.url,reportId:m.reportId,confirm:f.get('confirm')==='on'}),'Move Guide Link'),{disabled:!online}):null;
 const former=(p.guideLink?.formerCanonical||[]).at(-1);
 if(g?.state==='external')return el('div',{class:'guide-control'},link('Development Field Guide',g.url,'button-link'),move,former?link('Former Guide Archive',former.url):null,el('span',{class:'row-meta',text:g.coverage.map(c=>currentEnvironmentLabel(c.environment,{current:c.status==="candidate",productionRollout:c.productionRollout===true})+' · '+c.release+' ('+c.status+')').join(' · ')}));
 if(g?.state==='native'||(!g&&p.guide))return el('a',{href:'/field-guide/index.html?project='+encodeURIComponent(p.id),class:'button-link',text:'Development Field Guide'});
 if(g?.state==='absent'){const form=el('div',{class:'guide-control'},feedback());form.prepend(button('Create Field Guide',()=>mutate('guide.request',{projectId:p.id},form),{disabled:!online}));return form;}
 return el('div',{class:'guide-control'},button(g?.state==='pending'?'Field Guide Requested':g?.state==='stale'?'Development Field Guide':'Create Field Guide',()=>{}, {disabled:true}),move,el('span',{class:'row-meta',text:g?.reason||'Existing Guide identity and access require reconciliation before creation.'}));
}
function openProject(id){page('projects',id);}
function projectDetail(id){openDetail('Project Details And Controls',()=>{const p=project(id);if(!p)return el('p',{text:'Project Unavailable'});const next=data.commandDeck?.projectActions?.find(x=>x.projectId===p.id);const ws=data.workstreams.filter(w=>w.projectId===p.id),rs=[...data.reviews,...structuredReviews()].filter(r=>r.projectId===p.id&&r.mode!=='workshop');
 return el('div',{class:'project-layer','data-project-id':p.id},el('header',{class:'project-layer-heading'},el('h3',{text:p.name}),projectBadge(p)),el('p',{class:'row-meta',text:projectReason(p)}),ciStatusPanel(p,true),next?.nextAction?el('div',{class:'project-next'},el('strong',{text:next.nextAction.title}),button(next.nextAction.actionLabel,()=>attentionAction(next.nextAction),{kind:'primary'})):next?.activeIssueTitle?el('p',{text:next.activeIssueTitle}):null,
 el('div',{class:'project-actions'},p.identity?button('Issue Library',()=>page('issues',p.id)):null,p.identity?button('Request Issue',()=>requestIssueDialog(p.id),{disabled:!online}):null,next?.sourceIssue?link('GitHub Issue',next.sourceIssue,'button-link'):null,next?.sourcePR?link('GitHub PR',next.sourcePR,'button-link'):null,next?.sourceChecks?link('GitHub Checks',next.sourceChecks,'button-link'):null,guideControl(p)),p.objective?el('div',{class:'objective'},el('strong',{text:'Objective'}),p.objective):null,
 el("div",{class:"row-meta",text:p.identity?p.identity.provider+" · "+p.identity.externalId:"Provider identity not registered"}),
 p.sourceReceipt?el("p",{class:"row-meta"},"Owner-Attested Source · ",link("Evidence",p.sourceReceipt.evidenceUrl)):p.sourceUrl?el("p",{class:"row-meta",text:"Source link supplied; identity not independently verified."}):null,
 el('div',{class:'project-actions'},link('Source ↗',p.sourceUrl),button('Edit Project',()=>projectDialog(p),{kind:'text-button',disabled:!online}),button(p.shelfRequested?"Withdraw Shelf Request":p.status==="shelved"?"Unshelve Project":"Shelve Project",()=>projectControl(p,p.status==="shelved"||p.shelfRequested?"unshelf":"shelf",p.status==="shelved"?"Unshelve Project":p.shelfRequested?"Withdraw Shelf Request":"Shelve Project"),{kind:'text-button',disabled:!online})),
 workerPanel(p),el('section',{class:'layer-section'},el('h3',{text:'Workstreams ('+ws.length+')'}),ws.length?el('div',{class:'row-list'},sorted(ws,'updatedAt').map(w=>workRow(w,{projectVisible:false}))):el('p',{class:'row-meta',text:'No workstreams yet.'})),rs.length?el('section',{class:'layer-section'},el('h3',{text:'Reviews ('+rs.length+')'}),rs.map(r=>el('div',{class:'row'},el('a',{class:'row-main',href:routeHref('reviews',r.id),text:r.title}),r.status==='pending'?statusBadge('needs_review'):status(r.status)))):null);
 });}

function technicalDetails(content){
 suspendDetail();const d=$("dialog");d.dataset.kind="technical-details";$("dialog-title").textContent="Technical Details";$("dialog-content").replaceChildren(el("div",{class:"technical-review"},content,el("div",{class:"submit-row"},button("Close Technical Details",()=>d.close(),{kind:"primary"}))));d.showModal();
}
function authoredSummary(s,binding){if(!s||!s.summary||Object.entries(binding).some(([k,v])=>s[k]!==v))return null;return s;}
function userSummary(s,{fallback="",tests=[],limitations=[]}={}){
 const authored=s!==null&&s!==undefined,actualTests=authored?s.whatToTest:tests,limits=[...new Set([...(authored?s.limitations||[]:[]),...limitations])];
 return el("section",{class:"owner-review-summary"},el("h3",{text:"Summary"}),authored?markdownBlock(s.summary):el("div",{},el("p",{class:"row-meta",text:"Original recorded overview; no separate plain-English summary was supplied."}),markdownBlock(fallback)),el("h3",{text:"What To Test"}),actualTests?.length?markdownBlock(actualTests.map(x=>"- "+x).join("\n")):el("p",{class:"row-meta",text:"No separate hands-on steps were supplied. Review the exact technical scope."}),limits.length?el("div",{},el("h3",{text:"Important Limitations"}),markdownBlock(limits.map(x=>"- "+x).join("\n"))):null);
}
function issueTechnical(i,source){return el("div",{},el("h3",{text:i.title}),el("p",{class:"row-meta",text:"Draft Revision "+i.draftRevision+" · Exact Approved Scope"}),draftPreview(i.body),i.adoption?adoptionEvidence(i):null,source?el("section",{},el("h3",{text:"Original Request"}),el("p",{class:"source-text",text:source.input.text}),el("p",{class:"row-meta",text:"Source Receipt: "+source.source.sourceId})):null,i.external?.url?link("GitHub Issue #"+i.external.number,i.external.url):null,i.external?.prUrl?link("Pull Request",i.external.prUrl):null,i.external?.checksUrl?link("Checks",i.external.checksUrl):null,i.external?.receipt?.evidenceUrl?link("Verified Receipt",i.external.receipt.evidenceUrl):null);}
function issueDraftReview(i){
 const p=project(i.projectId),source=(data.intakes||[]).find(x=>x.id===i.requestId),draft=['draft','changes_requested'].includes(i.status);
 return el('article',{class:'review-detail structured-review','data-review-id':i.id},el('div',{class:'meta-line'},el('span',{class:'row-meta',text:projectName(i.projectId)+' · Issue Draft Approval · Revision '+i.draftRevision}),issueBadge(i)),el('h2',{text:i.title}),i.adoption?el('p',{class:'fineprint',text:'Existing issue adoption; no duplicate provider issue or transferred PM approval.'}):null,userSummary(authoredSummary(i.ownerSummary,{draftRevision:i.draftRevision}),{fallback:i.body}),button('Technical Details',()=>technicalDetails(issueTechnical(i,source)),{kind:'text-button'}),
 el('div',{class:'project-actions'},i.external?.url?link('GitHub Issue #'+i.external.number,i.external.url,'button-link'):null,i.external?.prUrl?link('Pull Request',i.external.prUrl,'button-link'):null,i.external?.checksUrl?link('Checks',i.external.checksUrl,'button-link'):null,i.external?.receipt?.evidenceUrl?link('Verified Receipt',i.external.receipt.evidenceUrl,'button-link'):null),
 artifactList([...(source?.input.artifactIds||[]),...(i.feedbackArtifacts||[]),...(i.draftArtifacts||[])]),i.feedback?el('p',{class:'feedback-note',text:i.feedback}):null,
 draft?el('div',{class:'submit-row'},i.status==='draft'?button(i.adoption?'Approve Import':'Approve Draft',()=>issueDraftDialog(i,'approve'),{kind:'primary',disabled:!online}):null,button('Request Changes',()=>issueDraftDialog(i,'feedback'),{disabled:!online}),i.adoption?null:button('Revise Draft',()=>issueDraftDialog(i,'revise'),{disabled:!online}),i.adoption?null:button('Split Draft',()=>issueDraftDialog(i,'split'),{disabled:!online}),i.draftDeleteEligible?button('Delete Draft',()=>issueDraftDialog(i,'delete'),{disabled:!online}):null):null);
}
function reviewContent(id){const inner=reviewContentBody(id),r=[...(data.issues||[]),...(data.pmReviews||[]),...(data.questions||[]),...data.reviews].find(r=>r.id===id);return el('div',{},reviewIdButton(r?.displayId),inner)}
function reviewContentBody(id){const i=(data.issues||[]).find(x=>x.id===id);if(i)return issueDraftReview(i);const r=[...data.reviews,...structuredReviews()].find(x=>x.id===id);if(!r)return empty('Review Unavailable','The selected review is not available in this workspace.');return r.kind==='pm_testing'?pmDetail(r):r.kind==='question'?questionDetail(r):r.mode==='workshop'?workshopDetail(r):reviewDetail(r);}
function historyReference(id){
 const rows=data?.reviewHistory||[];return rows.find(h=>h.id===id||h.displayId?.toUpperCase()===id.toUpperCase())||rows.find(h=>h.recordId===id&&h.snapshot==='current');
}
function activeReviewReference(id){return pendingReviewEntries(data).find(a=>a.targetId===id||a.displayId?.toUpperCase()===id.toUpperCase());}
// Review history remains in Activity, but a resolved reference is a read-only
// detail over the current tab. A decision closes the active review in place.
function redirectResolvedReview(){
 if(!data||!detailState?.actionable)return false;
 const id=detailState.actionable;
 const pending=activeReviewReference(id)||data.reviews.some(r=>r.id===id&&r.mode==='workshop'&&['pending','draft'].includes(r.status));
 if(pending)return false;
 if(historyReference(id)){closeDetail();return true;}
 return false;
}
function openReviewRoute(){
 if(!data||!detailRoute)return;
 const {kind,id}=detailRoute;const h=historyReference(id),active=activeReviewReference(id);
 if(kind==='reviews'||kind==='workshops'){
  if(kind==='workshops'&&id.startsWith('continue:')){const previous=data.reviews.find(r=>r.id===id.slice(9)&&r.mode==='workshop'&&r.status==='decided'&&!r.nextReviewId);history.replaceState(null,'',routeHref(current));detailRoute=null;selectedWorkshop='';if(previous)newWorkshopDialog(previous);return;}
  const session=(data.workshopSessions||[]).find(w=>w.id===id);
  const visual=data.reviews.find(r=>r.mode==='workshop'&&['pending','draft'].includes(r.status)&&(r.id===id||r.displayId===id));
  if(session&&kind==='workshops'){selectedWorkshop=session.id;openDetail('Workshop',()=>{const w=(data.workshopSessions||[]).find(x=>x.id===session.id);return w?workshopChat(w):empty('Workshop Unavailable','No current conversation matches this reference.');},{workshop:true});return;}
  if(visual){selectedWorkshop=visual.id;selectedReview=visual.id;openDetail('Workshop',()=>reviewContent(visual.id),{review:true,workshop:true,actionable:visual.id});return;}
  if(active){selectedReview=active.targetId;openDetail('Review Details',()=>reviewContent(active.targetId),{review:true,actionable:active.targetId});return;}
  if(h){selectedHistory=h.id;openDetail('Historical Review',()=>{const row=historyReference(h.id);return row?historyDetailView(row):empty('History Unavailable','No retained historical review matches this reference.');},{history:true});return;}
  openDetail('Review Unavailable',()=>empty('Review Unavailable','No currently actionable or retained historical record matches this reference.'),{review:true});return;
 }
 if(kind==='activity'){openDetail('Historical Review',()=>{const row=historyReference(id);return row?historyDetailView(row):empty('History Unavailable','No retained historical review matches this reference.');},{history:true});return;}
 if(kind==='projects'){projectDetail(id);return;}
 if(kind==='issues'){
  const target=(data.issues||[]).find(i=>i.id===id);
  if(target){openDetail('Issue Details',()=>{const i=(data.issues||[]).find(x=>x.id===id),p=i&&project(i.projectId);return p&&i?issueCard(p,i):empty('Issue Unavailable','No current issue matches this reference.');});return;}
  if(project(id)){openDetail('Project Issue Library',()=>el('div',{},issues(id)));return;}
  openDetail('Issue Unavailable',()=>empty('Issue Unavailable','No current issue matches this reference.'));
 }
}
function reviewDetail(r){
  const key='decision:'+r.id, d=dget(key), resolved=r.status==='decided';
  const fields=el('fieldset',{class:'review-fields'},el('legend',{class:'visually-hidden',text:'Choose one option'}),el('div',{class:'options'},(r.options||[]).map((o,i)=>el('label',{class:'review-option'+(resolved?' decided':'')+(r.decision?.optionId===o.id?' chosen':'')},previewImage(o),el('span',{class:'option-copy'},el('span',{class:'option-heading'},el('strong',{text:o.label||'Option '+(i+1)}),!resolved?el('input',{type:'radio',name:'option',value:o.id,'aria-label':o.label||'Option '+(i+1),required:true,checked:d.optionId===o.id,onChange:()=>dset(key,{optionId:o.id})}):null),o.description?markdownBlock(o.description):null)))));
  const choice=resolved?el('div',{class:'decision-state'},el('div',{class:'decision-grade',text:'Recorded preference: '+(r.options.find(o=>o.id===r.decision?.optionId)?.label||'Unknown option')+(r.decision?.grade?' · '+r.decision.grade:'')}),r.decision?.notes?markdownBlock(r.decision.notes):null,el('p',{class:'fineprint',text:when(r.decision?.createdAt)+' · This does not authorize execution.'})):null;
  const form=el('form',{class:'decision-form'});
  form.append(fields);
  if(resolved)form.append(choice);
  else{
    form.append(field('Grade (optional)',el('select',{name:'grade',onChange:e=>dset(key,{grade:e.target.value})},grades.map(g=>el('option',{value:g,selected:g===(d.grade||''),text:g||'Not graded'})))),field('Notes',el('textarea',{name:'notes',maxlength:3000,rows:3,placeholder:'What works? What should change?',onInput:e=>dset(key,{notes:e.target.value})},d.notes||'')),el('p',{class:'fineprint',text:'A decision records your preference only. It does not run tools, publish a build, or authorize any external action.'}),feedback(),el('div',{class:'submit-row'},el('button',{type:'submit',class:'primary',disabled:!online},'Record preference')));
    form.addEventListener('submit',e=>{e.preventDefault();const fd=new FormData(form);mutate('review.decide',{id:r.id,optionId:fd.get('option'),grade:fd.get('grade'),notes:fd.get('notes')},form,{key});});
  }
  return el('article',{class:'review-detail',id:'review-'+r.id},el('div',{class:'meta-line'},el('span',{class:'row-meta',text:projectName(r.projectId)}),status(r.status)),el('h2',{text:r.title}),r.description?markdownBlock(r.description):null,copyMarkdown(visualMarkdown(r)),form);
}
let reviewSearch='';
function reviewSearchBox(){return field('Find Review By ID Or Title',el('input',{type:'search',value:reviewSearch,placeholder:'ABC-1234 or title',onChange:e=>{reviewSearch=e.target.value;render()}}))}
function reviews(){
 const q=reviewSearch.trim().toLowerCase(),all=pendingReviewEntries(data),attention=all.filter(a=>!q||[a.title,a.displayId,projectName(a.projectId)].some(v=>v?.toLowerCase().includes(q)));
 const groups=[["issue_draft","Issue Draft Approval"],["pm_testing","PM Testing Approval"],["question","Response Required"],["visual","Visual Preferences"]];
 return [head('Review Studio',''),reviewSearchBox(),el("section",{class:"section review-attention"},el("div",{class:"section-title"},el("h2",{text:"Needs Review · "+all.length})),...groups.map(([kind,label])=>el("div",{class:"attention-group"},el("h3",{text:label}),...attention.filter(a=>a.kind===kind).map(attentionCard),!attention.some(a=>a.kind===kind)?el("p",{class:"row-meta",text:q?"No Matching Pending Reviews":"None Pending"}):null)))];
}
function workshopStartDialog(){
 const sid=crypto.randomUUID(),opts=[el('option',{value:'',text:'Choose A Project'}),...data.projects.filter(p=>p.identity).map(p=>el('option',{value:p.id,text:p.name}))];
 const provider=data.workshopProvider,mode=provider?.configured?el('select',{name:'mode'},el('option',{value:'inbox',text:'Inbox'}),el('option',{value:'live',text:'Live'})):null;
 const notice=mode?el('p',{class:'fineprint',text:'Live sends necessary conversation text to Ollama Cloud for a reply. Private attachment bytes are not sent; choose Inbox for the connected agent.'}):null;
 dialog('New Workshop',[field('Project',el('select',{name:'projectId',required:true},opts)),field('Title',input('title','',true,'Workshop Title','text',160)),mode?field('Workshop Mode',mode):null,notice],'workshop.create',f=>({projectId:f.get('projectId'),sessionId:sid,title:f.get('title'),...mode?{mode:f.get('mode')}:{} }),'Start Workshop');
}
function workshops(){
 const rows=workshopListEntries(data);
 return [head('Workshop','',button('New Workshop',workshopStartDialog,{kind:'primary',disabled:!online||!data.projects.some(p=>p.identity)})),
 rows.length?el('div',{class:'row-list workshop-session-list'},rows.map(w=>el('article',{class:'row workshop-session-row','data-workshop-id':w.id},
   el('a',{class:'row-main workshop-session-link',href:routeHref('workshops',w.id),'aria-label':w.title,'aria-description':projectName(w.projectId)+' · '+w.status},
     el('span',{class:'row-title',text:w.title}),el('p',{text:projectName(w.projectId)+' · '+w.status}),w.generation?el('span',{class:'row-meta',text:'Issue Draft Generation Pending'}):null),
   reviewIdButton(w.displayId)))):empty('No Workshops','Choose a project to start a conversation.')];
}
const liveDrafts=new Map(),liveNotices=new Map();
const liveBusy=w=>w.mode==='live'&&(liveDrafts.has(w.id)||w.liveResponse?.status==='streaming');
function liveComposerState(w){const form=$('detail-content')?.querySelector('.workshop-composer');if(form&&selectedWorkshop===w.id){const send=form.querySelector('button[type="submit"]');if(send)send.disabled=!online||!w.available||liveBusy(w)||w.mode==='live'&&!data.workshopProvider?.liveAvailable;}}
async function startLiveReply(w,messageId){
 if(liveBusy(w)||!data.workshopProvider?.liveAvailable)return;
 const requestId=crypto.randomUUID(),entry={requestId,controller:new AbortController(),text:'',started:false};liveDrafts.set(w.id,entry);liveNotices.delete(w.id);syncWorkshopChat();liveComposerState(w);
 let terminal=false;try{
  const response=await fetch('/api/workshop/live',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json',Accept:'application/x-ndjson'},body:JSON.stringify({projectId:w.projectId,sessionId:w.id,expectedRevision:w.revision,requestId,messageId}),signal:entry.controller.signal});
  if(!response.ok||!response.body){const error=await response.json().catch(()=>({}));throw Error(error.error||'Live reply unavailable ('+response.status+').');}
  const reader=response.body.getReader(),decoder=new TextDecoder();let pending='';const consume=line=>{if(!line.trim())return;const e=JSON.parse(line);if(e.requestId!==requestId)throw Error('Live reply identity changed.');if(e.type==='started')entry.started=true;else if(e.type==='delta'){entry.text+=e.text; if(entry.text.length>16000)throw Error('Live reply exceeded message limit.');}else if(e.type==='done')terminal=true;else if(e.type==='error'){terminal=true;liveNotices.set(w.id,e.message||'Live reply unavailable.');}syncWorkshopChat();liveComposerState(w);};
  try{for(;;){const r=await reader.read();if(r.done)break;pending+=decoder.decode(r.value,{stream:true});let i;while((i=pending.indexOf('\n'))>=0){consume(pending.slice(0,i));pending=pending.slice(i+1);}}pending+=decoder.decode();if(pending.trim())consume(pending);if(!terminal)throw Error('Live reply ended without verified completion.');}finally{reader.releaseLock();}
 }catch(e){if(!entry.stopped)liveNotices.set(w.id,e.name==='AbortError'?'Live reply interrupted.':String(e.message||'Live reply unavailable.'));}
 finally{liveDrafts.delete(w.id);await load({quiet:true});const latest=(data.workshopSessions||[]).find(x=>x.id===w.id);if(latest){syncWorkshopChat();liveComposerState(latest);}}
}
async function stopLiveReply(w){const entry=liveDrafts.get(w.id),requestId=entry?.requestId||w.liveResponse?.requestId;if(!requestId)return;try{const r=await fetch('/api/workshop/live/cancel',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({projectId:w.projectId,sessionId:w.id,requestId})});if(!r.ok)throw Error((await r.json()).error||'Unable to stop the exact reply.');if(entry){entry.stopped=true;entry.controller.abort();}liveNotices.set(w.id,'Live reply interrupted. No partial assistant message retained.');await load({quiet:true});}catch(e){liveNotices.set(w.id,e.message);syncWorkshopChat();}}
function workshopLiveControls(w){
 if(w.mode!=='live')return null;const entry=liveDrafts.get(w.id),streaming=liveBusy(w),provider=data.workshopProvider,lastOwner=[...(data.workshopMessages||[])].reverse().find(m=>m.sessionId===w.id&&m.projectId===w.projectId&&m.role==='owner'&&m.sequence>(w.repliedThrough||0));
 return el('div',{class:'workshop-live-controls'},el('p',{class:'row-meta',text:provider?.liveAvailable?'Live · '+(provider.model||'Ollama Cloud'):'Live Provider Disconnected · Configure The Workshop Provider In Settings'}),entry||w.liveResponse?.status==='streaming'?el('p',{class:'row-meta',role:'status',text:'Waiting For Live Reply…'}):null,entry?.started||w.liveResponse?.status==='streaming'?button('Stop Live Reply',()=>stopLiveReply(w),{kind:'text-button'}):null,!streaming&&lastOwner&&provider?.liveAvailable?button('Retry Live Reply',()=>startLiveReply(w,lastOwner.messageId||lastOwner.id.slice(w.id.length+1)),{kind:'text-button'}):null,liveNotices.get(w.id)||w.liveResponse?.reason?el('p',{class:'feedback-note',role:'status',text:liveNotices.get(w.id)||w.liveResponse.reason}):null);
}
function workshopThread(w){
 const messages=(data.workshopMessages||[]).filter(m=>m.sessionId===w.id&&m.projectId===w.projectId).sort((a,b)=>a.sequence-b.sequence),entry=liveDrafts.get(w.id);
 return el('section',{class:'workshop-transcript','aria-label':'Workshop Conversation',role:'log'},
 messages.length?messages.map(m=>el('article',{class:'workshop-message '+m.role},el('div',{class:'row-meta',text:(m.role==='owner'?'You':m.reporterLabel||'Agent')+' · '+dateTime(m.createdAt)}),markdownBlock(m.text),m.agreed?el('span',{class:'row-meta',text:'Agreed Decision'}):null,artifactList(m.artifactIds),m.reviewId?el('a',{class:'button-link',href:routeHref('workshops',m.reviewId),text:'Compare Visual Options'}):null)):el('p',{class:'row-meta',text:'No messages yet. Send a message to discuss this project.'}),entry?.text?el('article',{class:'workshop-message agent','aria-live':'polite'},el('div',{class:'row-meta',text:'Ollama · Streaming'}),el('p',{class:'workshop-live-delta',text:entry.text})):null);
}
function workshopState(w){
 const p=project(w.projectId),last=(w.generationHistory||[]).at(-1),form=el('div',{class:'workshop-state'},el('h2',{text:w.title}),el('p',{class:'row-meta',text:projectName(w.projectId)+' · '+w.responseStatus}),p?.guideAccess?.state==='external'||p?.guideAccess?.state==='native'?guideControl(p):el('p',{class:'row-meta',text:p?.guideAccess?.reason||'Field Guide availability not verified.'}),workshopLiveControls(w));
 form.append(...[el('div',{class:'project-actions'},button('Generate Issues',()=>{const latest=(data.workshopSessions||[]).find(x=>x.id===w.id);if(!latest)return;const key='workshop-generate:'+w.id,gid=dget(key).id||crypto.randomUUID();dset(key,{id:gid});mutate('workshop.generate',{projectId:latest.projectId,sessionId:latest.id,expectedRevision:latest.revision,generationId:gid,scope:"conversation"},form,{key})},{kind:'primary',disabled:!online||!w.available||!!w.generation||!(w.newDiscussion??w.newDecisions)}),feedback()),w.generation?el('p',{class:'row-meta',text:'Issue draft generation is awaiting a scoped agent. No provider issue created.'}):null,last?.clarification?el('p',{text:'Clarification Needed: '+last.clarification}):null,(w.generated||[]).length?el('div',{class:'project-actions'},w.generated.map(g=>el('a',{class:'button-link',href:routeHref('reviews',g.issueId),text:'Open Issue Draft · '+((data.issues||[]).find(i=>i.id===g.issueId)?.title||g.issueId)}))):null].filter(Boolean));
 return form;
}
function workshopChat(w){
 const key='workshop-compose:'+w.id,prior=dget(key),messageId=prior.messageId||crypto.randomUUID();dset(key,{messageId});
 const form=el('form',{class:'workshop-composer'}),textBox=area('text',prior.text||'',true,'Message',4000),previous=el('select',{name:'revisesIssueId'},el('option',{value:'',text:'New Decision'}),[...new Set((w.generated||[]).map(g=>g.issueId))].map(id=>el('option',{value:id,selected:id===prior.revisesIssueId,text:'Change Earlier Draft: '+((data.issues||[]).find(i=>i.id===id)?.title||id)})));
 textBox.addEventListener('input',()=>dset(key,{text:textBox.value}));previous.addEventListener('change',()=>dset(key,{revisesIssueId:previous.value}));
 const picker=attachmentPicker({scope:()=>({projectId:w.projectId,kind:'workshop_message',sourceId:w.id+':'+messageId}),label:'Private Attachments (Optional)'});
 form.append(...[field('Message',textBox),(w.generated||[]).length?field('Related Prior Draft (Optional)',previous):null,picker.root,feedback(),el('button',{type:'submit',class:'primary workshop-send',disabled:!online||!w.available||liveBusy(w)||w.mode==='live'&&!data.workshopProvider?.liveAvailable,'aria-label':'Send Message'},el('img',{src:'/assets/workshop-send.png',alt:''}),'Send')].filter(Boolean));
 form.addEventListener('paste',e=>{if(!picker.root.contains(e.target))picker.paste(e)});
 form.addEventListener('submit',async e=>{e.preventDefault();try{const files=(await sealPickers([picker]))[0],latest=(data.workshopSessions||[]).find(x=>x.id===w.id);if(!latest)throw Error('Workshop unavailable');form.actionGuards=data.actionGuards;const payload={projectId:w.projectId,sessionId:w.id,expectedRevision:latest.revision,messageId,text:textBox.value,artifactIds:files.map(f=>f.id)};if(previous.value)payload.revisesIssueId=previous.value;if(await mutate('workshop.message',payload,form,{key})&&w.mode==='live'){const fresh=(data.workshopSessions||[]).find(x=>x.id===w.id);if(fresh)await startLiveReply(fresh,messageId);}}catch(e){setFormFeedback(form,e.message)}});
 return el('div',{class:'workshop-chat'},workshopState(w),workshopThread(w),w.available?form:el('p',{text:'Project source changed; this transcript is read-only.'}));
}
function syncWorkshopChat(){
 const w=(data.workshopSessions||[]).find(x=>x.id===selectedWorkshop),root=$('detail-content');if(!w||!root.querySelector('.workshop-chat'))return;
 for(const [cls,node] of [['.workshop-thread',workshopThread(w)],['.workshop-state',workshopState(w)]]){const previous=root.querySelector(cls==='.workshop-thread'?'.workshop-transcript':cls);if(previous&&!previous.isEqualNode(node))previous.replaceWith(node);}
 liveComposerState(w);if(!w.available){const composer=root.querySelector('.workshop-composer');if(composer)composer.replaceWith(el('p',{text:'Project source changed; transcript is read-only.'}));}
}
let evidenceQuery="";
function matchingEvidence(query){if(!query.trim())return null;const q=query.toLowerCase(),rows=[];for(const i of data.issues||[]){const p=projectName(i.projectId),e=i.external,source=[p,i.title,i.id,e?.externalId,e?.url,e?.prUrl,e?.checksUrl,e?.prHead].filter(Boolean).join(" ");if(source.toLowerCase().includes(q))rows.push(el("article",{class:"row"},el("div",{class:"row-main"},el("h3",{text:p+" · "+i.title}),el("p",{text:e?.receipt?.observedAt? "Source Receipt · "+e.receipt.observedAt:"No Provider Receipt"}),el("div",{class:"project-actions"},e?.url?link("Issue",e.url):null,e?.prUrl?link("Pull Request",e.prUrl):null,e?.checksUrl?link("Checks",e.checksUrl):null)),el("span",{class:"row-meta",text:i.status})));}for(const p of data.projects||[]){for(const o of p.reconciliation||[]){if(JSON.stringify([p.name,o]).toLowerCase().includes(q))rows.push(el("article",{class:"row"},el("div",{class:"row-main"},el("h3",{text:p.name+" · "+evidenceLabel(o.kind)}),el("p",{text:o.reason}),o.evidenceUrl?link("Source Evidence",o.evidenceUrl):null),el("span",{class:"row-meta",text:evidenceLabel(o.effectiveStatus)})));}if(p.guide&&JSON.stringify([p.name,p.guide,"Field Guide"]).toLowerCase().includes(q))rows.push(el("article",{class:"row"},el("div",{class:"row-main"},el("h3",{text:p.name+" · Development Field Guide"}),el("a",{href:"/field-guide/index.html?project="+encodeURIComponent(p.id),text:"Open Guide And Archives"}))));}return section("Matching Source Evidence",rows.length?el("div",{class:"row-list"},rows):el("p",{class:"row-meta",text:"No matching retained source receipts."}));}

let historyProject='',historyKind='',historyLimit=50;
function historyMatches(row){
 const q=evidenceQuery.trim().toLowerCase();
 return (!historyProject||row.projectId===historyProject)&&(!historyKind||row.kind===historyKind)&&(!q||[row.title,row.displayId,row.recordId,row.kindLabel,row.outcome,projectName(row.projectId)].some(v=>v?.toLowerCase().includes(q)));
}
function historySection(){
 const rows=(data.reviewHistory||[]).filter(historyMatches),visible=rows.slice(0,historyLimit);
 const projectFilter=el('select',{'aria-label':'Review History Project',onChange:e=>{historyProject=e.target.value;historyLimit=50;render()}},el('option',{value:'',text:'All Projects',selected:!historyProject}),data.projects.map(p=>el('option',{value:p.id,text:p.name,selected:historyProject===p.id})));
 const kinds=[['issue_draft','Issue Drafts'],['pm_testing','PM Testing'],['question','Questions'],['visual','Visual Decisions']];
 const typeFilter=el('select',{'aria-label':'Review History Type',onChange:e=>{historyKind=e.target.value;historyLimit=50;render()}},el('option',{value:'',text:'All Review Types',selected:!historyKind}),kinds.map(([v,l])=>el('option',{value:v,text:l,selected:historyKind===v})));
 return section('Review History',el('div',{class:'history-list'},el('div',{class:'controls-bar'},projectFilter,typeFilter),el('p',{class:'row-meta',text:rows.length+' Historical Reviews'}),visible.length?el('div',{class:'row-list'},visible.map(h=>el('article',{class:'row','data-history-id':h.id},el('div',{class:'row-main'},el('a',{class:'row-title',href:routeHref('activity',h.id),text:h.title}),el('p',{text:projectName(h.projectId)+' · '+h.kindLabel+' · Revision '+h.revision}),el('p',{class:'row-meta',text:h.outcome+(h.recordedAt?' · '+dateTime(h.recordedAt):'') }),reviewIdButton(h.displayId)),el('a',{class:'button-link',href:routeHref('activity',h.id),text:'Open Historical Review'})))):el('p',{class:'row-meta',text:'No matching historical reviews.'}),rows.length>visible.length?button('Load More Historical Reviews',()=>{historyLimit+=50;render()}):null));
}
function historyDetailView(row){
 const root=el('article',{class:'review-detail history-detail'},el('h2',{text:row.title}),el('p',{class:'row-meta',text:projectName(row.projectId)+' · '+row.kindLabel+' · Revision '+row.revision+' · '+row.outcome}),reviewIdButton(row.displayId),el('p',{class:'fineprint',text:'Historical record · Read only. No approval or execution authority is granted here.'}),el('p',{class:'row-meta',text:'Loading exact retained evidence…'}));
 const last=root.lastChild;
 fetch('/api/review-history/'+encodeURIComponent(row.id),{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(12000)}).then(async response=>{if(!response.ok)throw Error('Historical evidence not available ('+response.status+')');return response.json()}).then(h=>{
 if(!root.isConnected)return;const exact=JSON.parse(h.technical).exactRecordedReview;last.remove();root.append(...[h.unavailable?el('p',{class:'feedback-note',text:'The exact prior revision content was not retained by the earlier implementation. Its real identifier and related activity remain available.'}):null,
 h.body?el('section',{},el('h3',{text:'Exact Recorded Review'}),markdownBlock(h.body)):null,
 h.decision||h.grade||h.notes?el('section',{},el('h3',{text:'Recorded Decision And Feedback'}),h.decision?el('p',{text:h.decision}):null,h.grade?el('p',{text:'Grade: '+h.grade}):null,h.decisionAt?el('p',{class:'row-meta',text:dateTime(h.decisionAt)}):null,h.notes?markdownBlock(h.notes):null):null,
 h.candidate?el('p',{class:'candidate-hash',text:h.candidate}):null,
 row.kind==='pm_testing'&&exact?.decision?el('p',{class:'fineprint',text:'Scope At Time Of Decision: '+recordedPMScope(exact)}):null,
 ...(h.options||[]).map(o=>el('section',{class:'workshop-option'},el('h3',{text:o.label}),el('p',{class:'row-meta',text:o.id+(o.selected?' · Selected':'')+(o.grade?' · Grade '+o.grade:'')}),o.description?markdownBlock(o.description):null,o.notes?markdownBlock(o.notes):null,o.artifactId?artifactList([o.artifactId]):o.mediaUrl?previewImage(o):null)),
 artifactList(h.artifactIds),el('div',{class:'project-actions'},(h.links||[]).map(x=>row.kind==='pm_testing'?(x.label==='Candidate App / Canary'||x.label==='Development Field Guide'?pmDestinationLink(x.label,x.url):pmEvidenceLink(x.label,x.url)):reviewLink(x.label,x.url)),(h.contextLinks||[]).map(x=>el('a',{class:'button-link',href:routeHref(x.route,x.id),text:x.label}))),
 el('section',{},el('h3',{text:'Related Activity Across Retained Revisions'}),(h.timeline||[]).length?h.timeline.map(e=>el('div',{class:'raw-event'},el('span',{class:'row-meta',text:dateTime(e.createdAt)+' · '+e.type}),el('p',{text:e.summary}),e.nextStep?markdownBlock(e.nextStep):null,(row.kind==='pm_testing'?pmEvidenceLink:reviewLink)('Evidence',e.evidenceUrl),artifactList(e.artifactIds))):el('p',{class:'row-meta',text:'No related audit events retained.'})),
 button('Technical Details',()=>technicalDetails(el('div',{},el('h3',{text:'Exact Retained Record And Audit Evidence'}),row.kind==='pm_testing'&&exact?releasePlanCard(exact):null,el('pre',{class:'history-technical',text:h.technical}),copyMarkdown(h.technical))),{kind:'text-button'})].filter(Boolean));
 if(row.kind==='pm_testing')routePMMarkdownLinks(root,exact);
 }).catch(e=>{if(last.isConnected)last.textContent=e.message});
 return root;
}
function activity(){const groups=activityGroups(data,activityPrefs.raw).filter(g=>!evidenceQuery||JSON.stringify(g).toLowerCase().includes(evidenceQuery.toLowerCase()));return [head('Activity','',button('Record event',()=>eventDialog(),{kind:'primary',symbol:'capture',disabled:!online})),el('div',{class:'activity-controls'},el('label',{},'Search Evidence',el('input',{type:'search',value:evidenceQuery,placeholder:'Project, Review ID, title, issue, PR, or guide',onChange:e=>{evidenceQuery=e.target.value;historyLimit=50;render();}})),activityControl('projectColor','Project color'),activityControl('statusColor','Status color'),activityControl('raw','Show raw history')),el('p',{class:'row-meta activity-count',text:groups.length+(activityPrefs.raw?' events':' milestones')+' · '+data.events.length+' recorded events'}),historySection(),matchingEvidence(evidenceQuery),groups.length||!evidenceQuery?eventList(groups):null];}
function field(label,control,help=''){const id=control.id||'control-'+Math.random().toString(36).slice(2,10);control.id=id;control.setAttribute('aria-labelledby',id+'-label');return el('label',{class:'field',htmlFor:id},el('span',{id:id+'-label',text:label}),control,help?el('small',{text:help}):null);}
function feedback(){return el('p',{class:'form-feedback',role:'alert'});}
function projectSelect(name,value='',optional=false){return el('select',{name,required:!optional},optional?el('option',{value:'',text:'Unassigned',selected:!value}):el('option',{value:'',text:'Select a project',disabled:true,selected:!value}),data.projects.map(p=>el('option',{value:p.id,text:p.name,selected:p.id===value})));}
function activeNotes(){return (data?.captures||[]).filter(n=>(n.noteStatus||'active')==='active');}
// Owner-approved Capture actions use original monochrome raster art, not vector symbols.
function noteAction(label,name,action,{submit=false,prominent=false,disabled=false}={}){
 return el('button',{type:submit?'submit':'button',class:'note-icon-action'+(prominent?' note-icon-prominent':''),title:label,'aria-label':label,disabled,onClick:action||undefined},el('img',{src:'/assets/action-'+name+'.png',width:22,height:22,alt:'','aria-hidden':'true'}));
}
function capture(){
  const key='capture',d=dget(key),sourceId=d.sourceId||crypto.randomUUID(),form=el('form',{class:'capture-form'});
  const text=el('textarea',{name:'text',maxlength:4000,placeholder:'An idea, reminder, or question…',onInput:e=>dset(key,{sourceId,text:e.target.value})},d.text||'');
  const select=projectSelect('projectId',d.projectId||'',true);select.onchange=e=>dset(key,{sourceId,projectId:e.target.value});const picker=attachmentPicker({scope:()=>({projectId:select.value||'unassigned',kind:'capture',sourceId})});
  form.append(field('Note',text),field('Project (Optional)',select),picker.root,feedback(),el('div',{class:'submit-row'},noteAction('Save Note','save',null,{submit:true,prominent:true,disabled:!online})));
  form.addEventListener('paste',e=>{if(!picker.root.contains(e.target))picker.paste(e)});form.addEventListener('submit',async e=>{e.preventDefault();const fd=new FormData(form);try{const files=(await sealPickers([picker]))[0];await mutate('capture.create',{sourceId,channel:'workbench',text:fd.get('text'),projectId:fd.get('projectId')||null,artifactIds:files.map(f=>f.id)},form,{key});}catch(e){setFormFeedback(form,e.message)}});
  const notes=sorted((data.captures||[]).filter(c=>(c.noteStatus||'active')===(showArchivedNotes?'archived':'active')),'updatedAt');
  const list=el('div',{class:'row-list'},notes.map(c=>el('article',{class:'row capture-row','data-note-id':c.id},el('div',{class:'row-main'},el('p',{text:c.text}),el('span',{class:'row-meta',text:projectName(c.projectId)+' · '+(c.channel||'workbench')+' · '+when(c.updatedAt||c.createdAt)}),artifactList(c.artifactIds,{noteRaster:true}),el('div',{class:'note-actions'},...(showArchivedNotes?[noteAction('Restore','restore',()=>noteDialog(c,'restore'),{disabled:!online})]:[noteAction('Edit','edit',()=>noteDialog(c,'edit'),{disabled:!online}),noteAction('Archive','archive',()=>noteDialog(c,'archive'),{disabled:!online}),c.projectId&&project(c.projectId)?.identity?noteAction('Request Issue','request-issue',()=>requestIssueDialog(c.projectId,c),{disabled:!online}):null]),noteAction('Delete','delete',()=>noteDialog(c,'delete'),{disabled:!online}))))));
  const agreements=(data.intakes||[]).filter(i=>i.agreement?.status==='agreed');
  return [el('div',{class:'capture-toolbar'},noteAction('Request Issue','request-issue',()=>requestIssueDialog(),{prominent:true,disabled:!online||!data.projects.some(p=>p.identity)})),form,agreements.length?el('section',{class:'section'},el('h2',{text:'Agreements'}),el('div',{class:'row-list'},agreements.map(i=>el('article',{class:'row'},el('div',{class:'row-main'},el('p',{text:i.input.text}),el('span',{class:'row-meta',text:projectName(i.projectId)+' · '+i.source.channel}),button('Refine And Draft',()=>requestIssueDialog(i.projectId,null,i),{disabled:!online})))))):null,el('section',{class:'section'},el('div',{class:'section-title'},el('h2',{text:showArchivedNotes?'Archived Notes':'Notes'}),noteAction(showArchivedNotes?'Notes':'Archive',showArchivedNotes?'notes':'archive',()=>{showArchivedNotes=!showArchivedNotes;drawDetail()})),notes.length?list:empty(showArchivedNotes?'No archived notes':'No notes yet',showArchivedNotes?'Archived notes can be restored.':'Write a note above to get started.'))];
}
function openCapture(){if(!data)return;showArchivedNotes=false;openDetail('Capture',()=>el('div',{},capture()));}
function noteDialog(c,op){
 const labels={edit:'Edit Note',archive:'Archive Note',restore:'Restore Note',delete:'Delete Note'},name=labels[op],linked=(data.intakes||[]).some(i=>i.source?.channel==='capture'&&i.source.sourceId===c.id),protectedNote=linked||!!c.artifactIds?.length;
 if(op==='delete'&&protectedNote&&c.noteStatus==='archived'){toast('This note retains evidence and is safely archived.',true);return;}
 if(op==='delete'&&protectedNote){dialog('Note Has Retained Evidence',[el('p',{text:'This note has retained issue source evidence or private attachments. Archive it instead to preserve that evidence.'})],'capture.archive',()=>({id:c.id,noteRevision:c.noteRevision??0}),'Archive Note');return;}
 dialog(name,[op==='edit'?field('Note',area('text',c.text,!(c.artifactIds||[]).length,'',4000)):el('p',{text:c.text}),op==='delete'?el('p',{text:'Delete this exact note? This removes its content and keeps only audit identity. This cannot be undone.'}):null],'capture.'+op,f=>({id:c.id,noteRevision:c.noteRevision??0,...op==='edit'?{text:f.get('text')}:op==='delete'?{confirmDelete:true}:{}}),op==='edit'?'Save Changes':name);
}
const issueLabels={adoption_pending:"Awaiting Existing Issue Verification",draft:"Issue Draft Approval",changes_requested:"Changes Requested",approved:"Approved · Awaiting Adapter",verification_pending:"Verification Pending",open:"Open",closed:"Closed",retired:"Retired · Not Planned",superseded:"Superseded"};
function requestIssueDialog(pid='',capture=null,agreement=null){
 const sourceId=agreement?.source.sourceId||capture?.id||crypto.randomUUID(),eligible=data.projects.filter(p=>p.identity),select=el('select',{name:'projectId',required:true},el('option',{value:'',text:'Select A Project',disabled:true,selected:!pid}),eligible.map(p=>el('option',{value:p.id,text:p.name,selected:p.id===pid})));
 if(capture||agreement)select.disabled=true;
 const notes=area('text',agreement?.input.text||capture?.text||'',true,'Describe requested work; separate bullet lines become distinct drafts.',11000);if(capture||agreement)notes.readOnly=true;
 const channel=agreement?.source.channel||(capture?'capture':'workbench'),picker=agreement?null:attachmentPicker({scope:()=>({projectId:select.value,kind:'request',sourceId:channel+':'+sourceId})});
 dialog(agreement?'Refine And Draft':'Request Issue',[field('Project',select),field('Request',notes),picker?.root,el('p',{class:'fineprint',text:agreement?'Refine the retained agreement into a draft for Issue Draft PM Approval.':'Save Agreement records the decision only. Prepare Draft requests duplicate checks and exact Issue Draft PM Approval. Attachments stay private.'})],'intake.request',async f=>({projectId:capture||agreement?pid:f.get('projectId'),channel,sourceId,text:f.get('text'),artifactIds:agreement?agreement.input.artifactIds:(await sealPickers([picker]))[0].map(x=>x.id)}), 'Prepare Draft',picker?[picker]:[],'',agreement?null:{type:'intake.agree',label:'Save Agreement'});
}
function adoptIssueDialog(p){
 dialog('Import Issue',[el('p',{text:p.name+' · '+p.sourceUrl}),field('Existing GitHub Issue Number',input('number','',true,'','number')),field('Prior Workspace Handoff Evidence URL',input('handoffUrl','',true,'https://…','url',2048)),field('Handoff Note',area('handoffNote','',true,'Confirm the existing task is stopped or checkpointed. Explain what remains.',1200)),el('label',{},el('input',{type:'checkbox',name:'confirmStopped',required:true}), 'I confirm prior workspace dispatch is stopped and there is no overlapping owner.'),el('p',{class:'fineprint',text:'A scoped agent verifies the existing issue, exact title/body and PR/check evidence. Nothing is created in GitHub. You will review the exact import at Issue Draft Approval.'})],'issue.adopt_request',f=>({projectId:p.id,number:Number(f.get('number')),handoffUrl:f.get('handoffUrl'),handoffNote:f.get('handoffNote'),confirmStopped:f.has('confirmStopped')}),'Request Import');
}
function adoptionEvidence(i){
 const a=i.adoption;if(!a)return null;const e=a.external;
 return el('div',{class:'draft-body adoption-evidence'},el('h4',{text:'Existing Issue · Receipt Only'}),
  e?el('div',{},el('p',{text:'GitHub Issue #'+e.number+' · ID '+e.externalId}),el('div',{class:'project-actions'},link('Existing GitHub Issue',e.url,'button-link'),e.prUrl?link('Designated Pull Request',e.prUrl,'button-link'):null,e.checksUrl?link('Exact Checks',e.checksUrl,'button-link'):null),e.prHead?el('p',{class:'candidate-hash',text:e.prHead}):null,el('p',{class:'row-meta',text:'Observed '+dateTime(a.observedAt)})):null,
  el('p',{text:'Prior dispatch: '+a.handoffNote}),el('div',{class:'project-actions'},link('Handoff Evidence',a.handoffUrl,'button-link')),
  a.priorWork?el('div',{},el('p',{text:'Prior work ('+a.priorWork.status+', not a new worker lease): '+a.priorWork.summary}),el('div',{class:'project-actions'},link('Prior Work Evidence',a.priorWork.evidenceUrl,'button-link'))):null,
  a.priorReview?el('div',{},el('p',{text:'Prior pending review (not an approval): '+a.priorReview.title+' · '+a.priorReview.summary}),el('div',{class:'project-actions'},link('Prior Review Evidence',a.priorReview.evidenceUrl,'button-link'))):null,
  (a.priorChecks||[]).length?el('div',{class:'project-actions'},(a.priorChecks||[]).map(c=>link(c.label+' · '+c.status+(c.required?' · Required':''),c.evidenceUrl,'button-link'))):null);
}
function copyMarkdown(raw){return button('Copy Markdown',async()=>{try{await navigator.clipboard.writeText(raw);toast('Markdown copied')}catch{toast('Clipboard unavailable',true)}},{kind:'text-button'})}
function draftPreview(body){return el('div',{class:'draft-body'},markdownBlock(body),copyMarkdown(body))}

function issueDraftDialog(i,mode){
 const base={projectId:i.projectId,issueId:i.id,draftRevision:i.draftRevision};
 if(mode==='delete')dialog('Delete Draft',[el('h3',{text:i.title}),el('p',{class:'row-meta',text:(i.displayId||i.id)+' · Draft Revision '+i.draftRevision}),el('p',{text:'Permanently discard only this unapproved draft and its private draft history. Shared source, attachments and other issues remain. No GitHub issue will be created or closed.'}),el('label',{},el('input',{type:'checkbox',name:'confirmDelete',required:true}),'I confirm permanent deletion of this exact draft.')],'issue.delete_draft',f=>({...base,confirmDelete:f.has('confirmDelete')}),'Delete Draft');
 else if(mode==='approve'&&i.adoption)dialog('Approve Existing Issue Import',[el('h3',{text:i.title}),el('p',{text:projectName(i.projectId)+' · Exact Import Revision '+i.draftRevision}),el('p',{class:'fineprint',text:'Receipt-only. No provider-create permit; no prior PM approval transfers. The exact existing issue enters the queue.'}),el('label',{},el('input',{type:'checkbox',name:'confirmHandoff',required:true}),'I confirm old dispatch is stopped and approve this exact existing source and handoff.')],'issue.approve',f=>({...base,title:i.title,body:i.body,confirmHandoff:f.has('confirmHandoff')}),'Approve Import');
 else if(mode==='approve')dialog('Approve Issue Draft?',[el('h3',{text:i.title}),el('p',{text:projectName(i.projectId)+' · Draft Revision '+i.draftRevision}),el('p',{class:'fineprint',text:'Approves this exact body and project source. The configured adapter may create the approved provider issue once. No other approval or external write is implied.'})],'issue.approve',()=>({...base,title:i.title,body:i.body}),'Approve Draft');
 else if(mode==='feedback'){const picker=attachmentPicker({scope:()=>({projectId:i.projectId,kind:'issue_feedback',sourceId:i.id+':'+i.draftRevision})});dialog('Request Draft Changes',[field('What Should Change',area('feedback','',true,'Provide actionable feedback',4000)),picker.root],'issue.feedback',async f=>({...base,feedback:f.get('feedback'),artifactIds:(await sealPickers([picker]))[0].map(x=>x.id)}),'Request Changes',[picker]);}
 else if(mode==='split')dialog('Split Draft',[field('Separate Scopes',area('scopes','',true,'One distinct scope per line (2–8)',10000))],'intake.split',f=>({...base,scopes:f.get('scopes').split(/\r?\n/).filter(v=>v.trim()).map(v=>({title:v.trim().slice(0,160),body:v.trim()}))}),'Prepare Drafts');
 else {const picker=attachmentPicker({scope:()=>({projectId:i.projectId,kind:'issue_draft',sourceId:i.id+':'+i.draftRevision})});dialog('Revise Draft',[field('Title',input('title',i.title,true,'','text',160)),field('Body',area('body',i.body,true,'',12000)),field('Summary (Optional)',area('summary',i.ownerSummary?.summary||'',false,'Plain-English goal and behavior',1600)),field('What To Test (Optional)',area('whatToTest',(i.ownerSummary?.whatToTest||[]).join('\n'),false,'One step and expected result per line',12000)),field('Important Limitations (Optional)',area('summaryLimits',(i.ownerSummary?.limitations||[]).join('\n'),false,'One limitation per line',7000)),picker.root],'issue.revise',async f=>({...base,title:f.get('title'),body:f.get('body'),...f.get('summary').trim()?{ownerSummary:{summary:f.get('summary'),whatToTest:f.get('whatToTest').split(/\r?\n/).filter(x=>x.trim()),limitations:f.get('summaryLimits').split(/\r?\n/).filter(x=>x.trim())}}:{},artifactIds:(await sealPickers([picker]))[0].map(x=>x.id)}),'Save Revision',[picker]);}
}
function replacementIssueLabel(i){const ref=i.external?.provider==='github'&&i.external.number?`#${i.external.number}`:(i.displayId||i.id);const chars=Array.from(i.title);return {full:ref+' — '+i.title,short:ref+' — '+(chars.length>38?chars.slice(0,38).join('').trimEnd()+'…':i.title)};}
function retireIssueDialog(p,i){
 const q=p.queueControl,w=p.worker?.taskId===i.id?p.worker:null,binding=w?{taskId:w.taskId,runId:w.runId,generation:w.generation,phase:w.phase,checkpointId:w.checkpoint?.id??null}:null;
 const candidates=(data.issues||[]).filter(v=>v.projectId===p.id&&v.id!==i.id&&v.status==='open'&&v.queued&&v.approval);
 dialog('Retire Selected Issue',[el('h3',{text:i.title}),el('p',{class:'row-meta',text:p.name+' · Draft Revision '+i.draftRevision+' · '+(i.external?.number?'GitHub Issue #'+i.external.number:i.external?.provider||'Local Issue')}),
 el('p',{text:w?'Worker: '+w.phase+' · Generation '+w.generation+' · Checkpoint '+(w.checkpoint?.id||'None'):'No worker has started this issue.'}),
 el('p',{class:'fineprint',text:'Retirement is Not Planned, not PM success. The current issue stays selected until any retained worker stops and the actual provider closure is verified. No merge, release, or delete authority.'}),
 field('Reason',area('reason','',true,'Why is this work being retired?',1200)),field('Replacement Issue (Optional)',el('select',{name:'replacementIssueId'},el('option',{value:'',text:'No Replacement'}),candidates.map(v=>{const l=replacementIssueLabel(v);return el('option',{value:v.id,text:l.short,title:l.full,'aria-label':l.full})}))),
 el('label',{},el('input',{type:'checkbox',name:'confirmRetirement',required:true}),'I confirm this exact selected issue should be retired.')],'issue.retire',f=>({projectId:p.id,issueId:i.id,draftRevision:i.draftRevision,queueRevision:q.revision,externalId:i.external.externalId,worker:binding,reason:f.get('reason'),replacementIssueId:f.get('replacementIssueId')||null,confirmRetirement:f.has('confirmRetirement')}),'Approve Retirement');
}
function issueQueueAction(p,i,action){
 const labels={'queue.add':'Queue Issue','queue.remove':'Unqueue Issue','queue.start':'Start','issue.local_close':'Verify Local Closure'};
 dialog(labels[action],[el('h3',{text:i.title}),el('p',{text:action==='queue.start'?'Select this exact issue; the worker must independently acknowledge actual start.':action==='issue.local_close'?'Requires the exact terminal worker receipt.':'Update queue membership; issue history is retained.'})],action,()=>({projectId:p.id,issueId:i.id,queueRevision:p.queueControl?.revision||0}),'Confirm');
}
function queueSettings(p){
 const q=p.queueControl||{revision:0,autoImplementation:false,autoOrder:false};
 dialog('Queue Settings',[el('label',{class:'activity-control'},el('input',{type:'checkbox',name:'autoImplementation',checked:q.autoImplementation}),"Auto-Implementation"),el('p',{class:'fineprint',text:'Select eligible queued work automatically; does not execute a worker.'}),el('label',{class:'activity-control'},el('input',{type:'checkbox',name:'autoOrder',checked:q.autoOrder}),"Auto-Order"),el('p',{class:'fineprint',text:'Accept scoped agent ordering recommendations independently of automatic selection.'}),el('label',{class:'activity-control'},el('input',{type:'checkbox',name:'autoBatch',checked:q.autoBatch!==false}),"Auto-Batch"),el('p',{class:'fineprint',text:'Plan only demonstrably compatible approved GitHub queue work. Manual batching stays available; active work is never changed.'})],'queue.settings',f=>({projectId:p.id,queueRevision:q.revision,autoImplementation:f.has('autoImplementation'),autoOrder:f.has('autoOrder'),autoBatch:f.has('autoBatch')}),'Save Settings');
}
function issueCard(p,i,{queueIndex=-1,queueRows=[],onMove=null}={}){
 const q=p.queueControl||{},active=q.activeIssueId===i.id,source=(data.intakes||[]).find(r=>r.id===i.requestId),draft=['draft','changes_requested'].includes(i.status);
 const actions=el('div',{class:'project-actions'});
 const duplicate=i.duplicatePreflight?.create||i.duplicatePreflight?.draft;if(i.status==='duplicate_pending'||i.status==='duplicate_match'||duplicate&&['match','ambiguous','unavailable'].includes(duplicate.outcome)){actions.append(el('p',{class:'row-meta',text:duplicate?.reason||'Repository duplicate check required before draft review.'}));for(const match of duplicate?.candidates||[])if(match.relation==='duplicate'||match.relation==='uncertain')actions.append(link('#'+match.number+' · '+match.title,match.url));if(duplicate?.linkedIssueId)actions.append(button('Open Existing Issue',()=>page('issues',duplicate.linkedIssueId),{kind:'text-button'}));if(i.status==='duplicate_match'&&!duplicate?.linkedIssueId)actions.append(el('p',{class:'fineprint',text:'Use Import Issue for existing untracked work; no new issue will be created.'}));}
 if(active){const w=(data.commandDeck?.progress||[]).find(v=>v.id===i.id);if(w){const working=w.working&&activeWorker(p);if(w.ciLabel)actions.append(el('span',{class:'row-meta',text:w.ciLabel}));actions.append(el('span',{class:'row-meta',text:w.working&&!working?projectReason(p):w.reason}));if(w.summary&&w.summary!==w.reason)actions.append(el('p',{class:'row-meta',text:w.summary}));if(w.releaseEvidenceUrl)actions.append(link('Release Evidence',w.releaseEvidenceUrl));if(w.ciEvidenceUrl)actions.append(link('CI Evidence',w.ciEvidenceUrl));if(w.reviewId)actions.append(button('Open Review',()=>page('reviews',w.reviewId),{kind:'text-button'}));}}
 if(i.pm)actions.append(button('PM Testing • '+(i.pm.status==='approved'?'Approved':i.pm.status==='changes_requested'?'Changes Requested':i.pm.status==='superseded'?'Superseded':'Review'),()=>page('reviews',i.pm.id),{kind:'text-button'}));
 if(i.pm?.latestGrade)actions.append(el('span',{class:'row-meta',text:'Latest PM Grade: '+i.pm.latestGrade}));
 if(i.draftDeleteEligible)actions.append(button('Delete Draft',()=>issueDraftDialog(i,'delete'),{disabled:!online}));
 if(draft){actions.append(i.status==='changes_requested'?(i.adoption?button('Open Historical Review',()=>page('reviews',i.id),{kind:'text-button'}):button('Revise Draft',()=>issueDraftDialog(i,'revise'),{kind:'primary',disabled:!online})):button('Review Issue Draft',()=>page('reviews',i.id),{kind:'primary'}));}
 if(i.status==='open'){
  if(active&&i.manualRecovery?.status==='awaiting_reconciliation'){const r=i.manualRecovery.proof;actions.append(button('Reconcile Prior PM',()=>dialog('Reconcile Prior PM',[el('p',{text:'This exact issue already merged and deployed. Record the prior owner decision only; no provider action or repeat release.'}),el('p',{text:r.facts.priorApproval.quote}),el('p',{class:'row-meta',text:r.facts.priorApproval.approvedAt+' · '+r.facts.priorApproval.sourceId}),el('p',{class:'row-meta',text:'Candidate '+r.binding.candidate+' · Merge '+r.facts.mergeSha+' · Deployment '+r.facts.deploymentId}),link('Qualification',r.facts.qualificationUrl),link('Actual Release',r.facts.releaseUrl),el('label',{},el('input',{type:'checkbox',name:'confirm',required:true}),'I confirm this exact prior manual PM approval and completed delivery.')],'issue.reconcile_completed',f=>({projectId:p.id,issueId:i.id,queueRevision:q.revision,draftRevision:i.draftRevision,candidate:r.binding.candidate,sourceId:r.facts.priorApproval.sourceId,confirm:f.has('confirm')}),'Record Reconciliation'),{disabled:!online,kind:'primary'}));}
  if(active&&!q.activeBatch&&!i.retirement&&i.external&&i.approval){const retained=p.worker&&!['succeeded','failed','cancelled'].includes(p.worker.phase);actions.append(button('Retire Selected Issue',()=>retireIssueDialog(p,i),{disabled:!online||!!(retained&&(!p.worker.checkpoint||p.worker.phase==='cancel_requested'))}));if(retained&&!p.worker.checkpoint)actions.append(el('span',{class:'row-meta',text:'Pause worker for a checkpoint before retirement.'}));}
  if(queueIndex>=0&&i.adoption&&q.activeIssueId&&!q.activeBatch&&!(p.worker&&!['succeeded','failed','cancelled'].includes(p.worker.phase)))actions.append(button('Prioritize Imported Issue',()=>dialog('Prioritize Imported Issue',[el('p',{text:'Requeue the untouched automatically selected issue, then select this existing issue. No running worker is preempted.'}),field('Owner Priority Evidence URL',input('evidenceUrl','',true,'https://…','url',2048)),el('label',{},el('input',{type:'checkbox',name:'confirmUntouched',required:true}),'I confirm the selected issue has not started and prioritize this import.')],'queue.prioritize_adopted',f=>({projectId:p.id,issueId:i.id,queueRevision:q.revision,evidenceUrl:f.get('evidenceUrl'),confirmUntouched:f.has('confirmUntouched')}),'Prioritize'),{disabled:!online}));
  if(queueIndex>=0){actions.append(button('Start',()=>issueQueueAction(p,i,'queue.start'),{kind:'primary',disabled:!online||!!q.activeIssueId||p.status==='shelved'||!!p.shelfRequested||!!(p.worker&&!['succeeded','failed','cancelled'].includes(p.worker.phase))}),button('Unqueue',()=>issueQueueAction(p,i,'queue.remove'),{disabled:!online}),button('Move Up',()=>onMove(queueIndex,queueIndex-1),{disabled:!online||queueIndex===0}),button('Move Down',()=>onMove(queueIndex,queueIndex+1),{disabled:!online||queueIndex===queueRows.length-1}));}
  else if(!active&&!i.batchRootId)actions.append(button('Queue Issue',()=>issueQueueAction(p,i,'queue.add'),{disabled:!online}));
  else if(!i.retirement&&['local','site'].includes(i.external?.provider)&&p.worker?.phase==='succeeded'&&p.worker.taskId===i.id&&(!i.pmRequired||i.pm?.status==='approved'))actions.append(button('Verify Local Closure',()=>issueQueueAction(p,i,'issue.local_close'),{disabled:!online}));
 }
 const cls=draft?'pending':i.status==='verification_pending'?'stale':i.status==='closed'?'complete':active?'active':'waiting';
 const card=el('article',{class:'issue-card','data-issue-id':i.id},el('header',{},queueIndex>=0?el('span',{class:'queue-drag-handle',role:'img','aria-label':'Drag To Reorder',title:'Drag To Reorder',text:'⋮⋮'}):null,el('h3',{text:(queueIndex>=0?(queueIndex+1)+'. ':'')+i.title}),issueBadge(i)),el('p',{class:'row-meta',text:(source?source.source.channel[0].toUpperCase()+source.source.channel.slice(1)+' Request':'Source Request')+' · Draft Revision '+i.draftRevision}),i.feedback?el('p',{class:'feedback-note',text:i.feedback}):null,
 i.retirement?el('div',{class:'row-meta'},el('p',{text:'Retirement: '+i.retirement.reason}),i.retirement.replacement?el('p',{},'Replacement: ',i.retirement.replacement.url?link(i.retirement.replacement.title,i.retirement.replacement.url):i.retirement.replacement.title):null,el('p',{text:i.status==='retired'?'Not Planned · history retained':'Awaiting actual worker stop and provider verification; no new dispatch.'})):null,i.adoption?el('p',{class:'row-meta',text:'Existing Issue · Receipt Only'}):null,el('div',{class:'project-actions'},i.external?.url?link(i.external.number?'GitHub Issue #'+i.external.number:'Provider Issue',i.external.url,'button-link'):null,i.external?.prUrl?link('Pull Request',i.external.prUrl,'button-link'):null,i.external?.checksUrl?link('Checks',i.external.checksUrl,'button-link'):null),
 i.status==='verification_pending'?el('p',{class:'fineprint',text:'One creation attempt reserved. Verify the exact provider receipt; never retry creation blindly.'}):null,i.status==='approved'?el('p',{class:'fineprint',text:'Draft approved; scoped adapter must reserve the single creation attempt.'}):null,artifactList([...(source?.input.artifactIds||[]),...(i.feedbackArtifacts||[]),...(i.draftArtifacts||[])]),i.queuePending?el('p',{class:'fineprint',text:'Queue Full · awaiting available queue slot.'}):null,
 draft?null:button('Source And Exact Draft',()=>openDetail('Source And Exact Draft',()=>el('div',{class:'layer-section'},el('h3',{text:i.title}),el('p',{class:'row-meta',text:'Issue Identity: '+i.id}),source?el('p',{class:'row-meta',text:'Source Receipt: '+source.source.sourceId}):null,source?el('p',{class:'source-text',text:source.input.text}):null,draftPreview(i.body),i.approval?el('p',{class:'row-meta',text:'Approved '+dateTime(i.approval.approvedAt)}):null,i.external?.receipt?.evidenceUrl?link('Verified Receipt',i.external.receipt.evidenceUrl):null)),{kind:'text-button'}),actions);
 if(queueIndex>=0&&online){const handle=card.querySelector('.queue-drag-handle');let dragging=false,over=null;const target=e=>document.elementFromPoint(e.clientX,e.clientY)?.closest('article.issue-card');const clear=()=>{over?.classList.remove('queue-drop-target');over=null;dragging=false;card.classList.remove('queue-dragging')};handle.addEventListener('pointerdown',e=>{if(e.button!==0)return;e.preventDefault();handle.setPointerCapture(e.pointerId);dragging=true;card.classList.add('queue-dragging')});handle.addEventListener('pointermove',e=>{if(!dragging)return;const t=target(e);if(t!==over){over?.classList.remove('queue-drop-target');over=t;if(over!==card)over?.classList.add('queue-drop-target')}if(e.clientY<75)window.scrollBy(0,-35);else if(e.clientY>innerHeight-75)window.scrollBy(0,35)});handle.addEventListener('pointerup',e=>{if(!dragging)return;const t=target(e),id=t?.dataset.issueId,to=queueRows.findIndex(x=>x.id===id);clear();if(handle.hasPointerCapture(e.pointerId))handle.releasePointerCapture(e.pointerId);if(to>=0&&to!==queueIndex)onMove(queueIndex,to)});handle.addEventListener('pointercancel',clear);handle.addEventListener('lostpointercapture',clear);}
 return card;
}
function batchDialog(p,all,split){
 const q=p.queueControl||{},root=q.activeIssueId,v=p.batchAvailability||{},ids=split?(q.activeBatch?.issueIds||[]).filter(id=>id!==root):(v.groupEligibleIssueIds||[]),rows=ids.map(id=>all.find(i=>i.id===id)).filter(Boolean);
 if(split?!v.splitAvailable:!v.groupAvailable){toast(v.reason||'Batching Is Unavailable',true);return;}
 const checkboxes=rows.map(i=>el('input',{type:'checkbox',name:'member',value:i.id})),count=el('p',{class:'row-meta','aria-live':'polite',text:'0 Selected'}),primary=el('p',{class:'row-meta','aria-live':'polite',text:'Primary Issue: None'});
 const update=()=>{const picked=rows.filter((_,n)=>checkboxes[n].checked);count.textContent=picked.length+' Selected';primary.textContent='Primary Issue: '+(picked[0]?.title||'None');};
 checkboxes.forEach(c=>c.addEventListener('change',update));
 const chooseAll=button('Select All',()=>{checkboxes.forEach((c,n)=>c.checked=split||n<20);update()},{disabled:!split&&rows.length>20}),clear=button('Deselect All',()=>{checkboxes.forEach(c=>c.checked=false);update()});
 dialog(split?'Split Related Batch':'Batch Issues',[el('p',{text:split?'Requeue selected companions; the primary issue remains.':'Only structurally eligible issues are shown. Select genuinely related scopes in queue order; one worker and combined PM. Nothing is preselected.'}),split?null:el('p',{class:'row-meta',text:'Include the untouched current issue to combine it. Otherwise the batch is queued in normal order; no running work is interrupted.'}),
 el('div',{class:'project-actions'},chooseAll,clear),!split&&rows.length>20?el('p',{class:'row-meta',text:'Select up to 20 eligible issues manually.'}):null,count,split?null:primary,...rows.map((i,n)=>el('label',{class:'activity-control'},checkboxes[n],(i.external?.number?'#'+i.external.number+' · ':'')+i.title)),split?null:field('Compatibility And Dependency Reason',area('reason','',true,'Shared source, tests and order',1200))],split?'queue.batch_split':'queue.batch_group',f=>{const selected=f.getAll('member');if(selected.length<(split?1:2)||!split&&selected.length>20)throw Error(split?'Choose at least one companion.':'Choose 2–20 eligible related issues.');return {projectId:p.id,queueRevision:q.revision,issueIds:selected,...split?{}:{reason:f.get('reason')}}},split?'Requeue Selected':'Batch Issues');
}
function planDialog(p,all,old){
 const q=p.queueControl||{},ids=old.eligibleIssueIds||[],rows=ids.map(id=>all.find(i=>i.id===id)).filter(Boolean);
 if(rows.length<2){toast("At least two eligible queued issues required. Split invalid plans to repair.",true);return;}
 const checks=rows.map(i=>el("input",{type:"checkbox",name:"member",value:i.id})),count=el("p",{class:"row-meta","aria-live":"polite",text:"0 Selected"});
 const update=()=>{count.textContent=checks.filter(c=>c.checked).length+" Selected";};
 checks.forEach(c=>c.addEventListener("change",update));
 dialog("Edit Planned Batch",[
 el("p",{text:"Choose exact approved queued members. The current worker remains unchanged; the complete group becomes selected together when eligible."}),
 el("p",{class:"row-meta",text:"Choose the complete replacement membership. Current plan remains unchanged until Save."}),
 el("div",{class:"project-actions"},button("Select All",()=>{checks.forEach(c=>c.checked=true);update()},{disabled:rows.length>20}),button("Deselect All",()=>{checks.forEach(c=>c.checked=false);update()})),
 count,...rows.map((i,n)=>el("label",{class:"activity-control"},checks[n],"#"+i.external.number+" · "+i.title)),
 field("Compatibility And Dependency Reason",area("reason",old.reason||"",true,"Shared work and required order",1200))
 ],"queue.plan_save",f=>{const member=f.getAll("member");if(member.length<2||member.length>20)throw Error("Choose 2–20 exact eligible issues.");return {projectId:p.id,queueRevision:q.revision,issueIds:member,reason:f.get("reason"),planId:old.id}},"Save Planned Batch");
}
function plannedCard(p,plan,all,form,rows,move){
 const first=rows.findIndex(i=>i.id===plan.issueIds[0]),end=first+plan.issueIds.length-1;
 return el("article",{class:"issue-card","data-planned-batch":plan.id,"data-issue-id":plan.issueIds[0]},el("header",{},el("h3",{text:"Planned Batch · "+plan.issueIds.length+" Issues"}),statusBadge(plan.blockedReason?"blocked":"queued")),
 plan.blockedReason?el("p",{class:"feedback-note",text:plan.blockedReason}):null,el("p",{class:"row-meta",text:plan.reason}),plan.autoBatchEvidence?el("details",{},el("summary",{text:"Auto-Batch Evidence"}),el("p",{text:"Source "+plan.autoBatchEvidence.source.commit.slice(0,12)+" · "+plan.autoBatchEvidence.observedAt}),el("p",{text:plan.autoBatchEvidence.releasePath}),el("ul",{},plan.autoBatchEvidence.integratedTests.map(v=>el("li",{text:v}))),el("p",{text:"Excluded Work"}),el("ul",{},plan.autoBatchEvidence.excluded.map(v=>el("li",{text:(all.find(i=>i.id===v.issueId)?.title||v.issueId)+": "+v.reason})))):null,el("ol",{},plan.issueIds.map(id=>{const i=all.find(x=>x.id===id);return el("li",{text:(i?.external?.number?"#"+i.external.number+" · ":"")+(i?.title||id)})})),
 el("div",{class:"project-actions"},button("Edit Planned Batch",()=>planDialog(p,all,plan),{disabled:!online||plan.eligibleIssueIds.length<2}),button("Split Planned Batch",()=>dialog("Split Planned Batch",[el("p",{text:"Return these planned members to individual queue items. Existing approval and active work remain unchanged."})],"queue.plan_split",()=>({projectId:p.id,queueRevision:p.queueControl.revision,planId:plan.id}),"Split Planned Batch"),{disabled:!online}),
 button("Move Up",()=>move(first,first-1),{disabled:!online||first<=0}),button("Move Down",()=>move(first,end+1),{disabled:!online||first<0||end>=rows.length-1}),!p.queueControl.activeIssueId&&first===0?button("Start Planned Batch",()=>dialog("Start Planned Batch",[el("p",{text:"Select all members together as one worker and PM."})],"queue.start",()=>({projectId:p.id,issueId:plan.issueIds[0],queueRevision:p.queueControl.revision}),"Start"),{disabled:!online||!!plan.blockedReason}):null));
}
function issues(forProject=''){
 const eligible=data.projects.filter(p=>p.identity);if(!eligible.some(p=>p.id===issueProject))issueProject=eligible[0]?.id||'';const chosen=forProject||issueProject;
 const p=project(chosen),q=p?.queueControl||{revision:0,autoImplementation:false,autoOrder:false},all=(data.issues||[]).filter(i=>i.projectId===chosen),rows=all.filter(i=>i.queued&&i.status==='open').sort((a,b)=>a.position-b.position);
 const select=el('select',{'aria-label':'Issue Project',onChange:e=>{if(forProject)page('issues',e.target.value);else{issueProject=e.target.value;render()}}},eligible.map(x=>el('option',{value:x.id,text:x.name,selected:x.id===chosen})));
 const form=el('form',{class:'queue-controls'},feedback());
 const plans=p?.batchAvailability?.plannedBatches||[];
 const unit=i=>i.plannedBatchId?rows.filter(x=>x.plannedBatchId===i.plannedBatchId).map(x=>x.id):[i.id];
 const move=(a,b)=>{if(a===b||a<0||b<0||b>=rows.length)return;const source=unit(rows[a]),target=unit(rows[b]);if(source.includes(rows[b].id))return;const ids=rows.map(x=>x.id).filter(id=>!source.includes(id));const at=ids.indexOf(target[0])+(b>a?target.length:0);ids.splice(at,0,...source);mutate('queue.order',{projectId:p.id,queueRevision:q.revision,issueIds:ids},form)};
 return [head('Issue Library','',button('Request Issue',()=>requestIssueDialog(chosen),{kind:'primary',disabled:!online||!eligible.length})),
 p?el('div',{class:'controls-bar'},select,p.identity?.provider==='github'?button('Import Issue',()=>adoptIssueDialog(p),{disabled:!online||p.status==='shelved'||!!p.shelfRequested}):null,p.identity.provider==='github'?button('Batch Issues',()=>batchDialog(p,all,false),{disabled:!online||!p.batchAvailability?.groupAvailable}):null):empty('No Registered Projects','Register a stable project identity to request issues.',el('a',{href:'#projects'},'Projects')),
 p?el('div',{class:'summary-strip'},el('span',{class:'status '+(q.autoImplementation?'active':'waiting'),text:'Auto-Implementation: '+(q.autoImplementation?'On':'Off')}),el('span',{class:'status '+(q.autoOrder?'active':'waiting'),text:'Auto-Order: '+(q.autoOrder?'On':'Off')}),el('span',{class:'status '+(q.autoBatch!==false?'active':'waiting'),text:'Auto-Batch: '+(q.autoBatch!==false?'On':'Off')})):null,
 p&&all.some(i=>['draft','changes_requested'].includes(i.status))?section('Issue Draft Approval',all.filter(i=>['draft','changes_requested'].includes(i.status)).map(i=>issueCard(p,i))):null,
 p&&q.activeIssueId?section(q.activeBatch?'Selected Batch':'Selected Issue',[...all.filter(i=>i.id===q.activeIssueId).map(i=>issueCard(p,i)),q.activeBatch?el('div',{class:'issue-card'},el('h3',{text:'Related Issues · One Worker'}),el('p',{text:q.activeBatch.reason}),q.activeBatch.autoBatchEvidence?el('details',{},el('summary',{text:'Auto-Batch Evidence'}),el('p',{text:'Source '+q.activeBatch.autoBatchEvidence.source.commit.slice(0,12)+' · '+q.activeBatch.autoBatchEvidence.observedAt}),el('p',{text:q.activeBatch.autoBatchEvidence.releasePath}),el('ul',{},q.activeBatch.autoBatchEvidence.integratedTests.map(t=>el('li',{text:t}))),el('ul',{},q.activeBatch.autoBatchEvidence.excluded.map(x=>el('li',{text:(all.find(i=>i.id===x.issueId)?.title||x.issueId)+': '+x.reason})))):null,el('ul',{},q.activeBatch.issueIds.map(id=>{const i=all.find(v=>v.id===id);return el('li',{},i?.external?.url?link('Issue #'+i.external.number,i.external.url):null,' '+(i?.title||id)+' · '+(i?.presentationStatus?.label||'Verifying'))})),button('Split Batch',()=>batchDialog(p,all,true),{disabled:!online||!p.batchAvailability?.splitAvailable})):null]):null,
 p&&q.recommendation?.queueRevision===q.revision?section('Order Recommendation',el('div',{class:'issue-card'},el('p',{text:q.recommendation.reason}),el('ol',{},q.recommendation.issueIds.map(id=>el('li',{text:all.find(i=>i.id===id)?.title||id}))),button('Apply Recommendation',()=>mutate('queue.order',{projectId:p.id,queueRevision:q.revision,issueIds:q.recommendation.issueIds},form),{disabled:!online}))):null,
 p?section('Managed Queue',rows.length||plans.length?el('div',{},form,rows.map((i,n)=>{const plan=plans.find(b=>b.id===i.plannedBatchId);if(!plan)return issueCard(p,i,{queueIndex:n,queueRows:rows,onMove:move});return rows.find(x=>x.plannedBatchId===plan.id)?.id===i.id?plannedCard(p,plan,all,form,rows,move):null}),plans.filter(b=>!rows.some(i=>i.plannedBatchId===b.id)).map(b=>plannedCard(p,b,all,form,rows,move))):empty('Queue Empty','Approved provider issues enter this queue after verified materialization.')):null,
 p?section('Issue Records',all.filter(i=>!i.queued&&i.id!==q.activeIssueId&&!['draft','changes_requested'].includes(i.status)).map(i=>issueCard(p,i))):null].filter(Boolean);
}
async function sealPickers(pickers){
 if(busy)throw Error("Workspace is busy");busy=true;requestSerial++;
 try{const out=[];for(const p of pickers)out.push(await p.seal());if(out.some(a=>a.length)){const r=await fetch('/api/state',{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(12000)});if(!r.ok)throw Error("Attachments sealed; refresh workspace and retry same draft");data=validateState(await r.json());}return out;}finally{busy=false;void 0}
}
function privateBinding(id){return (data.artifactBindings||[]).find(b=>b.id===id&&b.verified)}
function artifactURL(id,download=false){return '/api/attachments/files/'+encodeURIComponent(id)+(download?'?download=1':'')}
function downloadArtifact(b,noteRaster=false){return el('a',{href:artifactURL(b.id,true),download:b.name,class:'button-link attachment-download','aria-label':'Download '+b.name,title:'Download '+b.name},noteRaster?el('img',{class:'note-download-raster',src:'/assets/action-download.png',width:22,height:22,alt:'','aria-hidden':'true'}):icon('download'));}
function previewThumb(b,{className='attachment-thumb',label=b.name}={}){return el('button',{type:'button',class:'attachment-preview-trigger','aria-label':'Preview '+b.name,title:'Preview '+b.name,onClick:e=>previewArtifact(b,e.currentTarget)},el('img',{src:artifactURL(b.id),alt:label,class:className,loading:'lazy'}));}
function previewArtifact(b,origin=document.activeElement){
 if(!raster(b.mime)){previewEvidenceFile(b,origin);return}const d=el('dialog',{class:'preview-dialog','aria-label':'Full-Size Preview'}),content=el('div',{class:'dialog-inner'}),heading=el('header',{},el('h2',{text:b.name}),button('Close',()=>d.close()));
 const img=el('img',{src:artifactURL(b.id),alt:b.name,style:'width:100%;max-width:none'}),pane=el('div',{class:'artifact-preview-pane'},img),label=el('span',{text:'100%'}),range=el('input',{type:'range',min:25,max:300,step:25,value:100,'aria-label':'Image Zoom'});
 const set=v=>{range.value=String(v);img.style.width=v+'%';label.textContent=v+'%'};
 range.addEventListener('input',()=>set(Number(range.value)));
 const controls=el('div',{class:'project-actions'},button('Zoom Out',()=>set(Math.max(25,Number(range.value)-25))),range,label,button('Zoom In',()=>set(Math.min(300,Number(range.value)+25))),button('Reset',()=>set(100)),downloadArtifact(b));
 content.append(heading,el('p',{class:'row-meta',text:b.width+'×'+b.height+' · '+sizeLabel(b.size)+' · Verified Original'}),controls,pane);d.append(content);document.body.append(d);d.addEventListener('close',()=>{d.remove();if(origin?.isConnected)origin.focus({preventScroll:true})},{once:true});d.showModal();
}
function evidenceDialog(label,content,origin=document.activeElement){
 const d=el('dialog',{class:'evidence-reference-dialog','aria-label':label}),close=button('Close',()=>d.close());
 d.append(el('div',{class:'dialog-inner'},el('header',{},el('h2',{text:label}),close),content));
 document.body.append(d);d.addEventListener('close',()=>{d.remove();if(origin?.isConnected)origin.focus({preventScroll:true})},{once:true});d.showModal();close.focus();return d;
}
function previewEvidenceFile(b,origin){
 const body=el('div',{class:'evidence-file-content'},el('p',{class:'row-meta',text:b.mime+' · '+sizeLabel(b.size)+' · Verified Original'}),downloadArtifact(b));
 const pane=el('div',{class:'evidence-file-pane'});body.append(pane);
 const d=evidenceDialog(b.name,body,origin);
 if(attachmentPreviewKind(b.mime)!=='text'){
   pane.append(el('p',{text:b.mime==='application/pdf'?'PDF preview is not available in this viewer. Verified file metadata is shown; download the sealed original if needed.':'This format is not safely rendered in Workbench. Download the verified original if needed.'}));
   return;
 }
 pane.append(el('p',{class:'row-meta',text:'Loading verified text…'}));
 const controller=new AbortController();d.addEventListener('close',()=>controller.abort(),{once:true});
 fetch(artifactURL(b.id),{credentials:'same-origin',cache:'no-store',redirect:'error',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)])}).then(async response=>{
   if(!response.ok)throw Error('Verified attachment unavailable ('+response.status+')');
   return decodeVerifiedEvidence(b,new Uint8Array(await response.arrayBuffer()));
 }).then(text=>{if(d.isConnected)pane.replaceChildren(el('pre',{class:'evidence-file-text',text}))}).catch(e=>{if(d.isConnected)pane.replaceChildren(el('p',{class:'feedback-note',text:'Cannot preview verified text: '+e.message}))});
}
function pmEvidenceLink(label,raw){
 const kind=pmLinkKind(raw);if(!kind)return null;if(kind==='external')return reviewLink(label,raw);
 return button(label,()=>{
  const binding=evidenceBinding(raw,location.origin,data.artifactBindings||[]);
  if(binding){previewArtifact(binding);return;}
  evidenceDialog(label,el('div',{class:'evidence-file-content'},el('p',{text:'Retained Source Reference · No sealed in-app copy is available for this URL. The referenced content is not opened or fetched.'}),el('pre',{class:'evidence-file-text',text:raw}),button('Copy Source URL',async()=>{try{await navigator.clipboard.writeText(raw);toast('Copied Source URL')}catch{toast('Clipboard unavailable',true)}})));
 },{kind:'text-button'});
}
function pmDestinationLink(label,raw){return pmLinkKind(raw,[raw])==='external'?reviewLink(label,raw):null}
function routePMMarkdownLinks(root,review){
 for(const a of root.querySelectorAll('.markdown-body a')){
   if(pmLinkKind(a.href,[review?.appUrl,review?.guideUrl].filter(Boolean))!=='external'){
     const replacement=pmEvidenceLink(a.textContent,a.href);if(replacement)a.replaceWith(replacement);else a.replaceWith(document.createTextNode(a.textContent));
   }
 }
 return root;
}
function artifactList(ids,{noteRaster=false}={}){const distinct=[...new Set(ids||[])];if(!distinct.length)return null;
 return el('div',{class:'attachment-list'},el('h4',{text:'Private Attachments'}),distinct.map(id=>{const b=privateBinding(id);if(!b)return el('p',{class:'row-meta',text:'Legacy metadata reference: '+id});return el('div',{class:'file-row'},raster(b.mime)?previewThumb(b):el('button',{type:'button',class:'attachment-file-icon','aria-label':'Preview '+b.name,title:'Preview '+b.name,onClick:e=>previewArtifact(b,e.currentTarget)},b.name.split('.').at(-1).toUpperCase()),el('div',{class:'file-detail'},el('strong',{text:b.name}),el('span',{text:sizeLabel(b.size)+(b.width?' · '+b.width+'×'+b.height:'')})),downloadArtifact(b,noteRaster))}));
}
function newWorkshopDialog(previous=null){
 const draftId=crypto.randomUUID(),pid=previous?.projectId||'',select=projectSelect('projectId',pid);if(previous)select.disabled=true;
 const title=previous?previous.title:'',desc=previous?previous.description:'';
 dialog(previous?'New Workshop Iteration':'New Workshop',[field('Project',select),field('Title',input('title',title,true,'Workshop Title','text',160)),field('Description',area('description',desc,false,'Question or direction to compare',3000))],
 'review.workshop_save',f=>({projectId:previous?pid:f.get('projectId'),draftId,draftRevision:0,title:f.get('title'),description:f.get('description'),...(previous?{previousReviewId:previous.id}:{}),options:previous?previous.options.map(o=>({label:o.label,description:o.description,artifactId:o.artifactId})):[],artifactIds:previous?.artifactIds||[]}),'Create Draft');
}
const visualGrades=['','A++','A+','A','A-','B+','B','B-','C+','C','C-','D+','D','D-','F'];
function workshopDraft(r){
 let options=r.options.map(o=>({id:o.id,artifactId:o.artifactId,label:o.label,description:o.description})),support=[...(r.artifactIds||[])],working=false;
 const form=el('form',{class:'workshop-draft'}),rows=el('div',{class:'workshop-options'}),supportList=el('div',{}),scope=()=>({projectId:r.projectId,kind:'review',sourceId:r.draftId});
 const opts=attachmentPicker({scope,imagesOnly:true,label:'Visual Options (PNG/JPEG)'}),files=attachmentPicker({scope,label:'Supporting Files (Optional)'});
 const title=input('title',r.title,true,'','text',160),desc=area('description',r.description,false,'',3000);
 function draw(){rows.replaceChildren(...options.map((o,n)=>{const b=privateBinding(o.artifactId);return el('article',{class:'workshop-option'},b?el('img',{src:artifactURL(b.id),alt:o.label,class:'workshop-raster'}):null,el('p',{class:'row-meta',text:o.id}),field('Option '+(n+1)+' Label',el('input',{value:o.label,maxlength:160,required:true,onInput:e=>o.label=e.target.value})),field('Description',el('textarea',{rows:2,maxlength:1500,onInput:e=>o.description=e.target.value},o.description)),button('Remove Option',()=>{options.splice(n,1);draw()},{disabled:working}))}));supportList.replaceChildren(artifactList(support)||el('span',{}),...support.map(id=>button('Remove '+(privateBinding(id)?.name||'Reference'),()=>{support=support.filter(x=>x!==id);draw()})))}
 draw();
 form.append(field('Title',title),field('Description',desc),rows,opts.root,supportList,files.root,feedback(),el('div',{class:'submit-row'},el('button',{type:'submit',class:'primary',disabled:!online},'Save Draft'),button('Publish Review',()=>{dialog('Publish Workshop',[el('p',{text:'Publish the last saved exact revision for visual feedback. Unsaved edits are not included.'})],'review.workshop_publish',()=>({id:r.id,draftRevision:r.draftRevision}),'Publish Review')},{disabled:!online||r.options.length<2})));
 form.addEventListener('paste',e=>{if(!opts.root.contains(e.target)&&!files.root.contains(e.target))opts.paste(e)});
 form.addEventListener('submit',async e=>{e.preventDefault();if(working||busy||!online)return;if(options.length+opts.count>5||support.length+files.count>5){setFormFeedback(form,'Remove existing items before adding more than five.');return}working=true;
  try{const [newOpts,newFiles]=await sealPickers([opts,files]);await mutate('review.workshop_save',{projectId:r.projectId,draftId:r.draftId,draftRevision:r.draftRevision,previousReviewId:r.previousReviewId,title:title.value,description:desc.value,options:[...options.map(({id,...o})=>o),...newOpts.map(f=>({artifactId:f.id,label:f.name.replace(/\.[^.]+$/,''),description:''}))],artifactIds:[...support,...newFiles.map(f=>f.id)]},form);}catch(e){setFormFeedback(form,e.message)}finally{working=false}
 });
 return form;
}
function visualMarkdown(r){return '# '+r.title+'\n'+(r.description||'')+'\n\n'+(r.options||[]).map(o=>'## '+o.label+'\n'+(o.description||'')+(o.visualId?'\nVisual ID: '+o.visualId:'')).join('\n\n')+(r.decision?'\n\n## Recorded Preference\n'+(r.options.find(o=>o.id===r.decision.optionId)?.label||r.decision.optionId)+'\nGrade: '+(r.decision.grade||'Not Graded')+'\n'+r.decision.notes+(r.decision.ratings||[]).map(x=>'\n- '+x.optionId+' · '+(x.grade||'Not Graded')+' · '+x.notes).join(''):'')}
function workshopDetail(r){
 const header=el('div',{class:'meta-line'},el('span',{class:'row-meta',text:projectName(r.projectId)+' · Iteration '+r.iteration+' · Draft Revision '+r.draftRevision}),el('span',{class:'status '+(r.status==='decided'?'complete':'pending'),text:r.status==='draft'?'Saved Draft':r.status==='pending'?'Awaiting Visual Direction':r.status==='decided'?'Direction Recorded':'Superseded'}),r.previousReviewId?el('a',{href:routeHref('workshops',r.previousReviewId)},'Previous Iteration'):null,r.nextReviewId?el('a',{href:routeHref('workshops',r.nextReviewId)},'Next Iteration'):null);
 if(r.status==='draft')return el('article',{class:'review-detail'},header,el('h2',{text:r.title}),copyMarkdown(visualMarkdown(r)),workshopDraft(r));
 const resolved=r.status!=='pending',key='visual:'+r.id,d=dget(key,r.ratingDraft||{ratings:[],optionId:'',notes:''}),recorded=r.decision?.ratings||d.ratings||[],fields=[];
 const form=el('form',{class:'decision-form'});
 const cards=r.options.map(o=>{const b=privateBinding(o.artifactId),stored=recorded.find(x=>x.optionId===o.id),grade=el('select',{'aria-label':'Grade '+o.label},visualGrades.map(g=>el('option',{value:g,selected:g===(stored?.grade||''),text:g||'Not Graded'}))),notes=el('textarea',{'aria-label':'Notes '+o.label,rows:2,maxlength:3000,placeholder:'Optional feedback'},stored?.notes||''),radio=el('input',{type:'radio',name:'visual-direction',value:o.id,checked:(r.decision?.optionId||d.optionId)===o.id,'aria-label':'Choose '+o.label});fields.push({o,grade,notes,radio});
  const saveLocal=()=>dset(key,{ratings:fields.map(x=>({optionId:x.o.id,grade:x.grade.value,notes:x.notes.value})),optionId:fields.find(x=>x.radio.checked)?.o.id||''});grade.addEventListener('change',saveLocal);notes.addEventListener('input',saveLocal);radio.addEventListener('change',saveLocal);
  return el('article',{class:'workshop-option'+((r.decision?.optionId===o.id)?' chosen':'' )},el('h3',{text:o.label}),el('p',{class:'row-meta',text:o.id}),button('Copy ID',async()=>{try{await navigator.clipboard.writeText(o.id);toast('Copied Visual ID')}catch{toast('Clipboard unavailable',true)}},{kind:'text-button'}),b?previewThumb(b,{className:'workshop-raster',label:o.label}):null,b?el('div',{class:'project-actions'},downloadArtifact(b)):null,o.description?markdownBlock(o.description):null,resolved?el('div',{},el('p',{text:'Grade: '+(stored?.grade||'Not Graded')}),stored?.notes?markdownBlock(stored.notes):null,r.decision?.optionId===o.id?el('span',{class:'status complete',text:'Chosen Direction'}):null):el('div',{},field('Grade (Optional)',grade),field('Notes (Optional)',notes),el('label',{class:'activity-control'},radio,'Choose Direction')));
 });
 const general=el('textarea',{rows:3,maxlength:3000,'aria-label':'Review Notes',onInput:e=>dset(key,{notes:e.target.value})},r.decision?.notes||d.notes||'');
 const payload=()=>({id:r.id,draftRevision:r.draftRevision,ratingRevision:r.ratingRevision||0,ratings:fields.map(x=>({optionId:x.o.id,grade:x.grade.value,notes:x.notes.value})),optionId:fields.find(x=>x.radio.checked)?.o.id||'',notes:general.value});
 form.append(...[el('div',{class:'workshop-options'},cards),artifactList(r.artifactIds),!resolved?field('Review Notes (Optional)',general):r.decision?.notes?markdownBlock(r.decision.notes):null,feedback()].filter(Boolean));
 if(!resolved){form.append(el('p',{class:'fineprint',text:'Grade each option independently; choose any direction. Visual decisions do not approve code or deployment.'}),el('div',{class:'submit-row'},button('Save Ratings Draft',()=>mutate('review.workshop_rate',payload(),form,{key}),{disabled:!online}),el('button',{type:'submit',class:'primary',disabled:!online},'Record Direction')));
 form.addEventListener('submit',e=>{e.preventDefault();const p=payload();if(!p.optionId){setFormFeedback(form,'Choose a visual direction (grade is optional).');return}mutate('review.workshop_decide',p,form,{key})});}
 return el('article',{class:'review-detail'},header,el('h2',{text:r.title}),markdownBlock(r.description),copyMarkdown(visualMarkdown(r)),form,!r.nextReviewId&&['pending','decided'].includes(r.status)?button('New Iteration',()=>newWorkshopDialog(r),{disabled:!online}):null);
}
function structuredReviews(){return [...(data?.pmReviews||[]),...(data?.questions||[])]}
function pendingReviews(){return [...structuredReviews(),...(data?.reviews||[])].filter(r=>r.status==='pending')}
function structuredTitle(r){return r.kind==='pm_testing'?'PM Testing Approval':'Response Required'}
function structuredStatus(r){return ({pending:'Needs Review',approved:'Approved',changes_requested:'Changes Requested',superseded:'Superseded',answered:'Responded',obsolete:'No Longer Required'})[r.status]||r.status}
function structuredTeaser(r){return el('article',{class:'review-teaser'},el('div',{class:'review-type',text:structuredTitle(r)}),el('div',{class:'row-meta',text:projectName(r.projectId)+' · '+structuredStatus(r)}),el('h3',{text:r.title}),r.kind==='question'?el('p',{text:r.prompt.split(/\n/).filter(x=>x.trim()&&!x.startsWith('#'))[0]?.slice(0,180)||'Open to answer the requested question.'}):el('p',{text:'Review Revision '+r.revision+' · '+r.whatToTest.length+' test steps'}),el('a',{class:'button-link',href:routeHref('reviews',r.id)},r.kind==='pm_testing'?'Open Showcase':'Answer Question',icon('arrow')))}
function reviewLink(label,raw){if(!raw)return null;let u;try{u=new URL(raw)}catch{return null}if(u.username||u.password||!(u.protocol==='https:'||u.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(u.hostname)))return null;return el('a',{href:u.href,target:'_blank',rel:'noopener noreferrer',class:'button-link'},label)}
function evidenceOnly(r){return r.candidateType==='evidence_only'}
function evidenceCurrent(r,i,p){const e=r.evidenceManifest,w=p?.worker;return !!e&&i.external?.noCode?.sourceRevision===e.source.sourceRevision&&i.draftRevision===e.approvedDraft.draftRevision&&!i.external?.prUrl&&w?.phase==='succeeded'&&w.taskId===r.issueId&&w.runId===e.worker.runId&&w.generation===e.worker.generation&&w.terminal?.seq===e.worker.terminal.seq&&w.terminal?.evidenceUrl===e.evidenceUrl}
function pmMarkdown(r){return '# '+r.title+'\n'+r.description+(r.batchIssues?.length?'\n\n## Combined Approved Scope\n'+r.batchIssues.map(x=>'- Issue #'+x.issueNumber+' · '+x.title+' · '+x.acceptance+' · '+x.evidenceUrl).join('\n'):'')+'\n\n## Changes\n'+r.changes.map(x=>'- '+x).join('\n')+'\n\n## What To Test\n'+r.whatToTest.map(x=>'- '+x).join('\n')+'\n\n## Verified Checks\n'+r.checks.map(x=>'- '+x.label+' — '+x.status+(x.required?' (required)':'')).join('\n')+'\n\n## Limitations\n'+(r.limitations.length?r.limitations.map(x=>'- '+x).join('\n'):'None reported')+'\n\nCandidate: '+r.candidate+'\nIssue: '+(r.source.issueUrl||r.source.externalId)+(evidenceOnly(r)?'\nMode: Evidence Only (No Repository Changes)\nVerified source: '+r.evidenceManifest.source.sourceUrl+'\nTerminal evidence: '+r.evidenceUrl+'\nApproval permits verified issue closure only; no merge or production scope.':'\nPR: '+r.source.prUrl+'\nChecks: '+r.source.checksUrl)+'\nApp: '+r.appUrl+'\nGuide: '+r.guideUrl+(r.deliveryEvidenceText?'\n\n## Delivery Qualification Evidence\n'+readableDeliveryEvidence(r.deliveryEvidenceText):'')}
function recordedPMScope(r){const d=r.decision;if(!d)return '';if(r.status==='superseded')return 'Historical decision. No current merge or closure authority.';if(d.outcome!=='approved')return 'No current merge or production authority.';if(d.closureAuthorized&&evidenceOnly(r))return 'Verified issue closure scope only. No merge or production authority.';if(d.promotionRestricted)return 'Exact merge approved; Production promotion explicitly held by owner.';if(d.productionAuthorized)return 'Exact merge and normal Production promotion approved. Independent qualification and platform permissions remain required.';if(d.normalDeliveryAuthorized)return r.releasePlan?.policy==='source-only-after-pm'?'Normal source/distribution delivery approved; no live Production destination.':'Normal source completion approved; no live Production destination asserted.';return d.mergeAuthorized?'Historical recorded exact merge scope; no new promotion authority inferred.':'No current merge or production authority.';}
function releasePlanCard(r){const a=r.releasePlan;if(!a)return null;if(!a.site)return el('section',{class:'review-scope'},el('h3',{text:'Exact Release Plan'}),el('p',{text:a.policy==='source-only-after-pm'?'Source/distribution release only; no live Production deployment.':'Normal Production promotion after PM; existing target only.'}),el('p',{text:'Release Branch: '+a.branch}),el('p',{class:'candidate-hash',text:a.candidateTree}),a.target?el('p',{text:'Target: '+a.target.origin+' · Rollback: '+a.target.priorReleaseId}):null,pmEvidenceLink('Policy Evidence',a.policyEvidenceUrl),pmEvidenceLink('Exact Tree Evidence',a.candidateEvidenceUrl));const s=a.site;return el('section',{class:'review-scope'},el('h3',{text:'Exact Release Plan'}),el('p',{text:'Current main after PM. Platform authorization and actual live verification remain required.'}),el('p',{class:'row-meta',text:'Candidate Tree'}),el('p',{class:'candidate-hash',text:a.candidateTree}),el('p',{text:'Target: '+s.origin}),el('p',{class:'row-meta',text:'Previous Private Site Source (Checkout Prerequisite)'}),el('p',{class:'candidate-hash',text:s.priorSiteSourceSha}),el('p',{class:'row-meta',text:'Previous Canonical Release (Rollback)'}),el('p',{class:'candidate-hash',text:s.priorCanonicalSha}),el('p',{text:'Rollback Version: '+s.priorVersionId+' · ACL Revision '+s.aclRevision}),pmEvidenceLink('Policy Evidence',a.policyEvidenceUrl),pmEvidenceLink('Exact Tree Evidence',a.candidateEvidenceUrl))}
function pmAction(r,outcome){const key='pm:'+r.id+':'+r.candidate+':'+outcome,draft=dget(key),approve=outcome==='approved',picker=attachmentPicker({scope:()=>({projectId:r.projectId,kind:'pm_feedback',sourceId:r.issueId+':'+r.revision})}),grade=el('select',{name:'grade',onChange:e=>dset(key,{grade:e.target.value})},visualGrades.map(g=>el('option',{value:g,text:g||'Not Graded',selected:g===(draft.grade||'')}))),notes=area('notes',draft.notes||'',false,'',4000);notes.addEventListener('input',e=>dset(key,{notes:e.target.value}));dialog(approve?'Approve PM Testing?':'Request Changes',[el('h3',{text:r.title}),el('p',{text:projectName(r.projectId)+(r.batchIssues?.length?' · '+r.batchIssues.length+' Issues':'')}),el('p',{class:'row-meta',text:(evidenceOnly(r)?'Evidence Only · PM Testing':'PM Testing')+' · Revision '+r.revision}),el('p',{class:'candidate-hash',text:r.candidate}),pmEvidenceLink(r.source.issueNumber?'GitHub Issue #'+r.source.issueNumber:'Source Issue',r.source.issueUrl),pmEvidenceLink('Designated Pull Request',r.source.prUrl),evidenceOnly(r)?pmEvidenceLink('Terminal Evidence',r.evidenceUrl):null,releasePlanCard(r),el('p',{text:approve?(evidenceOnly(r)?'Approve the exact evidence only. Verified issue closure scope only; no merge or production authority.':'Approve this exact candidate. '+(r.mergeAfterPM?'Normal exact-head merge and normal delivery follow, subject to independent provider checks.':'No merge authority.')+(r.releasePlan?' Exact release scope included; platform permission remains separate.':' Normal source or established release policy applies; no unverified destination is authorized.')):(evidenceOnly(r)?'Describe what should change. The same issue remains; a fresh evidence-only PM review is required.':'Describe what should change. The same issue and designated PR remain; a fresh PM Testing revision is required.')}),approve&&r.releasePlan&&(r.releasePlan.site||r.releasePlan.target)?el('label',{class:'row-meta'},el('input',{type:'checkbox',name:'promotionRestricted'}),' Exception: Hold Production Promotion (Explain In Comments)'):null,field('Grade (Optional)',grade),field(approve?'Comments (Optional)':'Actionable Feedback',notes),picker.root],'pm.decide',async f=>({projectId:r.projectId,issueId:r.issueId,id:r.id,revision:r.revision,candidate:r.candidate,outcome,grade:f.get('grade'),notes:f.get('notes'),...f.get('promotionRestricted')?{promotionRestricted:true}:{},artifactIds:(await sealPickers([picker]))[0].map(x=>x.id)}),approve?'Approve Exact Candidate':'Request Changes',[picker],key);}
function readableDeliveryEvidence(raw){try{return JSON.stringify(JSON.parse(raw),null,2)}catch{return raw}}
function executionWaveDetails(r){
 const e=r.deliveryPractice?.execution,c=r.deliveryPractice?.compatibility;if(!e)return null;
 return el('section',{class:'delivery-wave-proof'},el('h3',{text:'Constitution, Specification And Execution Waves'}),el('p',{class:'row-meta',text:'One integrated candidate · '+e.specification.requirements.length+' approved requirements · '+e.tasks.length+' tasks · '+e.waves.length+' execution waves. Agent-owned plan; no extra owner approval.'}),el('p',{text:'Constitution Source: '+e.constitution.sourceUrl}),el('p',{class:'candidate-hash',text:e.constitution.sourceCommit+' · Tree '+e.constitution.sourceTree}),el('div',{class:'project-actions'},e.constitution.documents.map(d=>pmEvidenceLink(d.path,d.evidenceUrl))),e.waves.map((wave,n)=>el('section',{class:'layer-section'},el('h4',{text:'Wave '+(n+1)}),wave.map(id=>{const t=e.tasks.find(t=>t.id===id);return t?el('div',{class:'check-row'},el('strong',{text:t.id+' · '+(t.status==='integrated'?'Integrated':t.status)}),el('p',{class:'row-meta',text:t.memberId+' · '+t.owner+' · '+t.worktree}),t.dependsOn.length?el('p',{class:'row-meta',text:'Depends On: '+t.dependsOn.join(', ')}):null,pmEvidenceLink('Task Evidence',t.integration?.evidenceUrl)):null}))),el('p',{class:'candidate-hash',text:(c?'Prior Integrated Candidate: ':'Integrated Candidate: ')+e.integratedCommit+' · Tree '+e.integratedTree}),c?el('section',{class:'layer-section'},el('h4',{text:'Exact Maintenance Requalification'}),el('p',{text:'Original wave evidence retained; fresh combined candidate tests required.'}),el('p',{class:'candidate-hash',text:'Maintenance Main: '+c.mainCommit+' · Tree '+c.mainTree}),el('p',{class:'candidate-hash',text:'Current Candidate: '+c.candidate+' · Tree '+c.candidateTree}),pmEvidenceLink('Maintenance Evidence',c.evidenceUrl)):null);
}
function pmDetail(r){
 const current=(data.issues||[]).find(i=>i.id===r.issueId),actionable=r.status==='pending'&&current?.pm?.id===r.id&&current.pm.status==='pending'&&current.pm.candidate===r.candidate&&current.target?.sourceUrl===project(r.projectId)?.sourceUrl&&(evidenceOnly(r)?evidenceCurrent(r,current,project(r.projectId)):r.source.provider!=='github'||current.external?.prHead===r.candidate);
 const summary=authoredSummary(r.ownerSummary,{revision:r.revision,candidate:r.candidate});
 const technical=()=>el("div",{},markdownBlock(r.description),el('div',{class:'review-scope'},el('strong',{text:evidenceOnly(r)?'Exact Evidence · No Repository Changes':'Exact Candidate'}),el('p',{class:'candidate-hash',text:r.candidate}),copyMarkdown(pmMarkdown(r)),el('div',{class:'review-links'},pmEvidenceLink(r.source.issueNumber?'Issue #'+r.source.issueNumber:'Source Issue',r.source.issueUrl),pmEvidenceLink('Pull Request',r.source.prUrl),pmEvidenceLink('Checks',r.source.checksUrl),pmDestinationLink('Open App / Staging',r.appUrl),pmDestinationLink('Development Field Guide',r.guideUrl),pmEvidenceLink(evidenceOnly(r)?'Terminal Evidence':'Source Evidence',r.evidenceUrl),evidenceOnly(r)?pmEvidenceLink('Verified Source Revision',r.evidenceManifest.source.sourceUrl):null),evidenceOnly(r)?el('p',{class:'row-meta',text:'No pull request required. Approval allows verified issue closure only.'}):null,el('p',{class:'row-meta',text:'Source: '+r.source.provider+' · '+r.source.externalId+' · '+r.reporterLabel})),
 releasePlanCard(r),executionWaveDetails(r),r.deliveryEvidenceText?el('section',{},el('h3',{text:'Exact Delivery Qualification Evidence'}),el('p',{class:'row-meta',text:'Agent-owned implementation plan, scoped constitution/specification and task evidence when applicable, before/after test trace and required matching Guide proof; not an additional approval.'}),el('pre',{class:'history-technical delivery-evidence',text:readableDeliveryEvidence(r.deliveryEvidenceText)})):null,r.batchIssues?.length?el('section',{},el('h3',{text:'Combined Approved Scope'}),r.batchIssues.map(x=>el('div',{class:'check-row'},el('strong',{text:'Issue #'+x.issueNumber+' · '+x.title}),markdownBlock(x.acceptance),pmEvidenceLink('Issue',x.issueUrl),pmEvidenceLink('Evidence',x.evidenceUrl)))):null,el('section',{},el('h3',{text:'Changes'}),markdownBlock(r.changes.map(x=>'- '+x).join('\n'))),el('section',{},el('h3',{text:'What To Test'}),markdownBlock(r.whatToTest.map(x=>'- '+x).join('\n'))),
 el('section',{},el('h3',{text:'Verified Checks'}),evidenceOnly(r)&&!r.checks.length?el('p',{class:'row-meta',text:'No build or CI checks required for this read-only audit.'}):null,r.checks.map(c=>el('div',{class:'check-row'},el('strong',{text:c.label}),el('span',{class:'status '+(c.status==='passed'?'complete':'pending'),text:c.status.split('_').map(x=>x[0].toUpperCase()+x.slice(1)).join(' ')}),el('span',{class:'row-meta',text:c.required?'Required':'Optional'}),pmEvidenceLink('Evidence',c.evidenceUrl))),r.limitations.length?el('div',{},el('h4',{text:'Limitations'}),markdownBlock(r.limitations.map(x=>'- '+x).join('\n'))):null));
 const incomplete=r.checks.filter(c=>c.required&&c.status!=="passed");
 return routePMMarkdownLinks(el('article',{class:'review-detail structured-review'},el('div',{class:'meta-line'},el('span',{class:'row-meta',text:projectName(r.projectId)+' · '+(evidenceOnly(r)?'Evidence Only · PM Testing':'PM Testing')+' · Revision '+r.revision}),r.status==='pending'?statusBadge('needs_review'):el('span',{class:'row-meta',text:structuredStatus(r)})),el('h2',{text:r.title}),userSummary(summary,{fallback:r.description,tests:r.whatToTest,limitations:r.limitations}),
 el("div",{class:"project-actions"},pmDestinationLink("Open App / Staging",r.appUrl),pmDestinationLink("Development Field Guide",r.guideUrl),pmEvidenceLink(r.source.issueNumber?"Issue #"+r.source.issueNumber:"Source Issue",r.source.issueUrl),button("Technical Details",()=>technicalDetails(routePMMarkdownLinks(technical(),r)),{kind:"text-button"})),
 evidenceOnly(r)?el("p",{class:"fineprint",text:"No pull request required. Approval allows verified issue closure only."}):null,
 incomplete.length?el("p",{class:"feedback-note",role:"status",text:incomplete.length+" required check(s) not verified. See Technical Details before deciding."}):null,
 r.batchIssues?.length?el("section",{class:"owner-batch-summary"},el("h3",{text:"Included Issues"}),r.batchIssues.map(x=>{const item=authoredSummary(x.ownerSummary,{draftRevision:x.draftRevision,revision:r.revision,candidate:r.candidate});return el("div",{class:"owner-batch-item"},el("strong",{text:"#"+x.issueNumber+" · "+x.title}),item?markdownBlock(item.summary):el("p",{class:"row-meta",text:"Exact acceptance and evidence in Technical Details."}),item?.whatToTest?.length?markdownBlock(item.whatToTest.map(v=>"- "+v).join("\n")):null,item?.limitations?.length?markdownBlock(item.limitations.map(v=>"- "+v).join("\n")):null)})):null,
 artifactList(r.artifactIds),
 r.decision?el('section',{},el('h3',{text:'Recorded Feedback'}),el('p',{text:'Decision: '+(r.decision.outcome==='approved'?'Approved':'Changes Requested')+' · Grade: '+(r.decision.grade||'Not Graded')}),markdownBlock(r.decision.notes),artifactList(r.decision.artifactIds),el('p',{class:'row-meta',text:recordedPMScope(r)})):null,
 actionable?el('div',{},el('p',{class:'review-action-note',text:'Approval is explicit. Grade and comments are optional; grades never imply approval.'}),el('div',{class:'submit-row'},button('Request Changes',()=>pmAction(r,'changes_requested'),{disabled:!online}),button('Approve Exact Candidate',()=>pmAction(r,'approved'),{kind:'primary',disabled:!online}))):r.status==='pending'?el('p',{class:'fineprint',text:'This candidate is not current. Refresh source evidence before deciding.'}):null),r);
}
function questionDetail(r){
 const key='question:'+r.id,draft=dget(key);
 const form=el('form',{},el('p',{class:'review-action-note',text:r.responseType==='choice'?'Select one response.':'Enter the requested response.'})),notes=el('textarea',{name:'response',rows:4,maxlength:4000,required:r.responseType==='text','aria-label':'Response',onInput:e=>dset(key,{response:e.target.value})},draft.response||'');
 if(r.status==='pending'){if(r.responseType==='choice'){for(const x of r.options){const id='answer-'+x.id;form.append(el('div',{class:'response-option'},el('input',{type:'radio',id,name:'optionId',value:x.id,required:true,checked:draft.optionId===x.id,onChange:()=>dset(key,{optionId:x.id})}),el('label',{htmlFor:id},el('strong',{text:x.label}),markdownBlock(x.description))))}}form.append(field(r.responseType==='text'?'Response':'Comments (Optional)',notes),feedback(),el('div',{class:'submit-row'},el('button',{type:'submit',class:'primary',disabled:!online},'Send Response')));form.addEventListener('submit',e=>{e.preventDefault();const f=new FormData(form);mutate('question.respond',{projectId:r.projectId,id:r.id,optionId:f.get('optionId')||'',response:f.get('response')||''},form,{key})});}
 return el('article',{class:'review-detail structured-review'},el('div',{class:'meta-line'},el('span',{class:'row-meta',text:projectName(r.projectId)+' · Response Required'}),r.status==='pending'?statusBadge('needs_review'):el('span',{class:'row-meta',text:structuredStatus(r)})),el('h2',{text:r.title}),el('h3',{text:'What Is Being Asked?'}),markdownBlock(r.prompt),copyMarkdown(r.prompt),r.scope?el('section',{},el('h3',{text:'Exact Issue Decision'}),el('p',{text:r.scope.reason}),el('a',{href:routeHref('issues',r.scope.issueId),text:'Open Selected Issue'}),reviewLink('Source Issue',r.scope.issueUrl),reviewLink('Pull Request',r.scope.prUrl),reviewLink('Checks',r.scope.checksUrl),el('p',{text:'Candidate: '+(r.scope.candidate||'No Designated PR Yet')+' · Checkpoint: '+r.scope.checkpointId})):null,el('p',{class:'fineprint',text:'This is a question, not a development approval.'}),r.status==='pending'?form:r.status==='obsolete'?el('section',{},el('h3',{text:'No Longer Required'}),el('p',{text:r.resolution?.reason||'Exact scope changed.'}),reviewLink('Verified Evidence',r.resolution?.evidenceUrl)):el('section',{},el('h3',{text:'Recorded Response'}),el('p',{text:r.options.find(o=>o.id===r.response?.optionId)?.label||''}),markdownBlock(r.response?.text||'')))
}
function reviewRecord(s,id){return [...(s?.issues||[]),...(s?.pmReviews||[]),...(s?.questions||[]),...(s?.reviews||[])].find(r=>r.id===id)}
function stableKey(node){if(node.nodeType!==1)return null;return node.dataset.projectId?'project:'+node.dataset.projectId:node.dataset.issueId?'issue:'+node.dataset.issueId:node.dataset.targetId?'attention:'+node.dataset.targetId:node.id?'id:'+node.id:node.classList.contains('section')?'section:'+node.querySelector('h2')?.textContent:node.tagName==='A'?node.getAttribute('href'):null;}
function syncChildren(container,next){
 const active=document.activeElement,existing=[...container.childNodes],used=new Set();let anchor=container.firstChild;
 for(const candidate of next){const k=stableKey(candidate);let old=k?existing.find(n=>!used.has(n)&&stableKey(n)===k):existing.find(n=>!used.has(n)&&n.isEqualNode(candidate));if(!old&&anchor&&!used.has(anchor)&&anchor.nodeType===candidate.nodeType&&anchor.nodeName===candidate.nodeName&&!stableKey(anchor)&&!k)old=anchor;
  if(old){used.add(old);if(!old.isEqualNode(candidate)){const keep=old.nodeType===1&&old.nodeName===candidate.nodeName&&(old.contains(active)&&active?.matches('input,textarea,select,[contenteditable]')||old.matches('form')||old.querySelector(':scope > form'));if(!keep){if(old.nodeType===1&&candidate.nodeType===1&&old.className===candidate.className&&(old.matches('section,.row-list,.project-list,.attention-group,.attention-board,.lane')||old.querySelector('[data-project-id],[data-issue-id],[data-target-id]')))syncChildren(old,[...candidate.childNodes]);else{const wasAnchor=old===anchor;old.replaceWith(candidate);old=candidate;if(wasAnchor)anchor=candidate;}}}if(old!==anchor)container.insertBefore(old,anchor);anchor=old.nextSibling;
  }else{container.insertBefore(candidate,anchor);anchor=candidate.nextSibling;}
 }
 for(const old of existing)if(!used.has(old)&&old.parentNode===container)old.remove();
}
function manager(){return managerOfficeView(managerOffice(data,{connected:online,includePatchNotes:managerSection==='patchNotes'}),{el,head,section,empty,link,routeHref,view:managerSection,selectedProject:managerPatchProject,onProjectChange:value=>{managerPatchProject=value;render();document.querySelector('.patch-notes-filter select')?.focus({preventScroll:true});}});}
function render({quiet=false}={}){
  nav(); connection();const main=$('main');main.setAttribute('aria-busy','false');
  if(!data){main.replaceChildren(el('div',{class:'error-panel'},el('h1',{text:'Workbench is unavailable.'}),el('p',{text:problem||'Connecting to the workspace.'}),button('Try again',()=>load(),{kind:'primary',symbol:'refresh'})));return;}
  const views={manager,today,projects,issues,reviews,workshops,activity};const nodes=[document.body.hasAttribute('data-canary')?el('p',{class:'row-meta',text:'Synthetic Staging · No Real Provider Execution'}):document.createTextNode(''),offlineBanner()||document.createTextNode(''),...views[current]().filter(Boolean)];if(quiet)syncChildren(main,nodes);else main.replaceChildren(...nodes);for(const form of main.querySelectorAll('form'))if(!form.actionGuards)form.actionGuards=data.actionGuards;
}
function setFormFeedback(form,msg,error=true){const root=form.querySelector('.form-feedback');if(root){root.textContent=msg;root.classList.toggle('error',error);}}
async function mutate(type,payload,form,{key='',close=false}={}){
  if(form.requiresReconfirmation){setFormFeedback(form,'Close and reopen this action to review the changed scope.');return;}
  if(!online||busy||!data){setFormFeedback(form,'Refresh the workspace before saving.');return;}
  if(type==='review.decide'&&!payload.optionId){setFormFeedback(form,'Choose an option before recording a preference.');return;}
  const guards=form.actionGuards||data.actionGuards||{},guardToken=guards[actionKey(type,payload,guards)];if(guardToken&&!form.actionId)form.actionId=crypto.randomUUID();
  if(data.approvalReceiptVersion===3&&compactApprovalType(type)&&guardToken){
    busy=true;requestSerial++;const buttons=[...form.querySelectorAll('button[type=submit]')];buttons.forEach(b=>b.disabled=true);setFormFeedback(form,'Saving…',false);
    const action={revision:data.revision,type,payload,guardToken,actionId:form.actionId},id=action.actionId;let digest,confirmed=false,rejected=false;
    try{
      digest=await approvalActionDigest(action);
      const prior=[...pendingApprovals].find(([key,value])=>key===id||value===digest);if(prior){const outcome=await inspectApprovalOutcome(prior[0],prior[1]);if(outcome==='committed'){confirmed=true;forgetApprovalIdentity(prior[0]);}else{setFormFeedback(form,'Approval confirmation is still unknown. Review the current scope before confirming a new action.');form.requiresReconfirmation=true;return false;}}
      else{
        if(pendingApprovals.size>=8){setFormFeedback(form,'Pending confirmations are being reconciled. Review current approvals before proceeding.');return false;}
        pendingApprovals.set(id,digest);persistApprovalIdentity();
        const r=await fetch('/api/v3/actions',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(action),signal:AbortSignal.timeout(12000)});
        if(r.status>=400&&r.status<500){rejected=true;forgetApprovalIdentity(id);let j={};try{j=await r.json()}catch{};setFormFeedback(form,j.error||'Approval rejected.');form.requiresReconfirmation=true;return false;}
        if(!r.ok)throw Error('Approval response unavailable');confirmed=matchesApprovalReceipt(await r.json(),id,digest);if(!confirmed)throw Error('Exact approval receipt missing');forgetApprovalIdentity(id);
      }
    }catch(e){if(digest&&pendingApprovals.has(id))try{confirmed=await inspectApprovalOutcome(id,digest)==='committed';if(confirmed)forgetApprovalIdentity(id);}catch{};}
    finally{busy=false;buttons.forEach(b=>b.disabled=false);if(confirmed){if(key)dclear(key);if(close)$('dialog').close();if(detailState?.actionable===(payload.issueId||payload.id)||detailState?.actionable===payload.id)closeDetail();form.requiresReconfirmation=true;setFormFeedback(form,'Approval saved.',false);toast('Approval saved.');void load({quiet:true});}else if(!rejected){form.requiresReconfirmation=true;setFormFeedback(form,'Approval outcome unknown. Checking the exact confirmation automatically.');toast('Approval outcome unknown. Checking confirmation.',true);void recoverApprovals();void load({quiet:true});}}
    return confirmed;
  }
  busy=true;requestSerial++;
  const buttons=[...form.querySelectorAll('button[type=submit]')];buttons.forEach(b=>b.disabled=true);setFormFeedback(form,'Saving…',false);
  try{
    const r=await fetch('/api/actions',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({revision:data.revision,type,payload,...guardToken?{guardToken,actionId:form.actionId}:{}}),signal:AbortSignal.timeout(12000)});
    if(r.status===409){
      let conflict='Another client updated this workspace. Nothing was saved.';try{const j=await r.json();if(typeof j.error==='string')conflict=j.error.slice(0,220);}catch{};setFormFeedback(form,conflict);
      busy=false;await load({quiet:true});
      if(type==='queue.batch_group'||type==='queue.batch_split'){const next=project(payload.projectId);$('dialog').close();toast('Batch Availability Changed. Choose Again From The Current Eligible Issues.',true);if(next&&(type==='queue.batch_split'?next.batchAvailability?.splitAvailable:next.batchAvailability?.groupAvailable))batchDialog(next,(data.issues||[]).filter(i=>i.projectId===next.id),type==='queue.batch_split');return;}
      // Keep modal draft intact; on ordinary pages the fields are rebuilt from stored drafts.
      if(form.isConnected){setFormFeedback(form,conflict+' — Workspace refreshed. Close and reopen to review the current scope.');if(form.actionGuards)form.requiresReconfirmation=true;}
      toast(conflict+' — Workspace refreshed.',true);
      return;
    }
    if(!r.ok){
      let message='Could not save ('+r.status+').';
      try{const j=await r.json();if(typeof j.error==='string')message=j.error.slice(0,220);}catch{}
      setFormFeedback(form,message);return;
    }
    const savedScroll=window.scrollY,savedFocus=document.activeElement;data=validateState(await r.json());problem='';online=true;if(key)dclear(key);if(close)$('dialog').close();if(type==='issue.delete_draft'&&(selectedReview===payload.issueId||detailRoute?.id===payload.issueId)){closeDetail();}if(type==='review.workshop_save')page('workshops','workshop:'+payload.draftId);if(type==='workshop.create')page('workshops',payload.sessionId);if(type==='issue.revise'&&data.issues?.some(i=>i.id===payload.issueId&&i.status==='draft'&&i.draftRevision===payload.draftRevision+1))page('reviews',payload.issueId);render();if(!redirectResolvedReview()&&detailState&&$('detail-layer').open)drawDetail();if(!detailState&&!$('dialog').open&&!detailRoute)requestAnimationFrame(()=>{window.scrollTo(0,savedScroll);if(savedFocus?.closest('#main'))restoreFocus(savedFocus);});toast(type==='review.decide'||type==='review.workshop_decide'?'Preference recorded.':'Saved.');return true;
  }catch(e){
    setProblem(e.message||'Connection interrupted.');
    setFormFeedback(form,'Save could not be confirmed. Refresh before retrying; check whether the change already arrived.');
    const banner=offlineBanner();if(banner&&!$('main').querySelector('.offline-banner'))$('main').prepend(banner);
    toast('Save could not be confirmed. Refresh before retrying.',true);
  }finally{
    busy=false;void 0;buttons.forEach(b=>b.disabled=!online);
  }
}
// Read-only detail layers and existing mutation forms are mutually exclusive. An action
// temporarily replaces its project layer; cancelling or saving returns to the project.
let detailState=null, detailSuspended=false, detailOrigin=null, restoreScroll=0, layerScroll=0;
function drawDetail(){const d=$('detail-layer');if(!detailState)return;
 $('detail-title').textContent=detailState.title;const close=$('detail-close');close.textContent=detailState.onBack?'←':'Close';close.classList.toggle('github-icon',!!detailState.onBack);if(detailState.onBack){close.setAttribute('aria-label','Back To Settings');close.title='Back To Settings'}else{close.removeAttribute('aria-label');close.removeAttribute('title')}$('detail-content').replaceChildren(detailState.content());for(const form of $('detail-content').querySelectorAll('form'))form.actionGuards=data.actionGuards;
 if(!d.open)d.showModal();$('detail-content').scrollTop=layerScroll;$('detail-close').focus({preventScroll:true});
}
function openDetail(title,content,options={}){
 if(!detailState){detailOrigin=document.activeElement;restoreScroll=window.scrollY;}layerScroll=0;detailState={title,content,...options};detailSuspended=false;drawDetail();
}
// After a confirmed write the current view is rebuilt to bind fresh action guards
// and queue revisions. Restore the original control by stable record + label,
 // never by the stale detached element or another tab.
function restoreFocus(origin){
 if(origin?.isConnected){origin.focus({preventScroll:true});return;}
 const attrs=['data-project-id','data-issue-id','data-progress-id','data-target-id','data-history-id','data-workshop-id'];
 const row=origin?.closest(attrs.map(a=>'['+a+']').join(','));let target=null;
 if(row){const attr=attrs.find(a=>row.hasAttribute(a)),fresh=[...$('main').querySelectorAll('['+attr+']')].find(x=>x.getAttribute(attr)===row.getAttribute(attr));const label=origin.getAttribute('aria-label')||origin.textContent.trim();if(fresh)target=[...fresh.querySelectorAll('button,a,input,select')].find(x=>!x.disabled&&x.tagName===origin.tagName&&(x.getAttribute('aria-label')||x.textContent.trim())===label)||fresh.querySelector('button:not(:disabled),a');}
 if(!target&&origin?.id)target=document.getElementById(origin.id);
 (target||$('main')).focus({preventScroll:true});
}
function closeDetail({navigate=false}={}){const d=$('detail-layer');detailState=null;detailSuspended=false;if(d.open)d.close();$('detail-content').replaceChildren();
 if(!navigate){selectedReview='';selectedWorkshop='';selectedHistory='';detailRoute=null;history.replaceState(null,'',routeHref(current));
 requestAnimationFrame(()=>{window.scrollTo(0,restoreScroll);restoreFocus(detailOrigin);});}
}
function suspendDetail(){const d=$('detail-layer');if(d.open&&detailState){layerScroll=$('detail-content').scrollTop;detailSuspended=true;d.close();}}
$('detail-close').addEventListener('click',()=>detailState?.onBack?detailState.onBack():closeDetail());
$('detail-layer').addEventListener('cancel',e=>{e.preventDefault();closeDetail()});
// All layer close paths are explicit; a queued native close event from a prior route must not close a newly opened layer.
$('dialog').addEventListener('close',()=>{if(detailSuspended&&detailState){detailSuspended=false;requestAnimationFrame(()=>{if(detailState&&!$('dialog').open)drawDetail()});}});
function dialog(title,fields,type,makePayload,submitLabel="Save",pickers=[],key="",secondary=null){
  suspendDetail();const d=$('dialog'),form=el('form',{}),submit=el('button',{type:'submit',class:'primary',disabled:!online},submitLabel);const alternate=secondary?el('button',{type:'submit',disabled:!online},secondary.label):null;let working=false;
  form.actionGuards=data.actionGuards;d.dataset.kind=type;$('dialog-title').textContent=title;
  const reviewRef=detailState?.review&&[...(data.issues||[]),...(data.pmReviews||[]),...(data.questions||[]),...data.reviews].find(r=>r.id===selectedReview)?.displayId;form.append(reviewIdButton(reviewRef)||document.createTextNode(''),...fields.filter(Boolean),feedback(),el('div',{class:'submit-row'},button(detailSuspended&&!detailState?.review&&!type.startsWith('capture.')?'Back':'Cancel',()=>{if(!working)d.close()}),submit,alternate));
  form.addEventListener('submit',async e=>{e.preventDefault();if(working||busy||!online)return;working=true;submit.disabled=true;if(alternate)alternate.disabled=true;try{const payload=await makePayload(new FormData(form));await mutate(alternate&&e.submitter===alternate?secondary.type:type,payload,form,{close:true,key});}catch(e){setFormFeedback(form,e.message||"Attachment upload not confirmed");}finally{working=false;submit.disabled=!online;if(alternate)alternate.disabled=!online}});
  if(pickers.length){const paste=e=>{if(!pickers.some(p=>p.root.contains(e.target)))pickers[0].paste(e)};d.addEventListener('paste',paste);d.addEventListener('close',()=>{d.removeEventListener('paste',paste);pickers.forEach(p=>p.dispose())},{once:true})}
  $('dialog-content').replaceChildren(form);d.showModal();
}
function input(name,value='',required=false,placeholder='',type='text',max=180){return el('input',{name,type,value,required,placeholder,maxlength:max,autocomplete:'off'});}
function area(name,value='',required=false,placeholder='',max=2000){return el('textarea',{name,required,placeholder,maxlength:max,rows:3},value);}
function projectDialog(p=null){
 const provider=input("provider",p?.identity?.provider||"local",!p,"github / local / hosted","text",32),external=input("externalId",p?.identity?.externalId||"",!p,"Stable project ID; GitHub numeric repository ID","text",160);
 if(p?.identity){provider.disabled=true;external.disabled=true;}
 dialog(p?"Edit Project":"Register Project",[field("Name",input("name",p?.name||"",true,"Project Name","text",120)),field("Description",area("description",p?.description||"")),field("Objective",area("objective",p?.objective||"",false,"What does success look like?",1000)),field("Provider",provider),field("Provider-Native ID",external,"Stable identity; not derived from a URL."),field("Source URL",input("sourceUrl",p?.sourceUrl||"",false,"https://…","url",2048)),field("Source Evidence URL (Optional)",input("sourceEvidenceUrl",p?.sourceReceipt?.evidenceUrl||"",false,"https://…","url",2048),"Owner-attested evidence, not an automatic provider verification.")],p?"project.update":"project.create",f=>{
  const payload={name:f.get("name"),description:f.get("description"),objective:f.get("objective"),sourceUrl:f.get("sourceUrl"),sourceEvidenceUrl:f.get("sourceEvidenceUrl")};
  if(p)payload.id=p.id;
  if(p?.identity)payload.identity=p.identity;else if(f.get("externalId"))payload.identity={provider:f.get("provider"),externalId:f.get("externalId")};
  return payload;
 });
}
function projectControl(p,action,label){
 const shelf=action==="shelf"||action==="unshelf",w=p.worker;
 const desc=shelf?(action==="shelf"?"Preserve history and request a safe worker pause if needed. Shelving is acknowledged only after the worker stops or checkpoints.":"Restore access without automatically resuming a worker."):("Record an exact "+action+" request for "+w.taskId+" / "+w.runId+". This does not execute or stop anything by itself.");
 dialog(label,[el("h3",{text:p.name}),el("p",{text:desc}),action==="recover"?field("Reconciliation Evidence URL",input("evidenceUrl","",true,"https://…","url",2048)):null,action==="pause"?field("Hold Reason",input("reason","Owner requested a pause",true,"","text",300)):null,action==="pause"?field("Resume Condition",input("resumeCondition","Explicit resume from acknowledged checkpoint",true,"","text",300)):null],shelf?"project."+action:"worker.control",f=>shelf?{id:p.id}:{projectId:p.id,taskId:w.taskId,runId:w.runId,generation:w.generation,action,evidenceUrl:f.get("evidenceUrl")||"",reason:f.get("reason")||"",resumeCondition:f.get("resumeCondition")||""},"Confirm");
}
function removeOrphanDialog(w){
 dialog('Remove Orphaned Workstream',[el('h3',{text:w.title}),el('p',{text:'Remove this manually-created duplicate from current workstreams. Original history is retained. No issue or worker is changed.'})],'workstream.remove_orphan',()=>({id:w.id,projectId:w.projectId,title:w.title,updatedAt:w.updatedAt,confirmRemoval:true}),'Remove Orphan');
}
function eventDialog(){dialog('Record an event',[field('Project (optional)',projectSelect('projectId','',true)),field('Event type',input('type','note',true,'','text',80)),field('Summary',area('summary','',true,'',1000)),field('Evidence URL (optional)',input('evidenceUrl','',false,'https://…','url',2048))],'event.record',f=>({...Object.fromEntries(f),projectId:f.get('projectId')||null}));}
let settingsProject='';
function ciSettings(p){
 const defaults={github:true,local:true,priority:'github'},policy=p.ciPolicy||{revision:0,standardLinux:defaults,compatibility:{linux:{...defaults,required:false},macos:{...defaults,required:false},windows:{...defaults,required:false}}};
 const row=(key,label,v,optional)=>{
  const require=optional?el('input',{type:'checkbox',name:key+'-required',checked:v.required}):null,github=el('input',{type:'checkbox',name:key+'-github',checked:v.github}),local=el('input',{type:'checkbox',name:key+'-local',checked:v.local}),priority=el('select',{name:key+'-priority','aria-label':label+' Priority'},[['github','GitHub First'],['local','Local First']].map(([value,title])=>el('option',{value,text:title,selected:v.priority===value}))),note=el('p',{class:'row-meta',role:'status'});
  const update=()=>{const needed=!optional||require.checked;note.textContent=needed&&!github.checked&&!local.checked?'Blocked: No Allowed Runner For This Required Check':!needed?'Optional Compatibility Disabled; Repository Requirements Still Apply':!github.checked?'Local Only · Authorization Still Required':!local.checked?'GitHub Only':'Both Allowed · Qualified Fallback Only';};for(const e of [require,github,local].filter(Boolean))e.addEventListener('change',update);update();
  return el('fieldset',{class:'layer-section'},el('legend',{text:label}),optional?el('label',{class:'activity-control'},require,'Require '+label):el('p',{class:'fineprint',text:'Required code, lint, test and package verification; not native Linux compatibility.'}),el('label',{class:'activity-control'},github,label+' Allow GitHub Actions'),el('label',{class:'activity-control'},local,label+' Allow Qualified Local'),field(label+' Priority',priority),note);
 };
 const rows=[row('standardLinux','Standard Linux',policy.standardLinux,false),...['linux','macos','windows'].map((key,n)=>row(key,['Linux Native','macOS Native','Windows Native'][n],policy.compatibility[key],true))];
 dialog('CI Settings',[el('h3',{text:p.name}),el('p',{class:'fineprint',text:'Choose required compatibility checks and eligible runner routes. Saving does not grant access, install runners, run jobs or override repository requirements.'}),...rows],'ci.configure',f=>{const get=(key,optional)=>({...optional?{required:f.has(key+'-required')}:{},github:f.has(key+'-github'),local:f.has(key+'-local'),priority:f.get(key+'-priority')});return {projectId:p.id,policyRevision:policy.revision,standardLinux:get('standardLinux',false),compatibility:Object.fromEntries(['linux','macos','windows'].map(k=>[k,get(k,true)]))};},'Save CI Settings');
}
function workshopProviderSettings(){const p=data?.workshopProvider;return el('section',{class:'layer-section'},el('h3',{text:'Workshop Provider'}),el('p',{text:p?.configured?'Ollama Cloud Configured':'No Live Provider Configured'}),p?.configured?el('p',{class:'row-meta',text:'Configured Model: '+p.model+' · Authorization verified only when a Live reply is requested.'}):el('p',{class:'row-meta',text:p?.disposable?'Live provider execution is disabled in disposable Staging.':'Workshop uses the existing connected agent. Live requires an authorized host secret and model.'}),el('p',{class:'fineprint',text:'Configure or revoke WORKSHOP_OLLAMA_API_KEY through authorized secure host settings and WORKSHOP_OLLAMA_MODEL as the model. Never paste credentials into chat.'}),el('p',{class:'row-meta',text:'Codex unavailable: '+(p?.codex?.reason||'No verified eligible authorization path is connected.')}));}
function workflowPanel(){return el('div',{class:'layer-section'},deliveryPhases.map((phase,n)=>el('section',{class:'section'},el('h3',{text:(n+1)+'. '+phase.title}),el('p',{text:phase.detail}),phase.gate?el('p',{class:'row-meta',text:phase.gate}):null)));}
function githubConnectionSettings(){const root=el('div',{class:'github-connection-panel'});openDetail('GitHub',()=>root,{onBack:settingsDialog});import('./github-connection.js').then(m=>{if(root.isConnected)m.mountGithubConnection(root)}).catch(()=>{if(root.isConnected)root.replaceChildren(el('p',{class:'form-feedback error',text:'GitHub Connection could not load.'}),el('a',{href:'/github-connection.html',class:'button-link'},'Open GitHub Connection'))});}
function settingsDialog(){openDetail('Settings',()=>{const eligible=data?.projects.filter(p=>p.identity)||[];if(!eligible.some(p=>p.id===settingsProject))settingsProject=eligible[0]?.id||'';const p=project(settingsProject),sel=el('select',{'aria-label':'Settings Project',onChange:e=>{settingsProject=e.target.value;drawDetail()}},eligible.map(p=>el('option',{value:p.id,text:p.name,selected:p.id===settingsProject})));
 return el('div',{class:'settings-panel'},field('Accent',el('select',{onChange:e=>setAccent(e.target.value)},['violet','blue','sage','amber'].map(v=>el('option',{value:v,text:v[0].toUpperCase()+v.slice(1),selected:v===document.documentElement.dataset.accent})))),el('div',{class:'settings-actions'},document.body.hasAttribute('data-hosted-site')?el('a',{href:'/site-agent-access.html',class:'button-link'},'Agent Access'):null,data?.restAccess?.enabled?button('API Access',()=>openDetail('API Access',()=>apiAccessPanel())):null,data?.githubConnectionAvailable===true?button('GitHub',githubConnectionSettings):null,button('Delivery Workflow',()=>openDetail('Delivery Workflow',workflowPanel))),workshopProviderSettings(),el('h3',{text:'Project Configuration'}),eligible.length?field('Project',sel):null,p?button('Queue Settings',()=>queueSettings(p),{disabled:!online}):null,p?button('CI Settings',()=>ciSettings(p),{disabled:!online}):null,p?reconciliationPanel(p):null);});}
$('manager-entry-mobile').addEventListener('click',()=>page('manager'));
$('capture-global').addEventListener('click',openCapture);$('settings-mobile').addEventListener('click',settingsDialog);
function setAccent(v){if(!['violet','blue','sage','amber'].includes(v))v='violet';document.documentElement.dataset.accent=v;$('workbench-favicon').href='/assets/workbench-icon'+(v==='violet'?'':'-'+v)+'.png';try{localStorage.setItem('workbench-accent',v);}catch{}}
try{setAccent(localStorage.getItem('workbench-accent')||'violet');}catch{setAccent('violet');}

$('close-dialog').append(icon('close'));$('close-dialog').addEventListener('click',()=>{if(!busy)$('dialog').close()});$('dialog').addEventListener('cancel',e=>{if(busy)e.preventDefault()});
window.addEventListener('hashchange',()=>{const prev=current,hadDetail=!!detailState,origin=detailOrigin,originScroll=restoreScroll;const priorScroll=window.scrollY;closeDetail({navigate:true});parseRoute();if(prev!==current){if(workspaceLegacy||data?.view===requestedWorkspaceView())render();else{nav();$('main').setAttribute('aria-busy','true');$('main').replaceChildren(el('p',{class:'row-meta',role:'status',text:'Loading Workspace…'}));}window.scrollTo(0,0);$('main').focus({preventScroll:true});}else window.scrollTo(0,priorScroll);if(legacyCapture){history.replaceState(null,'',routeHref(current));legacyCapture=false;openCapture();}void load({quiet:true});if(prev===current&&hadDetail){detailOrigin=origin;restoreScroll=originScroll;if(!detailState)requestAnimationFrame(()=>{window.scrollTo(0,originScroll);restoreFocus(origin);});}});
window.addEventListener('offline',()=>{setProblem('Network offline.');if(data&&!$('main').querySelector('.offline-banner'))$('main').prepend(offlineBanner());toast('Offline. Refresh when connected.',true);});
parseRoute();nav();load({quiet:true}).then(()=>{if(legacyCapture){history.replaceState(null,'',routeHref(current));legacyCapture=false;openCapture();}else if(new URLSearchParams(location.search).get('settings')==='1'&&data){history.replaceState(null,'',routeHref(current));settingsDialog()}else if(!detailState)openReviewRoute();});
let managerNextPoll=0;
setInterval(()=>{if(document.hidden||busy)return;if(current==='manager'){if(Date.now()<managerNextPoll){render({quiet:true});return;}managerNextPoll=Date.now()+60_000;}else managerNextPoll=0;load({quiet:true});},8000);window.addEventListener('online',()=>{pendingApprovalAttempts.clear();void recoverApprovals();load({quiet:true});});document.addEventListener('visibilitychange',()=>{if(!document.hidden)load({quiet:true})});
