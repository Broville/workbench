import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {SqlStore,validateLegacy} from "./store.mjs";
// D1-shaped SQLite port. A batch is all-or-nothing, even on an injected fault.
export class LocalDatabase {
 constructor(path){this.sqlite=new DatabaseSync(path);this.sqlite.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;"+readFileSync(new URL("./schema.sql",import.meta.url),"utf8"));}
 prepare(sql){
   const sqlite=this.sqlite;
   return {bind(...args){const s=()=>sqlite.prepare(sql);return {
     first:async()=>s().get(...args)??null,
     all:async()=>({results:s().all(...args)}),
     run:async()=>({meta:{changes:Number(s().run(...args).changes)}}),
     execute:()=>/^SELECT\b/i.test(sql.trim()) ? {results:s().all(...args)} : {meta:{changes:Number(s().run(...args).changes)}}
   }}};
 }
 async batch(statements){
   this.sqlite.exec("BEGIN IMMEDIATE");
   try{const out=statements.map(s=>s.execute());this.sqlite.exec("COMMIT");return out;}
   catch(e){this.sqlite.exec("ROLLBACK");throw e;}
 }
 seedLegacy(data){
   validateLegacy(data);
   const saved=this.sqlite.prepare("SELECT revision,state FROM workbench_state WHERE id=1").get();
   if(saved && (saved.revision!==data.revision || JSON.stringify(JSON.parse(saved.state))!==JSON.stringify(data)))throw Error("Legacy backup changed; reconcile before startup");
   this.sqlite.prepare("INSERT OR IGNORE INTO workbench_state VALUES(1,?,?)").run(data.revision,JSON.stringify(data));
 }
 close(){this.sqlite.close();}
}
export function localStore(path,legacy){const db=new LocalDatabase(path);if(legacy)db.seedLegacy(legacy);return new SqlStore(db);}
