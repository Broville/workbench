import {APIError} from "./state.mjs";
const invalid=m=>{throw new APIError(m,400)};
const plain=(value,max,required=true)=>{if(typeof value!=="string"||value.length>max||required&&!value.trim()||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value))invalid("Invalid owner summary text");return value.trim()};
const lines=(v,n)=>{if(!Array.isArray(v)||v.length>n)invalid("Invalid owner summary steps or limitations");return v.map(s=>plain(s,700))};
export function ownerSummary(input,binding){
 if(input===undefined||input===null)return null;
 if(typeof input!=="object"||Array.isArray(input)||Object.keys(input).some(k=>!["summary","whatToTest","limitations"].includes(k)))invalid("Unsupported owner summary field");
 return {...binding,summary:plain(input.summary,1600),whatToTest:lines(input.whatToTest??[],20),limitations:lines(input.limitations??[],10)};
}
// No generation or reinterpretation: only extract explicitly authored
// Summary/What To Test/Limitations headings. Original body remains byte-for-byte.
export function explicitMarkdownSummary(body,binding){
 const sections={};let key=null,fence=null;
 for(const line of body.split(/\r?\n/)){
  const marker=line.match(/^\s*(`{3,}|~{3,})/);
  if(marker){if(!fence)fence=marker[1][0];else if(fence===marker[1][0])fence=null;continue}
  if(fence)continue;
  const heading=line.match(/^\s*#{1,6}\s+(.+?)\s*#*\s*$/);
  if(heading){key=({"summary":"summary","what to test":"whatToTest","limitations":"limitations"})[heading[1].toLowerCase()]||null;if(key)sections[key]=[];continue;}
  if(key&&line.trim())sections[key].push(line.trim().replace(/^[-*]\s+|^\d+\.\s+/,""));
 }
 if(!sections.summary?.length)return null;
 const summary=sections.summary.join("\n");
 if(summary.length>1600||[...(sections.whatToTest||[]),...(sections.limitations||[])].some(v=>v.length>700)||(sections.whatToTest?.length??0)>20||(sections.limitations?.length??0)>10)return null;
 return ownerSummary({summary,whatToTest:sections.whatToTest||[],limitations:sections.limitations||[]},binding);
}
export function draftSummary(body,input,revision){return input===undefined?explicitMarkdownSummary(body,{draftRevision:revision}):ownerSummary(input,{draftRevision:revision})}
