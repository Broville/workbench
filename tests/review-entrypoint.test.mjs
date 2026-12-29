import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
test("owner manual review entrypoints removed; workshops and agent review path retained",()=>{
 const web=readFileSync(new URL("../web/app.js",import.meta.url),"utf8"),native=readFileSync(new URL("../mac/Sources/Views.swift",import.meta.url),"utf8"),report=readFileSync(new URL("../core/report.mjs",import.meta.url),"utf8");
 assert.doesNotMatch(web,/New Review|Add Review|function reviewDialog/);assert.doesNotMatch(native,/showReview|ReviewCreate/);assert.match(web,/New Workshop/);assert.match(native,/showWorkshop/);assert.match(report,/review.request/);assert.match(report,/review.workshop/);
});
