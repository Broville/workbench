import {readFile} from "node:fs/promises";
const [command,file]=process.argv.slice(2);
const base=new URL(process.env.WORKBENCH_URL||"http://127.0.0.1:8765");
if(base.protocol!=="https:"&&!(base.protocol==="http:"&&["127.0.0.1","localhost"].includes(base.hostname)))throw Error("HTTPS required outside loopback");
const headers={"accept":"application/json"};
if(process.env.WORKBENCH_TOKEN) headers.Authorization="Bearer "+process.env.WORKBENCH_TOKEN;
if(process.env.WORKBENCH_ACCESS_JWT) headers["Cf-Access-Token"]=process.env.WORKBENCH_ACCESS_JWT;
let route="/api/state",request={headers,redirect:"error"};
if(command==="action"){if(!file)throw Error("Usage: action <json-file>");route="/api/actions";request={...request,method:"POST",headers:{...headers,"content-type":"application/json"},body:await readFile(file,"utf8")};}
else if(command!=="state")throw Error("Usage: node scripts/workbench.mjs state | action <json-file>");
const response=await fetch(new URL(route,base),request);
if(!(response.headers.get("content-type")||"").startsWith("application/json"))throw Error("Expected authenticated API JSON response");
const body=await response.json();console.log(JSON.stringify(body,null,2));if(!response.ok)process.exitCode=1;
