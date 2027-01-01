const make=(tag,text,attrs={})=>{const n=document.createElement(tag);if(text!==null&&text!==undefined)n.textContent=text;for(const [k,v] of Object.entries(attrs))n.setAttribute(k,String(v));return n};
const add=(n,...children)=>{for(const c of children)if(c)n.append(c);return n};
const descriptions={'projects:read':'Read Projects','issues:read':'Read Issues','queues:read':'Read Queues','workstreams:read':'Read Workstreams','reviews:read':'Read Reviews','notes:read':'Read Notes','attachments:read':'Read Attachments','activity:read':'Read Activity','settings:read':'Read Nonsecret Settings','notes:write':'Create Notes','reports:write':'Submit Activity Events','attachments:write':'Stage Note Attachments'};
const providerLabel={cloudflare:'Cloudflare Access',local:'Local Sign-In',site:'Private Synthetic Review'};
export function apiAccessPanel(){
 const root=make('section',null,{class:'api-access-panel'});const status=make('p','Loading API Access…',{role:'status'}),content=make('div',null,{class:'api-access-panel'}),reveal=make('section',null,{class:'api-access-reveal',hidden:'',role:'region','aria-label':'New Credential'});
 add(root,status,reveal,content);
 let view,busy=false;
 function clearReveal(){reveal.replaceChildren();reveal.hidden=true}
 function message(text){status.textContent=text}
 function btn(text,fn){const n=make('button',text,{type:'button',class:'button'});n.addEventListener('click',fn);return n}
 async function request(path,method='GET',payload){
  const r=await fetch('/api/v1/access'+path,{method,credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json',...payload?{'Content-Type':'application/json'}:{}},...payload?{body:JSON.stringify(payload)}:{}});
  const body=await r.json().catch(()=>({}));if(!r.ok)throw new Error(r.status===404?'API Access is not enabled on this installation.':r.status===403?'Sign in as the owner to manage API Access.':body.error||'API Access request failed ('+r.status+').');return body;
 }
 function showToken(body){
  clearReveal();if(!root.isConnected||typeof body.token!=='string')return;
  const code=make('code','');code.textContent = body.token;
  const copy=btn('Copy Key',async()=>{try{await navigator.clipboard.writeText(code.textContent);message('Key copied. Save it in your password manager.')}catch{message('Select and copy the key manually.')}});
  add(reveal,make('h3','Save Your Key Now'),make('p','This key is shown once. It cannot be recovered. Keep it in your password manager.'),code,add(make('div',null,{class:'api-access-buttons'}),copy,btn('I Have Saved The Key',clearReveal)));reveal.hidden=false;
  reveal.scrollIntoView({block:'nearest'});
 }
 const control=(label,node)=>add(make('label',label),node);
 function confirmAction(c,op,card){
  const box=make('div',null,{class:'api-access-panel',role:'group','aria-label':'Confirm '+op});add(box,make('p',op==='rotate'?'Rotation immediately invalidates the current key.':'Revocation immediately disables this credential.'),add(make('div',null,{class:'api-access-buttons'}),btn(op==='rotate'?'Confirm Rotation':'Confirm Revocation',()=>mutate('/credentials/'+encodeURIComponent(c.id)+(op==='rotate'?'/rotate':'/revoke'),{version:c.version},op)),btn('Cancel',()=>box.remove())));card.append(box)
 }
 async function mutate(route,payload,operation){
  if(busy)return;busy=true;clearReveal();message('Saving…');
  const controls=[...content.querySelectorAll('button,input,select')];controls.forEach(n=>n.disabled=true);
  try{const body=await request(route,'POST',payload);if(!root.isConnected)return;await load();if(body.token)showToken(body);message(operation==='revoke'?'Credential revoked.':'Credential saved.')}
  catch(e){message(e.message);await load(false)}finally{busy=false;controls.forEach(n=>n.disabled=false)}
 }
 function grid(options,name){
  const set=make('div',null,{class:'api-access-options'});for(const o of options){const input=make('input',null,{type:'checkbox',name,value:o.id});add(set,add(make('label'),input,make('span',o.label)))}return set
 }
 function render(){
  content.replaceChildren();add(content,make('p','Human Sign-In: '+(providerLabel[view.provider]||'Owner Authentication')),make('p','These credentials cannot approve Issue Drafts, PM Testing, releases, or other owner-only decisions.'))
  if(view.provider==='site')add(content,make('p','Synthetic review only. Keys have no live or external agent authority.',{class:'api-access-warning'}));
  const form=make('form',null,{autocomplete:'off'}),kind=make('select',null,{name:'kind'}),name=make('input',null,{name:'name',type:'text',required:'',maxlength:'80',placeholder:'Integration name'}),expiry=make('input',null,{name:'expiresAt',type:'datetime-local',required:''});
  add(kind,make('option','Personal API Key',{value:'personal'}),make('option','Service Account',{value:'service'}));const d=new Date(Date.now()+30*86400000);expiry.value=new Date(d-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
  const projects=add(make('fieldset'),make('legend','Projects'),grid(view.projects.map(p=>({id:p.id,label:p.name})),'projects'));
  const permissions=add(make('fieldset'),make('legend','Permissions'),grid(view.scopes.map(id=>({id,label:descriptions[id]||id})),'scopes'));
  add(form,make('h3','New Credential'),control('Credential Type',kind),control('Name',name),control('Expires',expiry),projects,permissions,make('button','Create Credential',{type:'submit',class:'button'}));
  form.addEventListener('submit',e=>{e.preventDefault();const f=new FormData(form);if(!f.getAll('projects').length||!f.getAll('scopes').length){message('Choose at least one project and permission.');return}let expiresAt;try{expiresAt=new Date(f.get('expiresAt')).toISOString()}catch{message('Choose a valid expiry.');return}mutate('/credentials',{kind:f.get('kind'),name:f.get('name'),expiresAt,projects:f.getAll('projects'),scopes:f.getAll('scopes')},'create')});
  add(content,form,make('h3','Credentials'));
  if(!view.credentials.length)add(content,make('p','No API keys or service accounts.'));
  for(const c of view.credentials){
   const card=make('article',null,{class:'api-access-card'}),expired=Date.parse(c.expiresAt)<=Date.now(),inactive=!!c.revokedAt||expired;
   add(card,make('h4',c.name),make('p',(c.kind==='service'?'Service Account':'Personal API Key')+' · '+(c.revokedAt?'Revoked':expired?'Expired':'Active')),make('p','Projects: '+c.projects.map(id=>view.projects.find(p=>p.id===id)?.name||id).join(', ')),make('p','Permissions: '+c.scopes.map(x=>descriptions[x]||x).join(', ')),make('p','Expires: '+new Date(c.expiresAt).toLocaleString()),make('p','Last Used: '+(c.lastUsedAt?new Date(c.lastUsedAt).toLocaleString():'Not Yet Used')));
   if(!inactive)add(card,add(make('div',null,{class:'api-access-buttons'}),btn('Rotate Key',()=>confirmAction(c,'rotate',card)),btn('Revoke',()=>confirmAction(c,'revoke',card))));
   content.append(card)
  }
 }
 async function load(announce=true){try{view=await request('');if(!root.isConnected)return;render();if(announce)message('API Access Ready.')}catch(e){if(root.isConnected)message(e.message)}}
 queueMicrotask(()=>load());return root;
}
const host=document.getElementById('api-access-root');if(host){host.removeAttribute('role');host.replaceChildren(apiAccessPanel())}
