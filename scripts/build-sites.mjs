import {build} from "esbuild";
import {readFile,readdir,mkdir,writeFile,cp} from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
const root=process.cwd(),out=path.join(root,"dist");
const manifest=JSON.parse(await readFile(".openai/hosting.json","utf8"));
const conf=JSON.parse(await readFile(".openai/workbench-site.json","utf8"));
assert.ok(manifest.project_id&&manifest.d1==="DB"&&manifest.capabilities?.includes("mcp")&&!manifest.static);
assert.match(conf.sourceCommit,/^[a-f0-9]{40}$/);assert.match(conf.ownerEmail,/^[^\s@]+@[^\s@]+$/);
if(conf.canary){assert.equal(conf.canary.mode,"disposable");assert.equal(conf.canary.siteProjectId,manifest.project_id);assert.ok(Array.isArray(conf.canary.initialProjectIds));}
const media={".html":"text/html; charset=utf-8",".css":"text/css; charset=utf-8",".js":"text/javascript; charset=utf-8",".mjs":"text/javascript; charset=utf-8",".svg":"image/svg+xml",".png":"image/png",".jpg":"image/jpeg",".webp":"image/webp",".json":"application/json; charset=utf-8"};
const assets={};
async function walk(dir){for(const e of await readdir(dir,{withFileTypes:true})){const file=path.join(dir,e.name);if(e.isDirectory())await walk(file);else if(media[path.extname(e.name)]){let b=await readFile(file);const route="/"+path.relative("web",file).split(path.sep).join("/");
 if(route==="/index.html")b=Buffer.from(b.toString("utf8").replace("<body>",conf.canary?"<body data-hosted-site data-canary>":"<body data-hosted-site>"));
 assets[route]={mime:media[path.extname(file)],base64:b.toString("base64")}}}}
await walk("web");
for(const [source,route] of [["deploy/sites/agent-access.html","/site-agent-access.html"],["deploy/sites/agent-access.js","/site-agent-access.js"]])assets[route]={mime:media[path.extname(source)],base64:(await readFile(source)).toString("base64")};
assert.ok(assets["/index.html"]&&assets["/app.js"]&&assets["/field-guide/index.html"]);
await mkdir(path.join(out,"server"),{recursive:true});await mkdir(path.join(out,".openai"),{recursive:true});await mkdir(path.join(out,"drizzle"),{recursive:true});
const code=`import {createSiteWorker} from "./deploy/sites/site-worker.mjs";
const data=${JSON.stringify(assets)};
const assets={async fetch(request){const path=new URL(request.url).pathname,asset=data[path==="/"?"/index.html":path];if(!asset)return new Response("Not found",{status:404});return new Response(request.method==="HEAD"?null:Uint8Array.from(atob(asset.base64),c=>c.charCodeAt(0)),{headers:{"Content-Type":asset.mime}})}};
export default createSiteWorker({ownerEmail:${JSON.stringify(conf.ownerEmail)},sourceCommit:${JSON.stringify(conf.sourceCommit)},canary:${JSON.stringify(conf.canary??null)},maintenanceRecovery:${JSON.stringify(conf.maintenanceRecovery??null)},assets});`;
await build({stdin:{contents:code,resolveDir:root,sourcefile:"site-entry.mjs"},outfile:path.join(out,"server/index.js"),bundle:true,platform:"browser",format:"esm",target:"es2022",legalComments:"inline",minify:false});
await cp(".openai/hosting.json",path.join(out,".openai/hosting.json"));
await cp("drizzle",path.join(out,"drizzle"),{recursive:true});
console.log("Built actual Workbench Worker with",Object.keys(assets).length,"owned web assets and schema-only D1 migration.");
