const byId=id=>document.getElementById(id),message=text=>byId('github-status').textContent=text;
const panel=byId('github-connections'),connect=byId('connect-github'),form=byId('github-connect-form');
let busy=false;
const element=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n};
const button=(text,fn)=>{const b=element('button',text,'button');b.type='button';b.addEventListener('click',fn);return b};
async function request(path='',body){const r=await fetch('/api/github-connection'+path,{method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json',...body?{'Content-Type':'application/json'}:{}},...body?{body:JSON.stringify(body)}:{}});const v=await r.json().catch(()=>({}));if(!r.ok)throw new Error(v.error||'Connection Unavailable');return v}
async function act(path,body){if(busy)return;busy=true;try{await request(path,body);await load()}catch(e){message(e.message)}finally{busy=false}}
function card(title,status,access,actions){const n=element('article',undefined,'api-access-card'),row=element('div',undefined,'api-access-buttons');n.append(element('h2',title),element('p',status+(access?' · '+access:'')));for(const a of actions)row.append(a);n.append(row);panel.append(n)}
async function load(){try{const v=await request();panel.replaceChildren();connect.hidden=!v.available&&!v.preview;form.hidden=true;form.querySelector('button[type=submit]').disabled=!!v.preview;message(v.preview?'Setup Needed · Staging Preview':v.available?(v.connections.length?'Manage Connections':'Setup Needed'):v.legacyConfigured?'Existing Connection Configured':'Setup Needed');
 for(const c of v.connections){
  const buttons=[button('Verify Connection',()=>act('/renew',{account:c.account,version:c.version})),button('Disconnect',()=>{if(window.confirm('Disconnect '+c.account+' from Workbench?'))act('/disconnect',{account:c.account,version:c.version})})];
  card(c.account,c.status,c.access,v.available?buttons:[]);
 }
 for(const p of v.pending||[])card(p.account,p.status,'Pending GitHub Authorization',v.available?[button('Finish Setup',()=>act('/finish',{id:p.id}))]:[]);
 }catch(e){message(e.message);connect.hidden=true;form.hidden=true}}
connect.addEventListener('click',()=>{form.hidden=false;form.querySelector('input').focus()});
byId('github-cancel').addEventListener('click',()=>{form.hidden=true});
form.addEventListener('submit',async e=>{
 e.preventDefault();if(busy)return;busy=true;
 try{const f=new FormData(form),v=await request('/begin',{account:f.get('account'),type:f.get('type')});const url=new URL(v.action);if(url.origin!=='https://github.com'||!/^\/(?:organizations\/[a-z0-9-]+\/)?settings\/apps\/new$/.test(url.pathname))throw Error('GitHub Setup Unavailable');
  const redirect=document.createElement('form');redirect.method='POST';redirect.action=url.href;const manifest=document.createElement('input');manifest.type='hidden';manifest.name='manifest';manifest.value=JSON.stringify(v.manifest);redirect.append(manifest);document.body.append(redirect);redirect.submit();
 }catch(e){message(e.message);busy=false}
});
load();
