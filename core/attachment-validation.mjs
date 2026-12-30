import decodeJPEG from "jpeg-js/lib/decoder.js";
import {APIError} from "./state.mjs";
export const CHUNK_BYTES=46080, FILE_MAX=5*1024*1024, SET_MAX=20*1024*1024, FILE_COUNT=5, PIXELS_MAX=16_777_216;
const fail=m=>{throw new APIError(m)};
const hex=/^[a-f0-9]{64}$/;
const key=/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,159}$/;
export const mimeExtensions={"image/png":["png"],"image/jpeg":["jpg","jpeg"],"application/pdf":["pdf"],"text/plain":["txt"],"text/markdown":["md","markdown"],"text/csv":["csv"]};
export const isRaster=m=>m==="image/png"||m==="image/jpeg";
export const sha256=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
export function attachmentScope(s){
 if(!s||typeof s!=="object"||Array.isArray(s)||Object.keys(s).some(k=>!["projectId","kind","sourceId"].includes(k))||!key.test(s.projectId||"")||!key.test(s.sourceId||"")||!["request","issue_feedback","issue_draft","review","pm_showcase","pm_feedback","guide_capture","capture","workshop_message"].includes(s.kind))fail("Invalid attachment source scope");
 return {projectId:s.projectId,kind:s.kind,sourceId:s.sourceId};
}
export function normalizeFiles(files){
 if(!Array.isArray(files)||files.length<1||files.length>FILE_COUNT)fail("Attach 1–5 files");
 let total=0;const out=files.map(f=>{
  if(!f||typeof f!=="object"||Array.isArray(f)||Object.keys(f).some(k=>!["name","mime","size","sha256"].includes(k)))fail("Invalid file manifest");
  if(typeof f.name!=="string"||!f.name.trim()||f.name.length>180||/[\\/\u0000-\u001f\u007f]/.test(f.name)||f.name.startsWith("."))fail("Invalid attachment filename");
  const ext=f.name.split(".").at(-1).toLowerCase();
  if(!mimeExtensions[f.mime]?.includes(ext))fail("Unsupported file type or filename extension");
  if(!Number.isSafeInteger(f.size)||f.size<1||f.size>FILE_MAX||typeof f.sha256!=="string"||!hex.test(f.sha256))fail("Invalid attachment size or SHA256");
  total+=f.size;return {name:f.name,mime:f.mime,size:f.size,sha256:f.sha256};
 });if(total>SET_MAX)fail("Attachments exceed 20 MiB total");return out;
}
export function decodeChunk(data,expected){
 if(typeof data!=="string"||data.length!==4*Math.ceil(expected/3)||!(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data)))fail("Invalid base64 chunk");
 let raw;try{raw=atob(data)}catch{fail("Invalid base64 chunk")}
 if(raw.length!==expected||btoa(raw)!==data)fail("Invalid exact chunk length or encoding");return Uint8Array.from(raw,c=>c.charCodeAt(0));
}
const u16=(b,p)=>b[p]*256+b[p+1];
const u32=(b,p)=>(b[p]*0x1000000+b[p+1]*65536+b[p+2]*256+b[p+3])>>>0;
function dimensions(w,h){if(!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<1||h<1||w>8192||h>8192||w*h>PIXELS_MAX)fail("Raster dimensions exceed supported limit");return {width:w,height:h}}
const crcTable=(()=>{const t=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;t[n]=c>>>0}return t})();
function crc(b,start,end){let c=0xffffffff;for(let i=start;i<end;i++)c=crcTable[(c^b[i])&255]^(c>>>8);return (c^0xffffffff)>>>0}
const text=(b,p,n)=>String.fromCharCode(...b.subarray(p,p+n));
async function png(b){
 if(b.length<45||![137,80,78,71,13,10,26,10].every((v,i)=>b[i]===v))fail("Invalid PNG signature");
 let pos=8,w,h,depth,color,interlace,seenHeader=false,seenEnd=false,hasPalette=false,seenIDAT=false,afterIDAT=false;const chunks=[];
 while(pos+12<=b.length){const n=u32(b,pos),type=text(b,pos+4,4),end=pos+12+n;if(n>b.length-pos-12||end>b.length||!(/^[A-Za-z]{4}$/.test(type))||crc(b,pos+4,end-4)!==u32(b,end-4))fail("Invalid PNG chunk or checksum");
  if(!seenHeader){if(type!=="IHDR"||n!==13)fail("Invalid PNG header");w=u32(b,pos+8);h=u32(b,pos+12);dimensions(w,h);depth=b[pos+16];color=b[pos+17];interlace=b[pos+20];const valid={0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]};if(!valid[color]?.includes(depth)||b[pos+18]||b[pos+19]||![0,1].includes(interlace))fail("Unsupported PNG format");seenHeader=true;}
  else if(type==="IHDR")fail("Duplicate PNG header");
  else if(type==="PLTE"){if(seenIDAT||hasPalette||n<3||n>768||n%3)fail("Invalid PNG palette");hasPalette=true;}
  else if(type==="IDAT"){if(afterIDAT||color===3&&!hasPalette)fail("Invalid PNG image data");seenIDAT=true;chunks.push(b.subarray(pos+8,end-4));}
  else if(type==="IEND"){if(n!==0||!seenIDAT||end!==b.length)fail("Invalid PNG ending");seenEnd=true;break;}
  else{if(type[0]===type[0].toUpperCase())fail("Unsupported critical PNG chunk");if(seenIDAT)afterIDAT=true;}
  pos=end;
 }
 if(!seenEnd||!chunks.length)fail("Incomplete PNG raster");
 const channels={0:1,2:3,3:1,4:2,6:4}[color],bits=channels*depth;
 const passes=interlace?[[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]]:[[0,0,1,1]];
 const rows=passes.flatMap(([x,y,dx,dy])=>{const pw=Math.ceil((w-x)/dx),ph=Math.ceil((h-y)/dy);return pw>0&&ph>0?[{len:Math.ceil(pw*bits/8)+1,count:ph}]:[]});
 let expected=rows.reduce((s,r)=>s+r.len*r.count,0);if(expected>128*1024*1024)fail("Decoded PNG too large");
 // Stream validation bounds memory: every row filter and exact decoded length; never inflate arbitrary trailing bytes.
 let got=0,rowIndex=0,rowOffset=0,rowCount=0,reader;
 try{reader=new Blob(chunks).stream().pipeThrough(new DecompressionStream("deflate")).getReader();for(;;){const {done,value}=await reader.read();if(done)break;got+=value.length;if(got>expected){await reader.cancel();fail("PNG decoded size mismatch")}
  let p=0;while(p<value.length){const row=rows[rowIndex];if(!row)fail("PNG row overflow");if(rowOffset===0&&value[p]>4)fail("Invalid PNG row filter");const step=Math.min(row.len-rowOffset,value.length-p);p+=step;rowOffset+=step;if(rowOffset===row.len){rowOffset=0;if(++rowCount===row.count){rowIndex++;rowCount=0}}}}
 }catch(e){try{await reader?.cancel()}catch{};if(e instanceof APIError)throw e;fail("Invalid compressed PNG raster")}
 if(got!==expected||rowIndex!==rows.length||rowOffset!==0)fail("Incomplete PNG raster");return dimensions(w,h);
}
const JPEG_PADDING_MAX=64*1024;
function jpeg(b){
 if(b.length<32||b[0]!==255||b[1]!==216)fail("Invalid JPEG signature");
 let p=2,dim=null,sawScan=false,scan=false,ended=false,sofType=null,components=0,sawDQT=false,sawDHT=false;
 while(p<b.length){
  if(scan){while(p<b.length&&b[p]!==255)p++;if(p===b.length)fail("Incomplete JPEG scan");while(p<b.length&&b[p]===255)p++;if(p===b.length)fail("Incomplete JPEG marker");const m=b[p++];if(m===0||m>=208&&m<=215)continue;p-=2;scan=false;}
  if(b[p++]!==255)fail("Malformed JPEG marker");while(p<b.length&&b[p]===255)p++;if(p>=b.length)fail("Truncated JPEG marker");const marker=b[p++];
  if(marker===217){
   // Accept just one structurally complete raster and the legacy bounded inert alignment bytes.
   if(!dim||!sawScan||b.length-p>JPEG_PADDING_MAX||b.subarray(p).some(v=>v!==0&&v!==255))fail("Invalid JPEG ending");
   ended=true;break;
  }
  if(marker===216||marker===0||marker===1||marker>=208&&marker<=215)fail("Unexpected JPEG marker");
  if(p+2>b.length)fail("Truncated JPEG segment");const len=u16(b,p);if(len<2||p+len>b.length)fail("Invalid JPEG segment length");const start=p+2,end=p+len;
  if(marker===192||marker===193||marker===194){if(dim||len<11||b[start]!==8)fail("Unsupported JPEG frame");sofType=marker;components=b[start+5];if(![1,3,4].includes(components)||len!==8+3*components)fail("Invalid JPEG frame components");dim=dimensions(u16(b,start+3),u16(b,start+1));const ids=new Set();for(let j=0;j<components;j++){const q=start+6+j*3;if(ids.has(b[q])||!(b[q+1]>>4)||!(b[q+1]&15)||b[q+1]>>4>4||(b[q+1]&15)>4||b[q+2]>3)fail("Invalid JPEG component");ids.add(b[q]);}}
  else if(marker>=192&&marker<=207&&![196,204].includes(marker))fail("Unsupported JPEG frame type");
  else if(marker===219){let q=start;while(q<end){const t=b[q++],n=(t>>4)===0?64:(t>>4)===1?128:0;if(!n||(t&15)>3||q+n>end)fail("Invalid JPEG quantization table");q+=n}if(q!==end)fail("Invalid JPEG quantization table");sawDQT=true;}
  else if(marker===196){let q=start;while(q<end){if(q+17>end)fail("Invalid JPEG Huffman table");const t=b[q++];if((t>>4)>1||(t&15)>3)fail("Invalid JPEG Huffman class");let n=0;for(let j=0;j<16;j++)n+=b[q+j];q+=16;if(n<1||n>256||q+n>end)fail("Invalid JPEG Huffman length");q+=n;}sawDHT=true;}
  else if(marker===218){if(!dim||!sawDQT||!sawDHT||len<8)fail("JPEG scan missing frame or tables");const n=b[start];if(n<1||n>components||len!==6+2*n)fail("Invalid JPEG scan components");if(sofType!==194&&(b[end-3]!==0||b[end-2]!==63||b[end-1]!==0))fail("Invalid baseline JPEG scan");sawScan=true;scan=true;if(end>=b.length-2)fail("Empty JPEG scan");}
  else if(marker===204)fail("Unsupported arithmetic JPEG");
  p=end;
 }
 if(!ended)fail("Incomplete JPEG raster");return {dim,end:p};
}
function validText(b){let s;try{s=new TextDecoder("utf-8",{fatal:true}).decode(b)}catch{fail("Text must be valid UTF-8")}
 if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s))fail("Unsupported text control characters");return s}
function pdf(b){
 // Restricted, passive documents only; object streams/encryption could conceal active content.
 const s=new TextDecoder("latin1").decode(b);if(!/^%PDF-1\.[0-7](?:\r?\n|\r)/.test(s)||!/(?:\r?\n|\r)%%EOF[\r\n\t ]*$/.test(s)||!(/\bstartxref\s+\d+\s+%%EOF/.test(s)))fail("Invalid PDF document framing");
 const decoded=s.replace(/#([0-9a-fA-F]{2})/g,(_,h)=>String.fromCharCode(parseInt(h,16)));
 if(/\/(?:JavaScript|JS|Launch|RichMedia|OpenAction|AA|EmbeddedFile|EmbeddedFiles|XFA|SubmitForm|ImportData|GoToR|ObjStm|Encrypt|AcroForm|Filespec|XRef|Annot|URI|Action|Movie|Sound|Rendition|GoToE|3D|Screen)\b/i.test(decoded))fail("Active, encrypted or opaque PDF content not supported");
 // Restrict to ordinary uncompressed object dictionaries, classic xref, no external file specs.
 if(!/\bxref[\r\n ]/.test(s)||!(/\btrailer\s*<</.test(s)))fail("Unsupported PDF structure");
}
export async function validateAttachment(file,bytes){
 if(!(bytes instanceof Uint8Array)||bytes.length!==file.size||bytes.length>FILE_MAX||await sha256(bytes)!==file.sha256)fail("Attachment size or SHA256 mismatch");
 if(file.mime==="image/png")return await png(bytes);
 if(file.mime==="image/jpeg"){
  const {dim,end}=jpeg(bytes);try{const decoded=decodeJPEG(bytes.subarray(0,end),{useTArray:true,formatAsRGBA:false,tolerantDecoding:false,maxResolutionInMP:PIXELS_MAX/1_000_000,maxMemoryUsageInMB:96});if(decoded.width!==dim.width||decoded.height!==dim.height||decoded.data.length!==dim.width*dim.height*3)fail("JPEG decoded raster mismatch");}catch(e){if(e instanceof APIError)throw e;fail("Invalid JPEG raster")};return dim;
 }
 if(file.mime==="application/pdf")pdf(bytes);else if(["text/plain","text/markdown","text/csv"].includes(file.mime))validText(bytes);else fail("Unsupported attachment type");
 return {};
}
