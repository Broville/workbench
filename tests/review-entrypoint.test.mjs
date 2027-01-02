import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
test("owner manual review and standalone Workshop entrypoints removed; actual agent visual review path retained",()=>{
 const web=readFileSync(new URL("../web/app.js",import.meta.url),"utf8"),native=readFileSync(new URL("../mac/Sources/Views.swift",import.meta.url),"utf8"),report=readFileSync(new URL("../core/report.mjs",import.meta.url),"utf8");
 assert.doesNotMatch(web,/New Review|Add Review|function reviewDialog/);assert.doesNotMatch(native,/showReview|ReviewCreate/);assert.doesNotMatch(web,/New Workshop|function workshopStartDialog|function openCapture/);assert.doesNotMatch(native,/showWorkshop|New Workshop/);assert.match(web,/Request Issue/);assert.match(native,/Request Issue/);assert.match(web,/review.workshop_decide/);assert.match(report,/review.request/);assert.match(report,/review.workshop/);
});
