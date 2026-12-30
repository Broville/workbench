import {test} from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync,sign} from "node:crypto";
import {validateRelease,openEnvelope,validateApproval,checkMonotonic} from "../mac/native-release.mjs";
const source="a".repeat(40),candidate="b".repeat(40),tree="c".repeat(40),parents=["d".repeat(40),candidate];
const release={schema:1,version:"1.0.1",build:12,sourceCommit:source,pmReview:"ABC-1234",architecture:"arm64",minimumOS:"14.0.0",artifactURL:"https://github.com/Broville/workbench/releases/download/native-v1.0.1-12/Workbench-arm64.zip",sha256:"e".repeat(64),byteCount:1234,notes:"Synthetic"};
const key=generateKeyPairSync("ed25519"),raw=key.publicKey.export({format:"der",type:"spki"}).subarray(-32).toString("base64");
const envelope=r=>{let payload=Buffer.from(JSON.stringify(r));return {payload:payload.toString("base64"),signature:sign(null,payload,key.privateKey).toString("base64")};};
const prUrl="https://github.com/Broville/workbench/pull/99";
const receipt={review:{status:"approved",candidate,revision:1,displayId:"ABC-1234",source:{repositoryId:"1515459893",prUrl},decision:{authority:"authenticated-instance-owner",outcome:"approved",mergeAuthorized:true,candidate,revision:1}},release:{merge:{repositoryId:"1515459893",prUrl,candidate,candidateTree:tree,mainTree:tree,mainSha:source,mergeSha:source,parents},qualification:{status:"passed",mainSha:source,mainTree:tree,evidenceUrl:"https://github.com/Broville/workbench/actions/runs/123"}}};
test("authenticated standalone native release envelope rejects tampering, external origin, invalid identity and unsupported architecture",()=>{
  assert.deepEqual(openEnvelope(envelope(release),raw),release);
  assert.throws(()=>openEnvelope({...envelope(release),payload:Buffer.from(JSON.stringify({...release,build:13})).toString("base64")},raw),/signature/);
  assert.throws(()=>openEnvelope(envelope(release),Buffer.alloc(32,1).toString("base64")),/signature/);
  assert.throws(()=>validateRelease({...release,artifactURL:"https://example.com/app.zip"}),/official/);
  assert.throws(()=>validateRelease({...release,architecture:"other"}),/Invalid/);
  assert.throws(()=>validateRelease({...release,byteCount:256*1024*1024+1}),/Invalid/);
});
test("native release preparation demands exact approved merged tree, source and qualified evidence",()=>{
  assert.equal(validateApproval(receipt,source,tree,parents),"ABC-1234");
  for(const alter of [
    r=>r.review.decision.authority="untrusted",
    r=>r.review.decision.revision=2,
    r=>r.review.decision.mergeAuthorized=false,
    r=>r.release.merge.mainTree="f".repeat(40),
    r=>r.release.merge.parents=[source,candidate],
    r=>r.release.qualification.status="pending",
    r=>r.release.qualification.mainSha=candidate
  ]){let r=structuredClone(receipt);alter(r);assert.throws(()=>validateApproval(r,source,tree,parents));}
});
test("native build monotonicity is independent of Site and semver and forbids same build",()=>{
  assert.doesNotThrow(()=>checkMonotonic({build:11},12));
  assert.throws(()=>checkMonotonic({build:12},12),/monotonically/);
  assert.throws(()=>checkMonotonic({build:12},11),/monotonically/);
});
