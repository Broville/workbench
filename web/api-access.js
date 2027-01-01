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
 function render(){
  content.replaceChildren();add(content,make('p','Human Sign-In: '+(providerLabel[view.provider]||'Owner Authentication')),make('p','Neither preset can approve Issue Drafts or PM Testing, or manage owner access.'))
  if(view.provider==='site')add(content,make('p','Synthetic review only. Keys have no live or external agent authority.',{class:'api-access-warning'}));
  const form=make('form',null,{autocomplete:'off'}),kind=make('select',null,{name:'kind'}),name=make('input',null,{name:'name',type:'text',required:'',maxlength:'80',placeholder:'Integration name'}),expiry=make('input',null,{name:'expiresAt',type:'datetime-local',required:''}),never=make('input',null,{name:'noExpiration',type:'checkbox'});
  add(kind,make('option','Personal API Key',{value:'personal'}),make('option','Service Account',{value:'service'}));const d=new Date(Date.now()+30*86400000);expiry.value=new Date(d-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
  const explanation=make('p','Acts on your behalf, with its own API key identity.'),expiration=control('Expires',expiry),neverLabel=add(make('label',null,{class:'api-access-choice'}),never,make('span','No Expiration'));
  const choices=add(make('fieldset'),make('legend','Access'));
  for(const [value,title,detail] of [['read_only','Read Only','View projects, work and progress across this instance.'],['full_agent','Full Agent Access','Run the agent delivery workflow across this instance, subject to existing approvals and ownership.']]){
   const radio=make('input',null,{type:'radio',name:'preset',value,required:''});radio.checked=value==='read_only';
   add(choices,add(make('label',null,{class:'api-access-choice'}),radio,add(make('span'),make('strong',title),make('small',detail))));
  }
  function syncExpiry(){const service=kind.value==='service';neverLabel.hidden=!service;if(!service)never.checked=false;expiry.required=!never.checked;expiry.disabled=never.checked;expiration.hidden=never.checked;explanation.textContent=service?'Acts as the named service account.':'Acts on your behalf, with its own API key identity.'}
  kind.addEventListener('change',syncExpiry);never.addEventListener('change',syncExpiry);syncExpiry();
  add(form,make('h3','New Credential'),control('Credential Type',kind),explanation,control('Name',name),choices,expiration,neverLabel,make('button','Create Credential',{type:'submit',class:'button'}));
  form.addEventListener('submit',e=>{e.preventDefault();const f=new FormData(form),payload={kind:f.get('kind'),name:f.get('name'),preset:f.get('preset')};if(kind.value==='service'&&never.checked)Object.assign(payload,{noExpiration:true});else{try{payload.expiresAt=new Date(f.get('expiresAt')).toISOString()}catch{message('Choose a valid expiry.');return}}mutate('/credentials',payload,'create')});
  add(content,form,make('h3','Credentials'));
  if(!view.credentials.length)add(content,make('p','No API keys or service accounts.'));
  for(const c of view.credentials){
   const card=make('article',null,{class:'api-access-card'}),expired=!c.noExpiration&&Date.parse(c.expiresAt)<=Date.now(),inactive=!!c.revokedAt||expired;
   add(card,make('h4',c.name),make('p',(c.kind==='service'?'Service Account':'Personal API Key')+' · '+(c.revokedAt?'Revoked':expired?'Expired':'Active')));
   if(c.preset==='legacy'||!c.preset)add(card,make('p','Legacy · Original access retained. Rotation keeps the original access; create a new preset credential and revoke this one to migrate.'),make('p','Projects: '+c.projects.map(id=>view.projects.find(p=>p.id===id)?.name||id).join(', ')),make('p','Permissions: '+c.scopes.map(x=>descriptions[x]||x).join(', ')));
   else add(card,make('p',(c.preset==='read_only'?'Read Only':'Full Agent Access')+' · Instance-Wide'));
   add(card,make('p','Expires: '+(c.noExpiration?'No Expiration':new Date(c.expiresAt).toLocaleString())),make('p','Last Used: '+(c.lastUsedAt?new Date(c.lastUsedAt).toLocaleString():'Not Yet Used')));
   if(!inactive)add(card,add(make('div',null,{class:'api-access-buttons'}),btn('Rotate Key',()=>confirmAction(c,'rotate',card)),btn('Revoke',()=>confirmAction(c,'revoke',card))));
   content.append(card)
  }
 }
 async function load(announce=true){try{view=await request('');if(!root.isConnected)return;render();if(announce)message('API Access Ready.')}catch(e){if(root.isConnected)message(e.message)}}
 queueMicrotask(()=>load());return root;
}
const host=document.getElementById('api-access-root');if(host){host.removeAttribute('role');host.replaceChildren(apiAccessPanel())}
