const list=document.getElementById("access-list"),status=document.getElementById("access-status");
function el(tag,text){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e}
async function refresh(){
 const r=await fetch("/api/site/agent-access",{cache:"no-store",credentials:"same-origin"});if(!r.ok)throw Error("Could not load agent access.");
 const data=await r.json();list.replaceChildren();
 if(!data.projects.length){list.append(el("p","No registered projects. Create a project before enabling an agent."));return}
 for(const p of data.projects){
  const card=el("article");card.className="access-card";card.append(el("h2",p.name),el("p",p.identity?p.identity.provider+" · "+p.identity.externalId:"Register a provider identity first."),el("p",p.enabled?"Agent Access Enabled":"Agent Access Disabled"));
  if(!p.identity){list.append(card);continue}
  const toggle=el("button",p.enabled?"Disable Agent Access":"Enable Agent Access");
  const label=el("label"),check=el("input");check.type="checkbox";label.append(check,el("span","I confirm this project is not managed by another workspace."));if(!p.enabled){toggle.disabled=true;check.addEventListener("change",()=>toggle.disabled=!check.checked);card.append(label)}
  toggle.addEventListener("click",async()=>{toggle.disabled=true;try{const r=await fetch("/api/site/agent-access",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({projectId:p.id,enabled:!p.enabled,confirmSeparate:check.checked})});if(!r.ok)throw Error((await r.json()).error||"Could not save.");status.textContent="Agent access updated.";await refresh()}catch(e){status.textContent=e.message;toggle.disabled=false}});
  card.append(toggle);list.append(card)
 }
}
refresh().catch(e=>{list.textContent=e.message});
