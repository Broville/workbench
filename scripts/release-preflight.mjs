// Read-only provenance preparation. Never invokes the Sites publisher, fetches
// credentials, requests permissions, pushes, or deploys. The caller must verify
// provider/owner context independently and retain the official tool's decision.
import {execFileSync} from "node:child_process";
import {readFileSync,lstatSync,realpathSync} from "node:fs";
import {createHash} from "node:crypto";
import path from "node:path";
import {pathToFileURL} from "node:url";
const fail=m=>{throw Error(m)};
const sha=x=>typeof x==="string"&&/^[0-9a-f]{40}$/.test(x);
const git=(dir,...args)=>execFileSync("git",["-C",dir,...args],{encoding:"utf8",maxBuffer:8*1024*1024}).trimEnd();
const json=x=>JSON.parse(x);
const entries=(dir,ref)=>git(dir,"ls-tree","-rz",ref).split("\0").filter(Boolean).map(x=>{const [info,name]=x.split("\t");const [mode,type,blob]=info.split(" ");if(type!=="blob"||!/^100(644|755)$/.test(mode)||!name||name.includes("\n")||name.startsWith("/")||name.split("/").includes(".."))fail("Unsupported canonical path");return {mode,blob,name};});
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
export function prepareRelease({canonicalCheckout,siteCheckout,review,canonical,siteOpening}){
 const src=realpathSync(canonicalCheckout),dst=realpathSync(siteCheckout),plan=review?.releasePlan,target=plan?.site;
 if(src===dst||review?.status!=="approved"||!Array.isArray(review.checks)||!review.checks.length||review.checks.some(c=>c.required&&c.status!=="passed")||review?.decision?.outcome!=="approved"||review.decision.authority!=="authenticated-instance-owner"||review.decision.mergeAuthorized!==true||JSON.stringify(review.decision.releasePlan)!==JSON.stringify(plan)||review.decision.revision!==review.revision||review.decision.candidate!==review.candidate||!sha(review.candidate)||!sha(plan?.candidateTree)||plan?.policy!=="current-main-after-pm")fail("Exact approved review and separate release plan required");
 if(canonical?.repositoryId!==review.source?.repositoryId||canonical?.prUrl!==review.source?.prUrl||canonical.candidate!==review.candidate||canonical.tree!==plan.candidateTree||!sha(canonical.mainSha)||canonical.mergeSha!==canonical.mainSha||git(src,"rev-parse","HEAD")!==canonical.mainSha||git(src,"rev-parse","HEAD^{tree}")!==canonical.tree||git(src,"show","-s","--format=%P","HEAD").split(" ")[1]!==review.candidate||git(src,"show","-s","--format=%P","HEAD").split(" ").length!==2)fail("Actual checked merged main differs from approved candidate/tree");
 if(siteOpening?.project_id!==target?.projectId||realpathSync(siteOpening.checkout_path)!==dst||siteOpening.commit_sha!==target.priorSiteSourceSha||git(dst,"rev-parse","HEAD")!==target.priorSiteSourceSha||target.priorSiteSourceSha===canonical.mainSha)fail("Private opening prerequisite is not the actual canonical release target");
 const manifest=json(readFileSync(path.join(dst,".openai/hosting.json"),"utf8"));if(manifest.project_id!==target.projectId)fail("Hosted target changed");
 const conf=json(readFileSync(path.join(dst,".openai/workbench-site.json"),"utf8")),prior=json(git(dst,"show","HEAD:.openai/workbench-site.json"));
 if(conf.sourceCommit!==canonical.mainSha||prior.sourceCommit!==target.priorCanonicalSha)fail("Canonical provenance manifest or rollback mismatch");
 const omit=o=>Object.fromEntries(Object.entries(o).filter(([k])=>k!=="sourceCommit"));
 if(JSON.stringify(omit(conf))!==JSON.stringify(omit(prior))||git(dst,"show","HEAD:.openai/hosting.json")!==readFileSync(path.join(dst,".openai/hosting.json"),"utf8").trimEnd())fail("Private Site configuration changed");
 const paths=entries(src,canonical.mainSha),names=new Set(paths.map(x=>x.name)),priorNames=entries(src,target.priorCanonicalSha).map(x=>x.name),allowed=new Set([...names,...priorNames,".openai/workbench-site.json"]);
 for(const f of paths){
  const actual=path.join(dst,f.name),stat=lstatSync(actual);
  if(realpathSync(actual)!==actual||!stat.isFile()||git(dst,"hash-object","--no-filters",actual)!==f.blob||Boolean(stat.mode&0o111)!==(f.mode==="100755"))fail("Staged canonical bytes or file mode differ: "+f.name);
 }
 for(const f of priorNames.filter(x=>!names.has(x))){try{lstatSync(path.join(dst,f));fail("Deleted canonical path still present: "+f)}catch(e){if(e.code!=="ENOENT")throw e}}
 for(const line of git(dst,"status","--porcelain=v1","--untracked-files=all","-z").split("\0").filter(Boolean)){if(line[0]==="R"||line[1]==="R"||line[0]==="C"||line[1]==="C"||!allowed.has(line.slice(3)))fail("Unexpected private checkout change");}
 return {kind:"release-preflight-evidence",executionPermit:false,review:{id:review.id,revision:review.revision,approvedAt:review.decision.createdAt,candidate:review.candidate},canonical:{...canonical,trackedFiles:paths.length,trackedBytesDigest:hash(JSON.stringify(paths))},siteOpening:{project_id:target.projectId,checkout_path:dst,commit_sha:target.priorSiteSourceSha},rollback:{canonicalSha:target.priorCanonicalSha,versionId:target.priorVersionId,aclRevision:target.aclRevision},targetOrigin:target.origin,privateOverlayPreserved:true,platformAuthorization:"not established by this manifest",newSiteSourceSha:null,archiveDigest:null,deploymentId:null};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{const f=process.argv[2];if(!f||process.argv.length!==3)fail("Usage: node scripts/release-preflight.mjs <private-input.json>");console.log(JSON.stringify(prepareRelease(json(readFileSync(f,"utf8"))),null,2));}catch(e){console.error(e.message);process.exitCode=1;}
}
