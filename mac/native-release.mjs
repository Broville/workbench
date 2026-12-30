// Prepare or seal an approved, existing Developer ID signed and notarized
// distribution artifact. This script has NO publishing or signing-key access.
import {createHash,createPublicKey,verify} from "node:crypto";
import {execFileSync} from "node:child_process";
import {readFileSync,writeFileSync,statSync,mkdirSync} from "node:fs";
import {resolve,join,basename} from "node:path";
import {fileURLToPath} from "node:url";
const root=fileURLToPath(new URL("../",import.meta.url));
const sha=s=>typeof s==="string"&&/^[a-f0-9]{40}$/.test(s);
const hex=(s,n)=>typeof s==="string"&&s.length===n&&/^[a-f0-9]+$/.test(s);
const version=s=>typeof s==="string"&&s.length<=30&&/^\d+\.\d+\.\d+$/.test(s);
function demand(ok,msg){if(!ok)throw new Error(msg);}
const git=(...args)=>execFileSync("git",["-C",root,...args],{encoding:"utf8"}).trim();
function run(bin,args){execFileSync(bin,args,{stdio:"ignore"});}
const hash=b=>createHash("sha256").update(b).digest("hex");
const envelopeKey=publicKey=>{const b=Buffer.from(publicKey,"base64");demand(b.length===32&&b.toString("base64")===publicKey,"Invalid pinned manifest key");return createPublicKey({key:Buffer.concat([Buffer.from("302a300506032b6570032100","hex"),b]),format:"der",type:"spki"});};
export function validateRelease(r){
  demand(r?.schema===1&&version(r.version)&&Number.isSafeInteger(r.build)&&r.build>0&&sha(r.sourceCommit)&&/^[A-Z]{3}-\d{4}$/.test(r.pmReview)&&["arm64","x86_64","universal"].includes(r.architecture)&&version(r.minimumOS)&&hex(r.sha256,64)&&Number.isSafeInteger(r.byteCount)&&r.byteCount>0&&r.byteCount<=256*1024*1024&&typeof r.notes==="string"&&r.notes.length<=12000,"Invalid native release payload");
  demand(r.artifactURL===`https://github.com/Broville/workbench/releases/download/native-v${r.version}-${r.build}/Workbench-${r.architecture}.zip`,"Artifact is not the exact official version/build asset");
  return r;
}
export function openEnvelope(envelope,publicKey){
  const data=Buffer.from(envelope.payload,"base64"),signature=Buffer.from(envelope.signature,"base64");
  demand(signature.length===64&&verify(null,data,envelopeKey(publicKey),signature),"Detached release manifest signature is invalid");
  return validateRelease(JSON.parse(data));
}
// The caller must independently acquire this authentic native PM/CI evidence.
// This verifies binding and consistency, not that an offline JSON creates authority.
export function validateApproval(receipt,canonical,tree,parents){
  const {review,release}=receipt;
  demand(review?.status==="approved"&&review.decision?.authority==="authenticated-instance-owner"&&review.decision.outcome==="approved"&&review.decision.mergeAuthorized===true&&review.decision.candidate===review.candidate&&review.decision.revision===review.revision&&/^[A-Z]{3}-\d{4}$/.test(review.displayId),"Exact authenticated owner PM receipt required");
  demand(sha(review.candidate)&&review.source?.repositoryId==="1515459893"&&/^https:\/\/github\.com\/Broville\/workbench\/pull\/\d+$/.test(review.source?.prUrl)&&release?.merge?.repositoryId==="1515459893"&&release.merge.prUrl===review.source.prUrl&&release.merge.candidate===review.candidate&&release.merge.candidateTree===tree&&release.merge.mainTree===tree&&release.merge.mainSha===canonical&&release.merge.mergeSha===canonical&&JSON.stringify(release.merge.parents)===JSON.stringify(parents)&&parents.length===2&&parents[1]===review.candidate,"Release is not the exact approved merged main candidate/tree");
  demand(release.qualification?.status==="passed"&&release.qualification.mainSha===canonical&&release.qualification.mainTree===tree&&/^https:\/\/github\.com\/Broville\/workbench\/actions\/runs\/\d+$/.test(release.qualification.evidenceUrl),"Qualified merged main evidence required");
  return review.displayId;
}
export function checkMonotonic(previous,currentBuild){
  demand(Number.isSafeInteger(currentBuild)&&currentBuild>0&&Number.isSafeInteger(previous.build)&&currentBuild>previous.build,"Native build must advance monotonically; never republish a build");
}
function prepare({app,receiptPath,previousPath,out,architecture,notesPath}){
  demand(process.platform==="darwin","macOS required to verify signing, notarization and architecture");
  const canonical=git("rev-parse","HEAD"),tree=git("rev-parse","HEAD^{tree}"),parents=git("show","-s","--format=%P","HEAD").split(" ");
  demand(git("remote","get-url","origin").replace(/\.git$/,"")==="https://github.com/Broville/workbench"&&git("rev-parse","refs/remotes/origin/main")===canonical,"Fresh official origin/main exact checkout required");
  demand(!git("status","--porcelain"),"Clean approved source checkout required");
  demand(git("ls-remote","--exit-code","origin","refs/heads/main").split(/\s+/)[0]===canonical,"Canonical main changed; requalify the exact new source before distribution");
  const pmReview=validateApproval(JSON.parse(readFileSync(receiptPath)),canonical,tree,parents);
  demand(basename(app)==="Workbench.app","Expected native Workbench.app bundle");
  const plist=JSON.parse(execFileSync("/usr/bin/plutil",["-convert","json","-o","-",join(app,"Contents/Info.plist")],{encoding:"utf8"}));
  const build=Number(plist.CFBundleVersion),publicKey=plist.WorkbenchNativeReleasePublicKey,team=plist.WorkbenchNativeReleaseTeamID;
  demand(plist.CFBundleIdentifier==="org.workbench.native"&&plist.WorkbenchNativeSourceCommit===canonical&&/^[A-Z0-9]{10}$/.test(team)&&version(plist.CFBundleShortVersionString)&&Number.isSafeInteger(build)&&String(build)===plist.CFBundleVersion&&["arm64","x86_64","universal"].includes(architecture),"Bundle identity/source/signing configuration mismatch");envelopeKey(publicKey);
  // First trusted release must have a separately verified previous build identity
  // (initial build 11 is NOT a signed distribution release). Require explicit
  // bootstrap evidence; no implicit reset from a missing prior manifest.
  let previous=JSON.parse(readFileSync(previousPath));
  if(previous.firstTrustedRelease===true){demand(previous.build===11&&previous.basis==="audited-ad-hoc-build-11","Only the scoped initial native bootstrap is supported");}
  else{previous=openEnvelope(previous,publicKey);}
  checkMonotonic(previous,build);
  const remoteBuilds=git("ls-remote","--tags","origin","refs/tags/native-v*").split("\n").map(line=>line.match(/refs\/tags\/native-v[0-9.]+-(\d+)(?:\^\{\})?$/)?.[1]).filter(Boolean).map(Number);
  demand(remoteBuilds.every(n=>Number.isSafeInteger(n)&&n<build),"Existing official native tag has this or a newer immutable build; never republish");
  run("/usr/bin/codesign",["--verify","--deep","--strict","-R",`anchor apple generic and identifier "org.workbench.native" and certificate leaf[subject.OU] = "${team}"`,app]);
  run("/usr/sbin/spctl",["--assess","--type","execute",app]);
  run("/usr/bin/xcrun",["stapler","validate",app]);
  for(const arch of architecture==="universal"?["arm64","x86_64"]:[architecture])run("/usr/bin/lipo",[join(app,"Contents/MacOS/Workbench"),"-verify_arch",arch]);
  mkdirSync(out,{recursive:false});
  const archive=join(out,`Workbench-${architecture}.zip`);
  run("/usr/bin/ditto",["-c","-k","--sequesterRsrc","--keepParent",app,archive]);
  const min=String(plist.LSMinimumSystemVersion).split(".");while(min.length<3)min.push("0");
  const r=validateRelease({schema:1,version:plist.CFBundleShortVersionString,build,sourceCommit:canonical,pmReview,architecture,minimumOS:min.join("."),artifactURL:`https://github.com/Broville/workbench/releases/download/native-v${plist.CFBundleShortVersionString}-${build}/Workbench-${architecture}.zip`,sha256:hash(readFileSync(archive)),byteCount:statSync(archive).size,notes:readFileSync(notesPath,"utf8")});
  writeFileSync(join(out,"manifest.payload.json"),JSON.stringify(r),{flag:"wx"});
  console.log("Prepared exact signed/notarized build "+build+"; no release or manifest published. Sign the exact payload with the approved offline manifest key.");
}
function seal(dir,signaturePath,publicKey){
  const payload=readFileSync(join(dir,"manifest.payload.json")),signature=readFileSync(signaturePath);
  const envelope={payload:payload.toString("base64"),signature:signature.toString("base64")};
  const r=openEnvelope(envelope,publicKey),archive=join(dir,`Workbench-${r.architecture}.zip`);
  demand(statSync(archive).size===r.byteCount&&hash(readFileSync(archive))===r.sha256,"Archive changed after preparation");
  writeFileSync(join(dir,"workbench-native.json"),JSON.stringify(envelope),{flag:"wx"});
  console.log("Sealed authenticated native manifest; no publication performed.");
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    const [mode,...a]=process.argv.slice(2);
    if(mode==="prepare"&&a.length===6)prepare({app:resolve(a[0]),receiptPath:resolve(a[1]),previousPath:resolve(a[2]),out:resolve(a[3]),architecture:a[4],notesPath:resolve(a[5])});
    else if(mode==="seal"&&a.length===3)seal(resolve(a[0]),resolve(a[1]),a[2]);
    else throw new Error("Usage: native-release.mjs prepare APP RECEIPT PREVIOUS OUT ARCH NOTES | seal OUT DETACHED_SIGNATURE PUBLIC_KEY");
  }catch(e){console.error(e.message);process.exitCode=1;}
}
