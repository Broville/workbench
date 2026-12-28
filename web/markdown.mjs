// Bounded display-only Markdown. No HTML injection, images, arbitrary protocols or network fetch.
const node=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n};
function inline(parent,text){
 const pattern=/(`[^`\n]+`|\*\*[^*\n]+\*\*|\[[^\]\n]+\]\([^\s)]+\))/g;
 let pos=0;for(const m of text.matchAll(pattern)){parent.append(document.createTextNode(text.slice(pos,m.index)));const v=m[0];if(v.startsWith("`"))parent.append(node("code",v.slice(1,-1)));else if(v.startsWith("**"))parent.append(node("strong",v.slice(2,-2)));else{const x=v.match(/^\[([^\]]+)\]\(([^)]+)\)$/);let u;try{u=new URL(x[2])}catch{}if(u?.protocol==="https:"&&!u.username&&!u.password){const a=node("a",x[1]);a.href=u.href;a.target="_blank";a.rel="noopener noreferrer";parent.append(a)}else parent.append(document.createTextNode(v))}pos=m.index+v.length}parent.append(document.createTextNode(text.slice(pos)));
}
const cells=line=>line.trim().replace(/^\||\|$/g,"").split("|").map(s=>s.trim());
const tableRule=line=>/^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line||"");
export function markdownBlock(raw=""){
 const box=node("div");box.className="markdown-body";const lines=String(raw).slice(0,24000).split(/\r?\n/);let list=null;
 for(let i=0;i<lines.length;i++){const line=lines[i],heading=line.match(/^(#{1,5})\s+(.+)/),item=line.match(/^\s*([-*]|\d+\.)\s+(.+)/);
  if(line.startsWith("```")){list=null;const code=[];while(++i<lines.length&&!lines[i].startsWith("```"))code.push(lines[i]);const pre=node("pre");pre.append(node("code",code.join("\n")));box.append(pre);continue}
  if(line.includes("|")&&tableRule(lines[i+1])){list=null;const wrap=node("div");wrap.className="markdown-table";const table=node("table"),head=node("thead"),hr=node("tr");cells(line).forEach(x=>{const th=node("th");th.scope="col";inline(th,x);hr.append(th)});head.append(hr);table.append(head);i++;const body=node("tbody");while(i+1<lines.length&&lines[i+1].includes("|")&&lines[i+1].trim()){const tr=node("tr");cells(lines[++i]).forEach(x=>{const td=node("td");inline(td,x);tr.append(td)});body.append(tr)}table.append(body);wrap.append(table);box.append(wrap);continue}
  if(heading){list=null;const h=node("h"+Math.min(5,heading[1].length+2));inline(h,heading[2]);box.append(h);continue}
  if(item){const tag=/^\d/.test(item[1])?"ol":"ul";if(!list||list.tagName.toLowerCase()!==tag){list=node(tag);box.append(list)}const li=node("li");inline(li,item[2]);list.append(li);continue}
  list=null;if(line.trim()){const p=node("p");inline(p,line);box.append(p)}
 }
 return box;
}
