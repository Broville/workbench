// Server-only Workshop provider: fixed official host, no external execution
// tools, no browser credential or implicit transmission of attachment bytes.
import {APIError} from './state.mjs';
import {beginLiveWorkshop,finishLiveWorkshop,cancelLiveWorkshop} from './workshop-chat.mjs';
const fail=(m,status=400)=>{throw new APIError(m,status)};
const ENDPOINT='https://ollama.com/api/chat',MAX_OUTPUT=4000,MAX_STREAM=256*1024,TIMEOUT=90000;
const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const json=(x,status=200)=>new Response(JSON.stringify(x),{status,headers});
const codex={available:false,reason:'No registered eligible Codex app-server/sign-in integration exists on this Workbench host. Managed Site identity is not Codex authorization.'};
const activeControllers=new Map();
const validId=x=>typeof x==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,159}$/.test(x);
const modelName=x=>typeof x==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/.test(x)&&!x.includes('://');
const secret=x=>typeof x==='string'&&x.length>0&&x.length<=2048&&!/[\s\u0000-\u001f\u007f]/.test(x);
function configuration(env,disposable=false){
 if(disposable)return {status:{configured:false,provider:null,model:null,liveAvailable:false,reason:'Live providers are disabled in disposable Canary; Inbox is available for synthetic testing only.',codex,disposable:true}};
 const key=env?.WORKSHOP_OLLAMA_API_KEY,model=env?.WORKSHOP_OLLAMA_MODEL,configured=secret(key)&&modelName(model);
 return {status:{configured,provider:configured?'ollama':null,model:configured?model:null,liveAvailable:configured,reason:configured?'Ollama Cloud is configured for explicit Live responses; authentication is verified on the next requested response.':'No Workshop provider is configured. Use Inbox or configure a Workshop-only secret and model on an authorized host.',codex,disposable:false},...configured?{key,model}:{}};
}
export function workshopProviderStatus(env,disposable=false){return configuration(env,disposable).status;}
export function requireWorkshopMode(action,env,disposable=false){if(action?.type==='workshop.create'&&action.payload?.mode==='live'&&!configuration(env,disposable).status.configured)fail('Live Workshop provider is not configured or is disabled in this environment',409);}
export function workshopProviderProjection(view,env,disposable=false){const status=workshopProviderStatus(env,disposable);return {...view,workshopProvider:status,...view.workshopSessions?{workshopSessions:view.workshopSessions.map(w=>w.mode==='live'&&!status.configured&&w.available?{...w,responseStatus:'Live Provider Disconnected'}:w)}:{}};}
const exact=(p,fields)=>{if(!p||typeof p!=='object'||Array.isArray(p)||Object.keys(p).some(k=>!fields.includes(k))||fields.some(k=>p[k]===undefined))fail('Exact Live Workshop request required');};
function inputScope(p,kind){exact(p,kind==='cancel'?['projectId','sessionId','requestId']:['projectId','sessionId','expectedRevision','requestId','messageId']);if(!validId(p.projectId)||!validId(p.sessionId)||!validId(p.requestId)||kind!=='cancel'&&(!validId(p.messageId)||!Number.isSafeInteger(p.expectedRevision)||p.expectedRevision<0))fail('Invalid Live Workshop request identity');return p;}
const selectors=p=>[['projects',p.projectId],['workshopSessions',p.sessionId],['sessionWorkshop',JSON.stringify([p.sessionId,p.projectId])]];
async function update(store,input,fn){for(let n=0;n<3;n++){const current=await store.readMutation(selectors(input)),r=fn(current,new Date().toISOString());if(r.state===current||await store.commit(current,r.state))return r;}fail('Workshop changed during exact Live response; retry the same request identity',409);}
const finish=(store,p,claim,result)=>update(store,p,(s,now)=>finishLiveWorkshop(s,p,claim,now,result));
const event=(type,requestId,receipt,extra={})=>({type,requestId,...receipt?.sessionRevision!==undefined?{sessionRevision:receipt.sessionRevision}:{},...extra});
const enc=new TextEncoder(),line=x=>enc.encode(JSON.stringify(x)+'\n');
const streamHeaders={...headers,'Content-Type':'application/x-ndjson; charset=utf-8','X-Accel-Buffering':'no'};
function existingResponse(receipt,requestId){const r=receipt.response;return new Response(line(r?.status==='completed'?event('done',requestId,receipt,{messageId:r.messageId,duplicate:true}):event('error',requestId,receipt,{code:r?.status??'unavailable',message:r?.reason??'Live response unavailable; retry explicitly.',duplicate:true})),{headers:streamHeaders});}
class ProviderFailure extends Error {constructor(code,message){super(message);this.code=code;}}
const bad=(code,message)=>{throw new ProviderFailure(code,message)};
async function readProvider(response,model,signal,onDelta){
 if(!response.ok||!response.body){const code=response.status===401||response.status===403?'authentication':response.status===429?'rate_limit':'provider_unavailable';bad(code,code==='authentication'?'Ollama Cloud rejected the configured authorization.':code==='rate_limit'?'Ollama Cloud rate or usage limit reached. Retry explicitly when available.':'Ollama Cloud is unavailable. Retry explicitly.');}
 if(!(response.headers.get('content-type')||'').toLowerCase().includes('application/x-ndjson'))bad('invalid_stream','Ollama did not return its expected streaming response.');
 const reader=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let buffered='',bytes=0,output='',outputBytes=0,done=false,actualModel=null;
 const consume=raw=>{if(!raw.trim())return;let packet;try{packet=JSON.parse(raw)}catch{bad('invalid_stream','Ollama returned malformed stream data.');}
  if(done)bad('invalid_stream','Ollama returned content after completion.');if(!packet||typeof packet!=='object'||packet.error!==undefined||!modelName(packet.model)||!(packet.model===model||!model.includes(':')&&packet.model===model+':latest')||actualModel!==null&&packet.model!==actualModel||typeof packet.done!=='boolean'||!packet.message||packet.message.role!=='assistant'||typeof packet.message.content!=='string')bad('invalid_stream','Ollama returned an incomplete or unexpected chat response.');
  actualModel=packet.model;if(packet.message.tool_calls!==undefined&&(!Array.isArray(packet.message.tool_calls)||packet.message.tool_calls.length)||packet.message.images?.length)bad('unsupported_output','Live Workshop is text conversation only; provider tool or image output is not executed.');
  const chunk=packet.message.content;outputBytes+=enc.encode(chunk).length;if(outputBytes>MAX_OUTPUT)bad('response_limit','Live response exceeded the Workshop message limit; no partial response was retained.');output+=chunk;if(chunk)onDelta(chunk);
  if(packet.done){if(packet.done_reason&&packet.done_reason!=='stop')bad('incomplete_response','Ollama did not finish the response normally; retry explicitly.');done=true;}
 };
 try{for(;;){if(signal.aborted)throw new DOMException('Interrupted','AbortError');const r=await reader.read();if(r.done)break;bytes+=r.value.byteLength;if(bytes>MAX_STREAM)bad('response_limit','Ollama response exceeded the bounded stream limit.');buffered+=decoder.decode(r.value,{stream:true});let i;while((i=buffered.indexOf('\n'))>=0){consume(buffered.slice(0,i));buffered=buffered.slice(i+1);}}buffered+=decoder.decode();if(buffered.trim())consume(buffered);if(!done||!output.trim())bad('incomplete_response','Ollama ended before a complete text reply; no partial response was retained.');return {text:output,actualModel};}
 finally{try{await reader.cancel()}catch{}reader.releaseLock();}
}
async function liveStream(store,p,config,fetcher,signal){
 const r=await update(store,p,(s,now)=>beginLiveWorkshop(s,p,now,config.model));if(r.duplicate)return existingResponse(r.receipt,p.requestId);
 const claim=r.claim,abort=new AbortController();let stopped=false,timeout=false,interrupted=false;
 const onAbort=()=>{interrupted=true;abort.abort();};if(signal?.aborted)onAbort();else signal?.addEventListener('abort',onAbort,{once:true});
 activeControllers.set(claim.claimToken,abort);
 const timer=setTimeout(()=>{timeout=true;abort.abort()},TIMEOUT);
 const stream=new ReadableStream({start(controller){
  const emit=x=>{if(!stopped)try{controller.enqueue(line(x))}catch{stopped=true;onAbort();}};
  emit(event('started',p.requestId,r.receipt));
  (async()=>{try{
   if(abort.signal.aborted)throw new DOMException('Interrupted','AbortError');
   const response=await fetcher(ENDPOINT,{method:'POST',headers:{'Authorization':'Bearer '+config.key,'Content-Type':'application/json','Accept':'application/x-ndjson'},body:JSON.stringify({model:config.model,stream:true,messages:r.messages}),redirect:'error',signal:abort.signal});
   const {text,actualModel}=await readProvider(response,config.model,abort.signal,text=>emit(event('delta',p.requestId,null,{text})));
   if(abort.signal.aborted)throw new DOMException('Interrupted','AbortError');
   const result=await finish(store,p,claim,{status:'completed',text,actualModel});
   if(result.receipt.response?.status!=='completed'||result.receipt.response.requestId!==p.requestId||!result.receipt.response.messageId)emit(event('error',p.requestId,result.receipt,{code:'interrupted',message:'Live response no longer matched the exact active claim; no assistant message retained.'}));
   else emit(event('done',p.requestId,result.receipt,{messageId:result.receipt.response.messageId}));
  }catch(error){
   const code=timeout?'timeout':interrupted||abort.signal.aborted?'interrupted':error instanceof ProviderFailure?error.code:'provider_unavailable';
   const message=timeout?'Live response timed out; retry explicitly.':code==='interrupted'?'Live response interrupted; no partial assistant message retained.':error instanceof ProviderFailure?error.message:'Live provider response unavailable; retry explicitly.';
   let result;try{result=await finish(store,p,claim,{status:code==='interrupted'?'interrupted':'failed',reason:message})}catch{}emit(event('error',p.requestId,result?.receipt,{code,message}));
  }finally{clearTimeout(timer);activeControllers.delete(claim.claimToken);signal?.removeEventListener('abort',onAbort);if(!stopped)try{controller.close()}catch{}}})();
 },cancel(){stopped=true;onAbort();return finish(store,p,claim,{status:'interrupted',reason:'Owner disconnected from Live response; no partial assistant message retained.'}).catch(()=>{});}});
 return new Response(stream,{headers:streamHeaders});
}
// Existing adapter must authenticate owner and same-origin before calling this
// route. The normal generic reducer never accepts the internal response result.
export async function workshopLiveRoute({pathname,method,store,env,disposable=false,readBody,fetcher=globalThis.fetch,signal}){
 const config=configuration(env,disposable);
 if(pathname==='/api/workshop/provider'){if(method!=='GET')return json({error:'Method not allowed'},405);return json(config.status);}
 if(!['/api/workshop/live','/api/workshop/live/cancel'].includes(pathname))return null;
 if(method!=='POST')return json({error:'Method not allowed'},405);
 const cancel=pathname.endsWith('/cancel'),p=inputScope(await readBody(),cancel?'cancel':'live');
 if(cancel){const r=await update(store,p,(s,now)=>cancelLiveWorkshop(s,p,now));if(r.claimToken)activeControllers.get(r.claimToken)?.abort();return json(r.receipt);}
 if(!config.status.configured||disposable)fail('Live Workshop provider unavailable or disabled; Inbox and prior history remain available',409);
 if(activeControllers.size>=8)fail('Live provider request limit reached; retry explicitly',429);
 return liveStream(store,p,config,fetcher,signal);
}
