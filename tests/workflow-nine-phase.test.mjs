import test from 'node:test';
import assert from 'node:assert/strict';
import {applyAction,emptyState} from '../core/state.mjs';
const now='2027-01-01T00:00:00.000Z';
const actor=(prefix)=>{let n=0;return (s,type,payload)=>applyAction(s,{type,revision:s.revision,payload},{now,uuid:()=>prefix+'-'+(++n)})};
const make=(prefix,provider='local',externalId='shared-demo')=>{let act=actor(prefix),s=act(emptyState(),'project.create',{name:'Synthetic Project',sourceUrl:provider==='github'?'https://github.com/example/shared':'',identity:{provider,externalId}});return {s,act,p:s.projects[0].id}};
const approve=(act,s,i)=>act(s,'issue.approve',{projectId:i.projectId,issueId:i.id,draftRevision:i.draftRevision,title:i.title,body:i.body});
test('new registered team identity is stable, separately attributable and automation defaults independent',()=>{
 let a=make('team-a','github','1234'),b=make('team-b','github','1234');
 let x=a.s.projects[0],y=b.s.projects[0];assert.equal(x.workflowTeam.version,2);assert.ok(x.workflowTeam.id);assert.notEqual(x.workflowTeam.id,y.workflowTeam.id);
 assert.deepEqual([x.queueControl.autoImplementation,x.queueControl.autoOrder,x.queueControl.autoBatch],[true,true,true]);
 let s=a.act(a.s,'queue.settings',{projectId:a.p,queueRevision:0,autoImplementation:false,autoOrder:true,autoBatch:false});
 s=a.act(s,'project.update',{id:a.p,name:'Synthetic Renamed',description:'',objective:'',sourceUrl:x.sourceUrl});
 assert.deepEqual(s.projects[0].workflowTeam,x.workflowTeam);assert.deepEqual([s.projects[0].queueControl.autoImplementation,s.projects[0].queueControl.autoOrder,s.projects[0].queueControl.autoBatch],[false,true,false]);
});
test('agreement captures attributable Chat, Voice and retained Notes without creating issues, then explicit refinement creates one gated draft',()=>{
 let {s,act,p}=make('team-c','github','2345');
 const agree=(channel,sourceId,text)=>({projectId:p,channel,sourceId,text});
 const chat=agree('chat','chat-a','Agreed scoped improvement');s=act(s,'intake.agree',chat);
 assert.equal(s.issues.length,0);assert.equal(s.intakes[0].agreement.authority,'authenticated-instance-owner');assert.equal(s.intakes[0].agreement.status,'agreed');
 assert.equal(act(s,'intake.agree',chat),s);assert.throws(()=>act(s,'intake.agree',{...chat,text:'Changed scope'}),/changed|reused/i);
 s=act(s,'intake.agree',agree('voice','voice-a','Agreed voice direction'));
 s.captures.push({id:'note-a',projectId:p,text:'Agreed note',createdAt:now});s=act(s,'intake.agree',agree('capture','note-a','Agreed note'));
 assert.equal(s.issues.length,0);assert.equal(s.intakes.length,3);assert.throws(()=>act(s,'intake.agree',agree('capture','note-a','Wrong note')),/note/i);
 s=act(s,'intake.request',chat);assert.equal(s.issues.length,1);assert.equal(s.issues[0].status,'duplicate_pending');assert.equal(s.intakes[0].agreement.status,'refined');
 assert.equal(act(s,'intake.request',chat),s);assert.equal(s.projects[0].queueControl.activeIssueId,null);
});
test('selected legacy work retains its old contract; newly selected work carries stable team and prospective version',()=>{
 let {s,act,p}=make('team-d');s=act(s,'intake.request',{projectId:p,channel:'chat',sourceId:'first',text:'First scoped improvement'});s=approve(act,s,s.issues[0]);const first=s.issues[0];
 assert.equal(first.workflow.version,2);assert.equal(first.workflow.teamId,s.projects[0].workflowTeam.id);assert.equal(first.workflow.coordinationRequired,false);
 // A preupgrade active issue is deliberately missing any workflow version. An unrelated settings mutation must never retroactively stamp it.
 let old=structuredClone(s);delete old.issues[0].workflow;delete old.projects[0].workflowTeam;
 old=act(old,'queue.settings',{projectId:p,queueRevision:old.projects[0].queueControl.revision,autoImplementation:false,autoOrder:true,autoBatch:true});
 assert.equal(old.issues[0].workflow,undefined);assert.equal(old.projects[0].queueControl.activeIssueId,first.id);
});
test('Workshop agreement binds exact owner message and project, never agent interpretation',()=>{
 let {s,act,p}=make('team-e');s.workshopMessages=[{id:'session:m1',projectId:p,sessionId:'session',role:'owner',text:'Agreed workshop direction'},{id:'session:m2',projectId:p,sessionId:'session',role:'agent',text:'Assistant proposal'}];
 let scope={projectId:p,channel:'workshop',sourceId:'session:m1',text:'Agreed workshop direction'};
 s=act(s,'intake.agree',scope);assert.equal(s.issues.length,0);assert.equal(s.intakes[0].source.channel,'workshop');
 assert.throws(()=>act(s,'intake.agree',{...scope,sourceId:'session:m2',text:'Assistant proposal'}),/owner|message/i);
 assert.throws(()=>act(s,'intake.agree',{...scope,text:'Different text'}),/message|changed/i);
 s=act(s,'intake.request',scope);assert.equal(s.issues.length,1);assert.equal(s.issues[0].status,'draft');
});
