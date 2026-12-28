// Read-only client: separate service identity, no owner token, no mutation.
const endpoint=new URL(process.env.WORKBENCH_DECISION_URL||"");
if(endpoint.protocol!=="https:"||endpoint.username||endpoint.password||endpoint.search||endpoint.hash||endpoint.pathname!=="/api/decisions")throw Error("Set WORKBENCH_DECISION_URL to the exact HTTPS /api/decisions URL");
const id=process.env.WORKBENCH_DECISION_CLIENT_ID,secret=process.env.WORKBENCH_DECISION_CLIENT_SECRET;
if(!id||!secret)throw Error("Configure decision-reader-only service credentials outside source");
const [after,afterId]=process.argv.slice(2);
if(after)endpoint.searchParams.set("after",after);
if(afterId)endpoint.searchParams.set("afterId",afterId);
endpoint.searchParams.set("limit","50");
const r=await fetch(endpoint,{method:"GET",redirect:"error",headers:{accept:"application/json","Cf-Access-Client-Id":id,"Cf-Access-Client-Secret":secret},signal:AbortSignal.timeout(10000)});
if(!r.ok)throw Error("Decision inbox unavailable (HTTP "+r.status+")");
const body=await r.json();if(!Array.isArray(body.decisions)||typeof body.hasMore!=="boolean")throw Error("Unexpected decision inbox response");
console.log(JSON.stringify(body));
