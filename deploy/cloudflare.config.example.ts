import {bindings,defineConfig} from "cf/config";
function required(key:string):string{
 const value=process.env[key];
 if(!value)throw new Error("Set "+key+" outside the public repository");
 return value;
}
export default defineConfig({
 worker:{
  name:required("WORKBENCH_WORKER_NAME"),
  entrypoint:"./server/worker.mjs",
  compatibilityDate:"2026-12-28",
  domains:[required("WORKBENCH_HOST")],
  workersDev:false,
  previewUrls:false,
  assets:{runWorkerFirst:true,notFoundHandling:"none"},
  env:{
   ASSETS:bindings.assets(),
   DB:bindings.d1({id:required("WORKBENCH_D1_ID")}),
   WORKBENCH_HOST:bindings.text(required("WORKBENCH_HOST")),
   ACCESS_ISSUER:bindings.text(required("ACCESS_ISSUER")),
   ACCESS_AUDIENCE:bindings.text(required("ACCESS_AUDIENCE")),
   OWNER_EMAIL:bindings.text(required("OWNER_EMAIL")),
   REPORT_AUDIENCE:bindings.text(process.env.REPORT_AUDIENCE||""),
   REPORTER_GRANTS:bindings.text(process.env.REPORTER_GRANTS||"[]"),
   DECISION_AUDIENCE:bindings.text(process.env.DECISION_AUDIENCE||""),
   DECISION_GRANTS:bindings.text(process.env.DECISION_GRANTS||"[]"),
   PAGES_REVIEW_ORIGIN:bindings.text(process.env.PAGES_REVIEW_ORIGIN||"")
  }
 }
});
