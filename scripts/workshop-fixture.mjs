import {fixtureWorkshopChat} from "./workshop-chat-fixture.mjs";
// Isolated fictional artwork and records. No external provider calls.
import {seedPipelineFixture} from "./pipeline-fixture.mjs";
import {localStore} from "../server/local-store.mjs";
import {AttachmentStore} from "../server/attachments.mjs";
import {actionSelectors} from "../server/store.mjs";
import {applyAction} from "../core/state.mjs";
import {sha256,CHUNK_BYTES} from "../core/attachment-validation.mjs";
import {pathToFileURL} from "node:url";
import path from "node:path";
import jpeg from "jpeg-js";
export function sampleImage(n=0){
 const width=640,height=360,data=Buffer.alloc(width*height*4);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){let i=(y*width+x)*4;let panel=x>46&&x<width-46&&y>44&&y<height-44,card=panel&&y>96&&y<300&&x>78&&x<width-78&&(n===0||x<width/2-8||x>width/2+8);data[i]=card ? 46+n*17 : panel?26:15;data[i+1]=card ? 83+n*10:panel?42:24;data[i+2]=card ? 102+n*18:panel?55:36;data[i+3]=255;if(panel&&y>=60&&y<72&&x>=78&&x<300){data[i]=160;data[i+1]=190;data[i+2]=212}if(card&&y%40<4&&x>105&&x<width-105){data[i]+=25;data[i+1]+=25;data[i+2]+=25}}
 return new Uint8Array(jpeg.encode({data,width,height},85).data)
}
export async function seedWorkshopFixture(file){
 const prior=await seedPipelineFixture(file),store=localStore(file+".sqlite"),a=new AttachmentStore(store.db);
 const act=async(type,payload)=>{const action={type,payload},before=await store.readMutation(actionSelectors(action)),next=applyAction(before,{...action,revision:before.revision});if(next!==before&&!await store.commit(before,next))throw Error("Fixture conflict");return next};
 await act("project.create",{name:"Workshop Fixture",description:"Fictional design workshop",objective:"Verify private visual review",identity:{provider:"local",externalId:"fictional-workshop"},sourceUrl:""});
 const projectId=(await store.readSnapshot()).projects.find(p=>p.name==="Workshop Fixture").id;
 async function upload(key,scope,files){const manifest=await Promise.all(files.map(async f=>({name:f.name,mime:f.mime,size:f.bytes.length,sha256:await sha256(f.bytes)})));const set=await a.prepare({key,scope,files:manifest});for(let n=0;n<set.files.length;n++){const f=set.files[n],b=files[n].bytes;for(let i=0;i<f.chunks;i++)await a.chunk({setId:set.id,fileId:f.id,index:i,base64:Buffer.from(b.subarray(i*CHUNK_BYTES,(i+1)*CHUNK_BYTES)).toString("base64")});await a.finish({setId:set.id,fileId:f.id})}return (await a.seal({setId:set.id,digest:set.digest})).files}
 const draftId="fictional-art-direction",images=await upload("fictional-options",{projectId,kind:"review",sourceId:draftId},[0,1,2].map(n=>({name:"Fictional Concept "+(n+1)+".jpg",mime:"image/jpeg",bytes:n===0?Buffer.concat([Buffer.from(sampleImage(n)),Buffer.alloc(4096),Buffer.alloc(64,255)]):sampleImage(n)})));
 await act("review.workshop_save",{projectId,draftId,draftRevision:0,title:"Fictional Visual Workshop",description:"Choose a direction independently of optional grades.",options:images.map((f,n)=>({label:["Calm Layout","Balanced Layout","Focused Layout"][n],description:"Synthetic preview "+(n+1),artifactId:f.id})),artifactIds:[]});
 await act("review.workshop_publish",{id:"workshop:"+draftId,draftRevision:1});
 const requestFiles=await upload("fictional-request-files",{projectId,kind:"request",sourceId:"workbench:fictional-request"},[{name:"Fictional Screenshot.jpg",mime:"image/jpeg",bytes:sampleImage(1)}]);
 await act("intake.request",{projectId,channel:"workbench",sourceId:"fictional-request",text:"Review fictional screenshot",artifactIds:requestFiles.map(f=>f.id)});
 store.db.close();await fixtureWorkshopChat(file,projectId,"workshop:"+draftId);return {...prior,projectId,reviewId:"workshop:"+draftId};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){if(!process.argv[2])throw Error("Specify new fictional fixture path");await seedWorkshopFixture(path.resolve(process.argv[2]));console.log("Fictional workshop fixture written; zero external executions.")}
