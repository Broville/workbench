import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createHash,webcrypto} from "node:crypto";
const source=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
test("PM links stay in app except exact GitHub issue/PR or explicit testing destinations",async()=>{
 const {pmLinkKind,evidenceBinding}=await import("../web/pm-evidence.mjs");
 const app="https://qa.example.test/canary",guide="https://qa.example.test/guide",origin="https://owner.example.test";
 assert.equal(pmLinkKind("https://github.com/Broville/workbench/issues/1"),"external");
 assert.equal(pmLinkKind("https://github.com/Broville/workbench/pull/2"),"external");
 assert.equal(pmLinkKind("https://github.com/Broville/workbench/actions/runs/1"),"evidence");
 assert.equal(pmLinkKind("https://github.com.evil.test/Broville/workbench/pull/2"),"evidence");
 assert.equal(pmLinkKind(app,[app,guide]),"external");
 assert.equal(pmLinkKind(guide,[app,guide]),"external");
 assert.equal(pmLinkKind(app), "evidence");
 assert.equal(pmLinkKind("javascript:alert(1)"),null);
 assert.equal(pmLinkKind("https://user:secret@example.test/a"),null);
 const b={id:"opaque-id",verified:true};
 assert.equal(evidenceBinding(origin+"/api/attachments/files/opaque-id",origin,[b]),b);
 assert.equal(evidenceBinding("https://other.example.test/api/attachments/files/opaque-id",origin,[b]),null);
 assert.equal(evidenceBinding(origin+"/api/attachments/files/unbound",origin,[b]),null);
 assert.equal(evidenceBinding(origin+"/api/attachments/files/opaque-id",origin,[{...b,verified:false}]),null);
});
test("sealed text, Markdown and CSV decode as literal text and fail closed on invalid bytes; PDFs honest fallback",async()=>{
 const {attachmentPreviewKind,decodeVerifiedEvidence}=await import("../web/pm-evidence.mjs");
 const text="<script>alert(1)</script>\n# Markdown\n=HYPERLINK(\"https://example.test\")";
 const bytes=new TextEncoder().encode(text),hash=createHash("sha256").update(bytes).digest("hex");
 for(const mime of ["text/plain","text/markdown","text/csv"]){
  const b={verified:true,mime,size:bytes.length,sha256:hash};
  assert.equal(attachmentPreviewKind(mime),"text");
  assert.equal(await decodeVerifiedEvidence(b,bytes,webcrypto.subtle),text);
  await assert.rejects(()=>decodeVerifiedEvidence({...b,sha256:"0".repeat(64)},bytes,webcrypto.subtle),/integrity/i);
  await assert.rejects(()=>decodeVerifiedEvidence({...b,verified:false},bytes,webcrypto.subtle),/integrity/i);
 }
 assert.equal(attachmentPreviewKind("image/png"),"image");
 assert.equal(attachmentPreviewKind("application/pdf"),"metadata");
 assert.equal(attachmentPreviewKind("text/html"),"metadata");
});
test("real web and native PM surfaces bind in-app evidence viewer without generic external redirect",()=>{
 const web=source("web/app.js"),native=source("mac/Sources/StructuredReview.swift"),attachments=source("mac/Sources/Attachments.swift");
 const pm=web.slice(web.indexOf("function pmDetail("),web.indexOf("function questionDetail("));
 assert.match(pm,/pmEvidenceLink\('Checks'/);
 assert.match(pm,/pmDestinationLink\('Open App \/ Staging'/);
 assert.match(web,/decodeVerifiedEvidence\(/);
 assert.match(web,/class:'evidence-reference-dialog'/);
 assert.match(native,/PMEvidenceLink\(m:m,title:"Policy Evidence"/);
 assert.match(native,/PMEvidenceLink\(m:m,title:"Task Evidence"/);
 assert.match(attachments,/nativeEvidenceText/);
 assert.match(attachments,/Text\(verbatim:/);
});
