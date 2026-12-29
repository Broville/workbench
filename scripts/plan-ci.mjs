#!/usr/bin/env node
// Pure local advice only. No runner invocation, network calls or project mutation.
import {planCI} from "../core/ci-policy.mjs";
let body="";for await(const chunk of process.stdin)body+=chunk;
try{const {policy,candidate}=JSON.parse(body);console.log(JSON.stringify(planCI(policy,candidate),null,2));}catch(e){console.error(e.message);process.exitCode=1}
