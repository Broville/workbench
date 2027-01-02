import {workspaceView} from './workspace-view.mjs';
import {ownerReceiptPath,lookupApprovalReceipt,validateCompactApproval,receiptForAction} from './owner-receipts.mjs';
import {createConfiguredCoordinationReader,githubConnectionPath,githubConnectionRoute} from './github-connection.mjs';
import {connectionEnvironment} from './github-connection-key.mjs';
import {isRestResource,restResource} from './rest-resources.mjs';
import {createLocalHumanAuth} from './local-human-auth.mjs';
import {isRestManagement,restManagement,restEnabled} from './rest-identity.mjs';
import {reviewHistoryDetail} from "../core/review-history.mjs";
import {reviewIdentifiers} from "./review-ids.mjs";
import http from "node:http";
import { mkdir,readFile,writeFile,stat,chmod } from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {applyAction,emptyState,demoState,APIError} from "../core/state.mjs";
import {localStore} from "./local-store.mjs";
import {actionSelectors} from "./store.mjs";
import {AttachmentStore,attachmentRoute} from "./attachments.mjs";
import {guardedAction,actionGuards} from "../core/action-preconditions.mjs";
import {presentState} from "../core/status.mjs";
import {workshopLiveRoute,requireWorkshopMode,workshopProviderProjection} from "../core/workshop-live.mjs";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const args=process.argv.slice(2);
const opt=(key,fallback)=>args.includes(key)?args[args.indexOf(key)+1]:fallback;
const port=Number(opt("--port",process.env.WORKBENCH_PORT||"8765"));
const data=path.resolve(opt("--data",process.env.WORKBENCH_DATA||path.join(root,"private","state.json")));
if(!Number.isInteger(port)||port<1||port>65535)throw Error("Invalid port");
process.umask(0o077);
await mkdir(path.dirname(data),{recursive:true,mode:0o700});
let legacyRaw;
try{legacyRaw=await readFile(data,"utf8");}
catch(e){if(e.code!=="ENOENT")throw e;
  // Existing v2 database without its retained v1 file is not a new empty instance.
  try{await stat(data+".sqlite");throw Error("Retained legacy file missing");}catch(err){if(err.code!=="ENOENT")throw err;}
  legacyRaw=JSON.stringify(args.includes("--demo")?demoState():emptyState(),null,2)+"\n";
  await writeFile(data,legacyRaw,{mode:0o600,flag:"wx"});
}
const store=localStore(data+".sqlite",JSON.parse(legacyRaw));
await chmod(data+".sqlite",0o600);
await store.migrate();
const verifyLegacy=async()=>{if(await readFile(data,"utf8")!==legacyRaw)throw new APIError("Legacy file changed; stop old writers and reconcile",503);};
const localAuth=createLocalHumanAuth();
const connectionEnv=await connectionEnvironment(process.env);
const coordinationReader=createConfiguredCoordinationReader({db:store.db,env:connectionEnv});
let chain=Promise.resolve();
const headers={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","Content-Security-Policy":"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"};
function respond(res,status,body,contentType="application/json; charset=utf-8",extraHeaders={}){
  res.writeHead(status,{...headers,"Content-Type":contentType,...extraHeaders});res.end(typeof body==="string"||Buffer.isBuffer(body)?body:JSON.stringify(body));
}
async function readJSON(req){
  if(!(req.headers["content-type"]||"").startsWith("application/json"))throw new APIError("Expected application/json",415);
  let size=0,parts=[];for await(const part of req){size+=part.length;if(size>65536)throw new APIError("Request too large",413);parts.push(part);}
  try{return JSON.parse(Buffer.concat(parts).toString("utf8"));}catch{throw new APIError("Invalid JSON");}
}
const mime={".html":"text/html; charset=utf-8",".css":"text/css; charset=utf-8",".js":"text/javascript; charset=utf-8",".mjs":"text/javascript; charset=utf-8",".svg":"image/svg+xml",".png":"image/png",".jpg":"image/jpeg",".webp":"image/webp",".gif":"image/gif",".mp4":"video/mp4",".ico":"image/x-icon",".json":"application/json; charset=utf-8"};
const endpoint=http.createServer(async(req,res)=>{
  try{
    // Loopback server must never accept a browser's cross-origin mutation or DNS-rebinding host.
    const host=req.headers.host;
    if(!["127.0.0.1:"+port,"localhost:"+port].includes(host))return respond(res,403,{error:"Forbidden host"});
    const origin=req.headers.origin;
    if(origin&&!["http://127.0.0.1:"+port,"http://localhost:"+port].includes(origin))return respond(res,403,{error:"Forbidden origin"});
    const u=new URL(req.url,"http://127.0.0.1:"+port);
    if(localAuth&&await localAuth.route(req,res,u,respond))return;
    const human=localAuth?.human(req)??null;
    if(isRestManagement(u.pathname)||isRestResource(u.pathname)||githubConnectionPath(u.pathname)){
      await verifyLegacy();const rawHeaders=new Headers();for(const [k,v] of Object.entries(req.headers))if(typeof v==='string')rawHeaders.set(k,v);
      let body;if(req.method==='POST'){if(u.pathname==='/api/github-connection/begin-guided-page'){let size=0,parts=[];for await(const part of req){size+=part.length;if(size>128)throw new APIError('Invalid App setup form',413);parts.push(part)}body=Buffer.concat(parts)}else body=JSON.stringify(await readJSON(req));}
      if(body!==undefined)rawHeaders.delete('content-length');
      const request=new Request('http://'+host+u.pathname+u.search,{method:req.method,headers:rawHeaders,...body===undefined?{}:{body}});
      const r=githubConnectionPath(u.pathname)?await githubConnectionRoute(request,store.db,{env:connectionEnv,human}):await (isRestResource(u.pathname)?restResource:restManagement)(request,store.db,{enabled:restEnabled(process.env)&&!!localAuth&&(!isRestResource(u.pathname)||process.env.REST_MACHINE_ENABLED!=="0"),human,store,coordinationReader});res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()));return;
    }
    if(localAuth&&!human){
      if(u.pathname.startsWith('/api/'))return respond(res,401,{error:'Local sign-in required'});
      if(u.pathname==='/'){res.writeHead(303,{Location:'/login','Cache-Control':'no-store'});res.end();return}
      return respond(res,401,{error:'Local sign-in required'});
    }

    if(["/api/workshop/provider","/api/workshop/live","/api/workshop/live/cancel"].includes(u.pathname)){
      if(req.method==="POST"&&origin!=="http://"+host)return respond(res,403,{error:"Same-origin owner Live request required"});
      await verifyLegacy();const abort=new AbortController(),guardedStore={readMutation:async(...args)=>{await verifyLegacy();return store.readMutation(...args)},commit:async(...args)=>{await verifyLegacy();return store.commit(...args)}};
      res.on("close",()=>{if(!res.writableEnded)abort.abort()});const r=await workshopLiveRoute({pathname:u.pathname,method:req.method,store:guardedStore,env:process.env,readBody:()=>readJSON(req),signal:abort.signal});
      if(res.destroyed)return;res.writeHead(r.status,{...headers,...Object.fromEntries(r.headers)});const reader=r.body?.getReader();try{if(reader)for(;;){const chunk=await reader.read();if(chunk.done||res.destroyed)break;res.write(Buffer.from(chunk.value));}if(!res.destroyed)res.end();}finally{try{await reader?.cancel()}catch{}}return;
    }
    if(u.pathname.startsWith("/api/attachments/")){await verifyLegacy();const r=await attachmentRoute(new AttachmentStore(store.db),u,req.method,()=>readJSON(req));res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()));return;}
    if(/^\/api\/guides\/[a-zA-Z0-9._:-]+$/.test(u.pathname)&&req.method==="GET"){await verifyLegacy();return respond(res,200,await store.guideProject(u.pathname.slice(12),u.searchParams.get("archive")))}
    if(u.pathname.startsWith("/api/review-history/")&&req.method==="GET"){await verifyLegacy();const view=await reviewIdentifiers(store.db,presentState(await store.readWorkspace()));return respond(res,200,reviewHistoryDetail(view,decodeURIComponent(u.pathname.slice(20))));}
    if(u.pathname==="/api/v3/workspace"&&req.method==="GET"){await verifyLegacy();return respond(res,200,await workspaceView(store,u,{env:process.env,capabilities:{...localAuth?{githubConnectionAvailable:true}:{},...restEnabled(process.env)&&localAuth?{restAccess:{enabled:true,provider:"local"}}:{}}}));}
    if(u.pathname==="/api/state"&&req.method==="GET"){await verifyLegacy();const snapshot=await store.readWorkspace(),view=workshopProviderProjection({...presentState(snapshot),actionGuards:await actionGuards(snapshot),approvalReceiptVersion:3,...localAuth?{githubConnectionAvailable:true}:{},...restEnabled(process.env)&&localAuth?{restAccess:{enabled:true,provider:"local"}}:{}},process.env);return respond(res,200,await reviewIdentifiers(store.db,view));}
    if(u.pathname==="/api/v2/records"&&req.method==="GET"){await verifyLegacy();return respond(res,200,await store.page(u));}
    if(ownerReceiptPath(u.pathname)&&req.method==="GET"){await verifyLegacy();return respond(res,200,await lookupApprovalReceipt(store,u));}
    if(["/api/actions","/api/v2/actions","/api/v3/actions"].includes(u.pathname)&&req.method==="POST"){
      const action=await readJSON(req),legacy=u.pathname==="/api/actions",compact=u.pathname==="/api/v3/actions";requireWorkshopMode(action,process.env);if(compact)validateCompactApproval(action);
      const next=chain.then(async()=>{await verifyLegacy();const before=legacy&&!/^(guide|adapter)\./.test(action.type)?await store.readWorkspace():await store.readMutation(actionSelectors(action));const update=await guardedAction(before,action);
        let response=legacy?workshopProviderProjection({...presentState(update),actionGuards:await actionGuards(update),approvalReceiptVersion:3,...localAuth?{githubConnectionAvailable:true}:{},...restEnabled(process.env)&&localAuth?{restAccess:{enabled:true,provider:"local"}}:{}},process.env):{schemaVersion:2,revision:update.revision};
        if(update.revision!==before.revision&&!await store.commit(before,update))throw new APIError("Conflict",409);if(legacy&&/^(guide|adapter)\./.test(action.type)){const full=await store.readWorkspace();response=workshopProviderProjection({...presentState(full),actionGuards:await actionGuards(full),approvalReceiptVersion:3,...localAuth?{githubConnectionAvailable:true}:{},...restEnabled(process.env)&&localAuth?{restAccess:{enabled:true,provider:"local"}}:{}},process.env)};return legacy?await reviewIdentifiers(store.db,response):compact?await receiptForAction(update,action):response;});
      chain=next.catch(()=>{});return respond(res,200,await next);
    }
    if(u.pathname.startsWith("/api/"))return respond(res,404,{error:"Not found"});
    if(req.method!=="GET"&&req.method!=="HEAD")return respond(res,405,{error:"Method not allowed"});
    const file=path.resolve(root,"web","."+ (u.pathname==="/"?"/index.html":decodeURIComponent(u.pathname)));
    if(!file.startsWith(path.join(root,"web")+path.sep))return respond(res,403,{error:"Forbidden path"});
    try{const ext=path.extname(file);if(!mime[ext]||!(await stat(file)).isFile())throw Error();return respond(res,200,req.method==="HEAD"?"":await readFile(file),mime[ext],["/","/index.html","/github-connection.html"].includes(u.pathname)?{"Referrer-Policy":"same-origin",...u.pathname==="/github-connection.html"?{"Content-Security-Policy":headers["Content-Security-Policy"].replace("form-action 'self'","form-action 'self' https://github.com")}:{}}:{});}catch{return respond(res,404,{error:"Not found"});}
  }catch(e){return respond(res,e instanceof APIError?e.status:500,{error:e instanceof APIError?e.message:"Internal error",...(e.details||{})});}
});
endpoint.listen(port,"127.0.0.1",()=>console.log("Workbench listening at http://127.0.0.1:"+port+" (local only)"));
