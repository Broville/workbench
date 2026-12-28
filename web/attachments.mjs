// Owner-local attachment UI; never fetch external file URLs.
const CHUNK=46080,MAX=5*1024*1024,TOTAL=20*1024*1024;
const mimes={png:"image/png",jpg:"image/jpeg",jpeg:"image/jpeg",pdf:"application/pdf",txt:"text/plain",md:"text/markdown",markdown:"text/markdown",csv:"text/csv"};
export const raster=m=>m==="image/png"||m==="image/jpeg";
const el=(tag,attrs={},...children)=>{let e=document.createElement(tag);for(const [k,v] of Object.entries(attrs)){if(k==="class")e.className=v;else if(k==="text")e.textContent=v;else if(k.startsWith("on"))e.addEventListener(k.slice(2).toLowerCase(),v);else if(k==="disabled")e.disabled=v;else if(v!==null)e.setAttribute(k,v)}e.append(...children);return e};
const button=(label,fn,disabled=false)=>el("button",{type:"button",onClick:fn,disabled},label);
export const sizeLabel=n=>n>=1024*1024?(n/1024/1024).toFixed(1)+" MiB":Math.max(1,Math.ceil(n/1024))+" KiB";
export async function apiAttachment(op,payload){
 const response=await fetch("/api/attachments/"+op,{method:"POST",credentials:"same-origin",headers:{"content-type":"application/json",accept:"application/json"},body:JSON.stringify(payload),signal:AbortSignal.timeout(20000)});
 const r=await response.json();if(!response.ok)throw Error(r.error||"Attachment request failed");return r;
}
function mime(f){const m=mimes[f.name.split(".").at(-1).toLowerCase()];if(!m)throw Error("Unsupported file type: "+f.name);const aliases=[m,"","application/octet-stream",...m==="text/markdown"?["text/plain"]:[],...m==="text/csv"?["application/vnd.ms-excel","text/plain"]:[]];if(!aliases.includes(f.type))throw Error("File type and extension do not match: "+f.name);return m}
function b64(bytes){let s="";for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(s)}
const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),v=>v.toString(16).padStart(2,"0")).join("");
export function attachmentPicker({scope,imagesOnly=false,max=5,label="Attachments (Optional)",onChange=()=>{}}){
 let files=[],started=false,set=null,sealed=null,adding=false,busy=false,source=null,key=crypto.randomUUID();
 const input=el("input",{type:"file",multiple:"",accept:imagesOnly?".png,.jpg,.jpeg":".png,.jpg,.jpeg,.pdf,.txt,.md,.markdown,.csv","aria-label":label});
 const list=el("div",{class:"file-list"}),status=el("p",{class:"form-feedback",role:"status"}),cancel=button("Cancel Staged Upload",async()=>{if(!started||busy||sealed)return;busy=true;render();try{if(!set)set=await apiAttachment("prepare",{key,scope:source,files:await metadata()});await apiAttachment("abandon",{setId:set.id});set=null;started=false;key=crypto.randomUUID();source=null;status.textContent="Staged upload canceled; selected local files retained."}catch(e){status.textContent=e.message}finally{busy=false;render()}},true);
 const drop=el("div",{class:"attachment-drop",tabindex:"0","aria-label":"Drop Or Paste Files"},"Drop Files Or Paste An Image");
 const root=el("div",{class:"attachment-picker"},el("strong",{text:label}),input,drop,el("p",{class:"fineprint",text:"Up to "+max+" files, 5 MiB each, 20 MiB total. Files stay private."}),list,status,cancel);
 function render(){input.disabled=started||busy||adding||files.length>=max;cancel.hidden=!started||!!sealed;cancel.disabled=busy;drop.setAttribute("aria-disabled",String(started||busy||adding));list.replaceChildren(...files.map((f,i)=>el("div",{class:"file-row"},f.preview?el("img",{src:f.preview,alt:"Preview "+f.file.name,class:"attachment-thumb"}):el("span",{class:"attachment-file-icon",text:f.file.name.split(".").at(-1).toUpperCase()}),el("div",{class:"file-detail"},el("strong",{text:f.file.name}),el("span",{text:sizeLabel(f.file.size)+(f.width?" · "+f.width+"×"+f.height:"")})),button("Remove",()=>{if(started||busy)return;if(f.preview)URL.revokeObjectURL(f.preview);files.splice(i,1);render();onChange()},started||busy))));onChange()}
 async function add(items){if(started||busy||adding)return;adding=true;status.textContent="";try{for(const f of items){if(files.length>=max)throw Error("File limit reached");if(!f.size||f.size>MAX||files.reduce((a,x)=>a+x.file.size,0)+f.size>TOTAL)throw Error("File size limit exceeded");const type=mime(f);if(imagesOnly&&!raster(type))throw Error("Visual options require PNG or JPEG");let preview="",width,height;
  if(raster(type)){let bitmap;try{bitmap=await createImageBitmap(f)}catch{throw Error("Cannot decode image: "+f.name)}width=bitmap.width;height=bitmap.height;bitmap.close();if(!width||!height||width>8192||height>8192||width*height>16777216)throw Error("Image dimensions exceed limit");preview=URL.createObjectURL(f)}
  files.push({file:f,mime:type,preview,width,height});
 }}catch(e){status.textContent=e.message}finally{adding=false;input.value="";render()}}
 input.addEventListener("change",()=>add([...input.files]));
 root.addEventListener("dragover",e=>{if(e.dataTransfer.types.includes("Files")){e.preventDefault();drop.classList.add("drag-over")}});
 root.addEventListener("dragleave",()=>drop.classList.remove("drag-over"));
 root.addEventListener("drop",e=>{e.preventDefault();drop.classList.remove("drag-over");add([...e.dataTransfer.files])});
 const paste=e=>{if(e.clipboardData?.files?.length){e.preventDefault();add([...e.clipboardData.files].map((f,i)=>{if(f.name&&f.name.includes("."))return f;return new File([f],"Pasted-"+Date.now()+"-"+i+(f.type==="image/jpeg"?".jpg":".png"),{type:f.type||"image/png"})}))}};
 root.addEventListener("paste",paste);
 async function metadata(){return Promise.all(files.map(async f=>{if(!f.bytes)f.bytes=new Uint8Array(await f.file.arrayBuffer());if(!f.digest)f.digest=await hash(f.bytes);return {name:f.file.name,mime:f.mime,size:f.file.size,sha256:f.digest}}))}
 async function seal(){if(sealed){if(JSON.stringify(scope())!==JSON.stringify(source))throw Error("Attachment scope changed; reopen the source draft");return sealed;}if(!files.length)return [];if(adding||busy)throw Error("Wait for attachment verification");started=true;busy=true;render();
  try{const next=scope();if(source&&JSON.stringify(source)!==JSON.stringify(next))throw Error("Attachment scope changed; cancel the staged upload first");source=next;const meta=await metadata();status.textContent="Preparing private upload…";set=await apiAttachment("prepare",{key,scope:source,files:meta});
   for(let n=0;n<set.files.length;n++){const f=set.files[n],bytes=files[n].bytes;for(let i=0;i<f.chunks;i++){if(f.received.includes(i))continue;status.textContent="Uploading "+(n+1)+"/"+files.length+" · Chunk "+(i+1)+"/"+f.chunks;await apiAttachment("chunk",{setId:set.id,fileId:f.id,index:i,base64:b64(bytes.subarray(i*CHUNK,(i+1)*CHUNK))})}if(!f.verified)await apiAttachment("finish",{setId:set.id,fileId:f.id})}
   const r=await apiAttachment("seal",{setId:set.id,digest:set.digest});if(r.state!=="sealed"||!r.files.every(f=>f.verified))throw Error("Attachment verification incomplete");sealed=r.files.map(f=>({id:f.id,name:f.name,mime:f.mime,width:f.width,height:f.height}));status.textContent="All attachments verified and sealed.";return sealed;
  }catch(e){status.textContent=e.message+" · Retry the same upload or cancel it.";throw e}finally{busy=false;render()}
 }
 function dispose(){for(const f of files)if(f.preview)URL.revokeObjectURL(f.preview)}
 render();return {root,seal,paste,dispose,get count(){return files.length},get uploading(){return busy||adding},get started(){return started},get sealed(){return !!sealed}}
}
