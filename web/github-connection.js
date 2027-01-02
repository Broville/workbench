const panelMarkup=`<p id="github-status" role="status" class="row-meta">Loading…</p><div id="github-connections"></div><div class="github-actions"><button id="connect-github" class="primary" type="button" hidden>Connect GitHub</button><button id="recover-github" type="button" hidden>Use Existing GitHub App</button></div><form id="github-recover-form" class="github-form" hidden autocomplete="off"><h2>Use Existing App</h2><p class="fineprint">Choose the App ID and downloaded private key file. Workbench identifies the owner for you. The App can be installed across accounts; each account approves access.</p><label class="field">App ID <input name="appId" required inputmode="numeric" pattern="[1-9][0-9]{0,15}" placeholder="From GitHub App Settings"></label><label class="field">Private Key File <input name="privateKey" required type="file" accept=".pem,application/x-pem-file"></label><p id="github-import-error" class="form-feedback error" role="alert" hidden></p><div class="submit-row"><button class="primary" type="submit">Verify App</button><button id="github-recover-cancel" type="button">Cancel</button></div></form><p id="github-action-error" class="form-feedback error" role="alert" hidden></p>`;
export function mountGithubConnection(root){
 root.classList.add('github-connection-panel');root.innerHTML=panelMarkup;
const byId=id=>root.querySelector('#'+id),message=text=>{const n=byId('github-status');n.textContent=text;n.classList.toggle('github-visually-hidden',!text)};
const panel=byId('github-connections'),connect=byId('connect-github'),recover=byId('recover-github'),form=byId('github-recover-form'),importError=byId('github-import-error'),actionError=byId('github-action-error');
let busy=false,sharedApp=null,preview=false;
const element=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n};
const button=(text,fn,disabled=preview)=>{const b=element('button',text,/^(Use This App|Confirm Connection|Verify App|Check Connection)$/.test(text)?'primary':'');b.type='button';b.disabled=disabled;b.addEventListener('click',fn);return b};
const errorText=(n,text='')=>{n.textContent=text;n.hidden=!text};
async function request(path='',body){
 const mode=new URLSearchParams(location.search).get('preview'),q=path===''&&['shared','guided'].includes(mode)?'?preview='+mode:'';
 const r=await fetch('/api/github-connection'+path+q,{method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json',...body?{'Content-Type':'application/json'}:{}},...body?{body:JSON.stringify(body)}:{}});
 const v=await r.json().catch(()=>({}));if(!r.ok){const e=new Error(v.reason==='github_access'?'GitHub has not granted access for this account yet. Complete installation or organization approval, then check again.':v.error||'Connection Unavailable');e.status=r.status;throw e}return v
}
function authorizationLink(value){try{const u=new URL(value);if(u.origin!=='https://github.com'||u.pathname!=='/login/oauth/authorize'||u.username||u.password||u.hash||[...u.searchParams.keys()].some(k=>!['client_id','redirect_uri','state','code_challenge','code_challenge_method'].includes(k))||new URL(u.searchParams.get('redirect_uri')).href!==location.origin+'/api/github-connection/oauth-callback'||! /^[A-Za-z0-9_-]{43}$/.test(u.searchParams.get('state'))||! /^[A-Za-z0-9_-]{43}$/.test(u.searchParams.get('code_challenge'))||u.searchParams.get('code_challenge_method')!=='S256')return null;return u.href}catch{return null}}
async function act(path,body,success,feedback=actionError){if(busy||preview)return;busy=true;errorText(feedback);try{const v=await request(path,body);if(v.authorizationUrl){const to=authorizationLink(v.authorizationUrl);if(!to)throw Error('GitHub Authorization Unavailable');location.assign(to);return}await load();if(success)message(success)}catch(e){errorText(feedback,e.message)}finally{busy=false}}
function safeLink(url,kind,label){try{const u=new URL(url);if(u.origin!=='https://github.com'||u.username||u.password||u.hash)return null;if(kind==='settings'){if(u.search||!/^\/(?:organizations\/[a-z0-9-]+\/)?settings\/apps\/[a-z0-9-]{1,100}$/.test(u.pathname))return null}else if([...u.searchParams.keys()].some(k=>k!=='state')||u.searchParams.has('state')&&!/^[A-Za-z0-9_-]{43}$/.test(u.searchParams.get('state'))||!/^\/apps\/[a-z0-9-]{1,100}\/installations\/new$/.test(u.pathname))return null;const a=element('a',label,'button-link');a.href=u.href;if(kind==='install'){a.target='_blank';a.rel='noopener noreferrer'}return a}catch{return null}}
function card(title,text,actions=[]){const n=element('article',undefined,'github-card'),row=element('div',undefined,'github-actions');n.append(element('h2',title),element('p',text));for(const a of actions)row.append(a);n.append(row);panel.append(n);return n}
const icon=(glyph,label,fn,disabled=preview)=>{const b=button(glyph,fn,disabled);b.className='github-icon';b.setAttribute('aria-label',label);b.title=label;return b};
function repositoryLink(repo,account){try{const u=new URL(repo.url);if(u.origin!=='https://github.com'||u.username||u.password||u.search||u.hash||typeof repo.name!=='string'||! /^[A-Za-z0-9_.-]{1,100}$/.test(repo.name)||u.pathname.toLowerCase()!==('/'+account+'/'+repo.name).toLowerCase())return null;const a=element('a',repo.name,'github-repository-link');a.href=u.href;a.target='_blank';a.rel='noopener noreferrer';return a}catch{return null}}
function repositoryAccess(c){const text=element('div',undefined,'github-access');if(c.access==='All Repositories'){text.textContent=c.access;return text}
 const links=(c.repositories||[]).map(r=>repositoryLink(r,c.account));if(!links.length||links.some(x=>!x)){text.textContent=c.access;return text}
 if(links.length===1){text.append(links[0]);return text}
 const open=button(links.length+' Selected Repositories',()=>{
  const d=element('dialog',undefined,'github-repository-dialog'),head=element('div',undefined,'github-compact-header'),title=element('h2',c.account+' Repositories'),close=icon('×','Close Repositories',()=>d.close(),false);d.setAttribute('aria-label',title.textContent);head.append(title,close);d.append(head);const list=element('div',undefined,'github-repository-list');for(const a of links)list.append(a.cloneNode(true));d.append(list);d.addEventListener('close',()=>{d.remove();open.focus()},{once:true});root.append(d);d.showModal();
 },false);open.className='github-repository-link github-repository-count';text.append(open);return text
}
function compact(title,subtitle,controls,child=false){const n=element('article',undefined,child?'github-compact-row github-child-connection':'github-compact-row github-app-header'),copy=element('div',undefined,'github-compact-copy'),actions=element('div',undefined,'github-compact-actions');copy.append(element('h2',title),typeof subtitle==='string'?element('div',subtitle,'github-access'):subtitle);for(const a of controls)actions.append(a);n.append(copy,actions);panel.append(n);return n}
const typeLabel=t=>t==='Organization'?'Organization':'Personal Account';
async function load(){
 try{
  const v=await request();preview=!!v.preview;sharedApp=v.sharedApp||null;panel.replaceChildren();form.hidden=true;errorText(importError);
  const registrations=v.registrations||[],waiting=v.guidedRegistrationWaiting||[],guidedPending=v.guidedPending||[],installations=v.installationConfirmations||[];
  const setupAllowed=v.available||preview,active=v.connections||[];
  connect.hidden=!setupAllowed||!sharedApp&&(registrations.length>0||waiting.length>0||active.length>0);connect.disabled=preview;connect.textContent=sharedApp?'+':'Connect GitHub';connect.classList.toggle('github-add-icon',!!sharedApp);connect.setAttribute('aria-label',sharedApp?'Add Connection':'Connect GitHub');connect.title=sharedApp?'Add Connection':'';
  recover.hidden=!setupAllowed||!!sharedApp||registrations.length>0;recover.disabled=false;form.querySelector('button[type=submit]').disabled=preview;
  message(preview?'Staging Preview':!v.available?(v.legacyConfigured?'Existing Connection Configured':'Setup Needed'):'');
  if(sharedApp){
   const actions=[],settings=safeLink(sharedApp.settingsUrl,'settings','⚙︎');if(settings&&(v.available||preview)){settings.className='github-icon';settings.setAttribute('aria-label','App Settings');settings.title='App Settings';settings.target='_blank';settings.rel='noopener noreferrer';if(preview){settings.removeAttribute('href');settings.setAttribute('aria-disabled','true')}actions.push(settings)}
   if((v.available||preview)&&!active.length&&!guidedPending.length&&!installations.length&&!(v.pending||[]).length)actions.push(icon('×','Forget App',()=>{if(window.confirm('Forget This GitHub App? This removes its saved registration and key from Workbench only. It does not delete or uninstall the App on GitHub.'))act('/forget-shared',{},'App Forgotten')}));
   compact(sharedApp.name||sharedApp.account,sharedApp.account,actions);if(sharedApp.oauthAvailable&&!sharedApp.oauthReady&&v.available)card('Authorize GitHub','Complete the one-time GitHub authorization to connect accounts automatically.',[button('Authorize GitHub',()=>act('/start-authorization',{}))])
  }
  for(const c of active){const actions=(v.available||preview)?[icon('×','Disconnect '+c.account,()=>{if(window.confirm('Disconnect '+c.account+'? This uninstalls the GitHub App for this account and removes its Workbench connection. Other connections are unaffected.'))act('/disconnect-installation',{account:c.account,version:c.version,confirm:true},'Connection Disconnected')})]:[];
   if(!sharedApp&&c.status==='Connected'&&v.available)actions.push(button('Use One App',()=>{if(window.confirm('Reuse this App across accounts? Each account approves its own read-only access.'))act('/enable-shared',{account:c.account,version:c.version},'GitHub App Ready')}));
   const access=repositoryAccess(c);if(c.status!=='Connected')access.append(element('span',' · '+c.status,'github-unhealthy'));
   compact(c.account,access,actions,!!sharedApp)
  }
  const dismiss=id=>button('Dismiss',()=>{if(window.confirm('Dismiss this unfinished setup in Workbench? Nothing is deleted on GitHub.'))act('/dismiss-setup',{id},'Setup Dismissed')});
  for(const r of registrations)card((r.phase==='guided_verify'?'App Found: ':'Verified App: ')+ (r.name||r.slug),'Owner: '+r.owner+' · '+typeLabel(r.type)+' · Read-only', [r.phase==='guided_verify'?button('Verify App',()=>act('/verify-guided-app',{id:r.id})):button('Use This App',()=>act('/confirm-app',{id:r.id},'GitHub App Ready')),dismiss(r.id)]);
  for(const r of sharedApp?[]:waiting)card('App Setup In Progress',r.phase==='guided_manifest'?'Complete App creation in the GitHub tab. If you already created it, use the existing App instead.':'If GitHub created your App, use the existing App instead of creating another.',[dismiss(r.id)]);
  for(const p of guidedPending){
   const actions=[],a=safeLink(p.installUrl,'install','Open GitHub');if(a&&v.available)actions.push(a);
   const n=card('Waiting For GitHub','Choose the account and repositories on GitHub. If GitHub did not return here, check a registered account below.',actions);
   const row=element('div',undefined,'github-actions'),select=element('select');select.setAttribute('aria-label','Registered GitHub Account');select.append(element('option','Choose Account'));select.options[0].value='';
   for(const name of p.accounts||[]){const o=element('option',name);o.value=name;select.append(o)}
   const feedback=element('p',undefined,'form-feedback error');feedback.setAttribute('role','alert');feedback.hidden=true;const check=button('Check Connection',()=>{if(select.value)act('/find-installation',{id:p.id,account:select.value},null,feedback);else errorText(feedback,'Select the account you approved on GitHub.')});row.append(select,check,dismiss(p.id));n.append(row,feedback)
  }
  for(const i of installations)card('Connect '+i.account,typeLabel(i.type)+' · '+i.access+' · Read-only', [button('Confirm Connection',()=>act('/confirm-installation',{id:i.id},i.account+' Connected')),dismiss(i.id)]);
  // Older already-started private setup can still be finished safely.
  for(const p of v.pending||[]){const a=safeLink(p.installUrl,'install','Open GitHub');card(p.account,p.status+' · Pending GitHub Authorization',v.available?[...a?[a]:[],button('Finish Setup',()=>act('/finish',{id:p.id})),dismiss(p.id)]:[dismiss(p.id)])}
  const shown=new Set([...registrations,...(sharedApp?[]:waiting),...guidedPending,...installations,...(v.pending||[])].map(x=>x.id));
  for(const p of v.partialSetups||[])if(!shown.has(p.id))card(p.expired?'Expired GitHub Setup':'Interrupted GitHub Setup',p.account||'App setup is not complete',[dismiss(p.id)]);
  if((v.recovery||[]).length&&!sharedApp&&!registrations.length)message('Setup interrupted. Use your existing App instead of creating another.')
 }catch(e){message('Connection Unavailable');errorText(actionError,e.message);connect.hidden=true;recover.hidden=true;form.hidden=true}
}
connect.addEventListener('click',async()=>{
 if(busy||preview)return;busy=true;form.hidden=true;errorText(actionError);
 let chooser=null;
 try{
  if(sharedApp){
   // Open the chooser synchronously from the owner's click, keep Workbench
   // visible for manual Apps without a setup URL, and sever opener access.
   chooser=window.open('about:blank','_blank');if(chooser)chooser.opener=null;
   const v=await request('/start-installation',{});if(v.authorizationUrl){const to=authorizationLink(v.authorizationUrl);if(!to)throw Error('GitHub Authorization Unavailable');if(chooser)chooser.location.replace(to);else location.assign(to);return}const a=safeLink(v.installUrl,'install','Open GitHub');if(!a)throw Error('GitHub Installation Unavailable');await load();
   if(chooser)chooser.location.replace(a.href);else message('Select Open GitHub To Continue');return
  }
  if(!window.confirm('Create one read-only GitHub App that is installable across your accounts? You approve access to each account separately on GitHub.'))return;
  const redirect=document.createElement('form');redirect.method='POST';redirect.action='/api/github-connection/begin-guided-page';const choice=document.createElement('input');choice.type='hidden';choice.name='shared';choice.value='true';redirect.append(choice);document.body.append(redirect);redirect.submit()
 }catch(e){if(chooser&&!chooser.closed)chooser.close();errorText(actionError,e.message)}finally{busy=false}
});
recover.addEventListener('click',()=>{form.hidden=false;errorText(importError);form.elements.appId.focus()});
byId('github-recover-cancel').addEventListener('click',()=>{form.reset();form.hidden=true;errorText(importError)});
form.addEventListener('submit',async e=>{
 e.preventDefault();if(busy||preview)return;busy=true;errorText(importError);const file=form.elements.privateKey.files[0],appId=Number(form.elements.appId.value);
 try{if(!file||file.size>16000||!Number.isSafeInteger(appId)||appId<1){const e=new Error('Choose the App ID and a valid private key file.');e.status=400;throw e}await request('/inspect-app',{appId,pem:await file.text(),shared:true});form.reset();await load();message('Review The Verified App')}
 catch(e){if(![400,409,422].includes(e.status))form.elements.privateKey.value='';errorText(importError,e.message)}finally{busy=false}
});
load();

}
const standalone=document.getElementById('github-connection-root');if(standalone){try{const a=localStorage.getItem('workbench-accent');if(['violet','blue','sage','amber'].includes(a))document.documentElement.dataset.accent=a}catch{}mountGithubConnection(standalone)}
