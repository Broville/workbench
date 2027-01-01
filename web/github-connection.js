const byId=id=>document.getElementById(id),message=text=>byId('github-status').textContent=text;
const panel=byId('github-connections'),connect=byId('connect-github'),form=byId('github-connect-form'),recover=byId('recover-github'),recoverForm=byId('github-recover-form');
let busy=false,sharedApp=null;
const element=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n};
const button=(text,fn)=>{const b=element('button',text,'button');b.type='button';b.addEventListener('click',fn);return b};
async function request(path='',body){const preview=path===''&&new URLSearchParams(location.search).get('preview')==='shared'?'?preview=shared':'';const r=await fetch('/api/github-connection'+path+preview,{method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json',...body?{'Content-Type':'application/json'}:{}},...body?{body:JSON.stringify(body)}:{}});const v=await r.json().catch(()=>({}));if(!r.ok)throw new Error(v.error||'Connection Unavailable');return v}
async function act(path,body){if(busy)return;busy=true;try{await request(path,body);await load()}catch(e){await load();message(e.message)}finally{busy=false}}
const settingsLink=url=>{try{const u=new URL(url);if(u.origin!=='https://github.com'||u.username||u.password||u.search||u.hash||!/^\/(?:organizations\/[a-z0-9-]+\/)?settings\/apps\/[a-z0-9-]{1,100}$/.test(u.pathname))return null;const a=element('a','Open GitHub App Settings','button-link');a.href=u.href;return a}catch{return null}};
const installLink=url=>{try{const u=new URL(url);if(u.origin!=='https://github.com'||u.username||u.password||u.hash||[...u.searchParams.keys()].some(k=>k!=='state')||u.searchParams.has('state')&&!/^[A-Za-z0-9_-]{43}$/.test(u.searchParams.get('state'))||!/^\/apps\/[a-z0-9-]{1,100}\/installations\/new$/.test(u.pathname))return null;const a=element('a','Open GitHub Installation','button-link');a.href=u.href;return a}catch{return null}};
function openRecovery(account='',type='Organization'){form.hidden=true;recoverForm.hidden=false;recoverForm.elements.account.value=account;recoverForm.elements.type.value=type;recoverForm.elements.appId.focus()}
function card(title,status,access,actions){const n=element('article',undefined,'api-access-card'),row=element('div',undefined,'api-access-buttons');n.append(element('h2',title),element('p',status+(access?' · '+access:'')));for(const a of actions)row.append(a);n.append(row);panel.append(n)}
async function load(){try{const v=await request();sharedApp=v.sharedApp||null;panel.replaceChildren();connect.hidden=!v.available&&!v.preview;connect.textContent=sharedApp?'Add Account':'Connect GitHub';recover.hidden=connect.hidden||!!sharedApp;form.hidden=true;recoverForm.hidden=true;form.querySelector('button[type=submit]').disabled=!!v.preview;recoverForm.querySelector('button[type=submit]').disabled=!!v.preview;message(v.preview?(sharedApp?'One App · Staging Preview':'Setup Needed · Staging Preview'):v.available?(sharedApp?'One App · Manage Accounts':v.connections.length?'Manage Connections':'Setup Needed'):v.legacyConfigured?'Existing Connection Configured':'Setup Needed');
 if(sharedApp){
  const actions=[],settings=settingsLink(sharedApp.settingsUrl);if(settings&&v.available)actions.push(settings);
  if(v.available&&!v.connections.length&&!(v.pending||[]).length)actions.push(button('Forget Shared App',()=>{if(window.confirm('Forget the saved App registration? This does not uninstall it on GitHub.'))act('/forget-shared',{})}));
  card('One GitHub App','Use the same App for multiple accounts','Make this App installable across accounts in GitHub settings once, then Add Account. Each account grants its own read-only access.',actions);
 }
 for(const c of v.connections){
  const buttons=[button('Verify Connection',()=>act('/renew',{account:c.account,version:c.version})),button('Disconnect',()=>{if(window.confirm('Disconnect '+c.account+' from Workbench?'))act('/disconnect',{account:c.account,version:c.version})})];
  if(!sharedApp&&c.status==='Connected'&&v.available)buttons.push(button('Use One App',()=>{if(window.confirm('Use this existing App across accounts? You will make it installable across accounts in GitHub settings and approve each account separately. No access is granted automatically.'))act('/enable-shared',{account:c.account,version:c.version})}));
  card(c.account,c.status,c.access,v.available?buttons:[]);
 }
 for(const p of v.pending||[]){const a=installLink(p.installUrl);card(p.account,p.status,'Pending GitHub Authorization',v.available?[...a?[a]:[],button('Finish Setup',()=>act('/finish',{id:p.id}))]:[])}
 for(const p of sharedApp?[]:v.recovery||[])card(p.account,'Setup Interrupted','Use the App you already created',v.available?[button('Recover Existing App',()=>openRecovery(p.account,p.type))]:[]);
 if(v.recovery?.length&&!sharedApp)message('Setup interrupted. Recover the existing App instead of creating another.');
 }catch(e){message(e.message);connect.hidden=true;recover.hidden=true;form.hidden=true;recoverForm.hidden=true}}
connect.addEventListener('click',()=>{recoverForm.hidden=true;form.hidden=false;form.querySelector('input').focus()});
byId('github-cancel').addEventListener('click',()=>{form.hidden=true});
form.addEventListener('submit',async e=>{
 e.preventDefault();if(busy)return;busy=true;
 try{const f=new FormData(form),body={account:f.get('account').trim(),type:f.get('type')};
  if(sharedApp){const v=await request('/add-account',body);if(v.status==='Connected'){form.reset();await load();message('Account Connected');busy=false;return}const link=installLink(v.installUrl);if(!link)throw Error('GitHub Installation Unavailable');window.location.assign(link.href);return}
  const v=await request('/begin',body);const url=new URL(v.action);if(url.origin!=='https://github.com'||!/^\/(?:organizations\/[a-z0-9-]+\/)?settings\/apps\/new$/.test(url.pathname))throw Error('GitHub Setup Unavailable');
  const redirect=document.createElement('form');redirect.method='POST';redirect.action=url.href;const manifest=document.createElement('input');manifest.type='hidden';manifest.name='manifest';manifest.value=JSON.stringify(v.manifest);redirect.append(manifest);document.body.append(redirect);redirect.submit();
 }catch(e){message(e.message);busy=false}
});
recover.addEventListener('click',()=>openRecovery());
byId('github-recover-cancel').addEventListener('click',()=>{recoverForm.reset();recoverForm.hidden=true});
recoverForm.addEventListener('submit',async e=>{
 e.preventDefault();if(busy)return;busy=true;const file=recoverForm.elements.privateKey.files[0],account=recoverForm.elements.account.value,type=recoverForm.elements.type.value,appId=Number(recoverForm.elements.appId.value);
 try{if(!file||file.size>16000||!Number.isSafeInteger(appId)||appId<1)throw Error('Choose the App ID and a valid private key file.');const result=await request('/recover',{account,type,appId,pem:await file.text()});recoverForm.reset();await load();if(result.status!=='Connected')message('App verified. Complete the GitHub installation, then Finish Setup.')}
 catch(e){recoverForm.elements.privateKey.value='';message(e.message)}finally{busy=false}
});
load();
