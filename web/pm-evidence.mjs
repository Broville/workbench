// PM evidence is never fetched from third-party references. Only sealed,
// authenticated same-origin attachments may be read in the Workbench viewer.
export function safeEvidenceURL(raw){
 try{
  const u=new URL(raw);
  if(u.username||u.password||!(u.protocol==="https:"||(u.protocol==="http:"&&["127.0.0.1","localhost","[::1]"].includes(u.hostname))))return null;
  return u;
 }catch{return null}
}
export function pmLinkKind(raw,destinations=[]){
 const u=safeEvidenceURL(raw);if(!u)return null;
 if(destinations.some(d=>safeEvidenceURL(d)?.href===u.href))return "external";
 if(u.protocol==="https:"&&u.hostname==="github.com"&&!u.port&&/^\/[^/]+\/[^/]+\/(issues|pull)\/[1-9][0-9]*\/?$/.test(u.pathname))return "external";
 return "evidence";
}
export function evidenceBinding(raw,origin,bindings=[]){
 const u=safeEvidenceURL(raw);
 if(!u||u.origin!==origin||u.hash||(u.search&&u.search!=="?download=1"))return null;
 const m=u.pathname.match(/^\/api\/attachments\/files\/([^/]+)$/);if(!m)return null;
 try{const id=decodeURIComponent(m[1]);return bindings.find(b=>b.id===id&&b.verified===true)||null}catch{return null}
}
export function attachmentPreviewKind(mime){
 if(["image/png","image/jpeg"].includes(mime))return "image";
 if(["text/plain","text/markdown","text/csv"].includes(mime))return "text";
 return "metadata";
}
export async function decodeVerifiedEvidence(binding,bytes,subtle=globalThis.crypto?.subtle){
 if(!binding?.verified||attachmentPreviewKind(binding.mime)!=="text"||!Number.isSafeInteger(binding.size)||binding.size<=0||binding.size>5*1024*1024||bytes.byteLength!==binding.size||!subtle)throw Error("Attachment integrity check failed");
 const digest=Array.from(new Uint8Array(await subtle.digest("SHA-256",bytes)),v=>v.toString(16).padStart(2,"0")).join("");
 if(digest!==binding.sha256)throw Error("Attachment integrity check failed");
 return new TextDecoder("utf-8",{fatal:true}).decode(bytes);
}
