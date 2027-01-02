// Shared scoped action target selection; tokens themselves are server-produced.
export function actionKey(type,p,guards={}){
 if(type==='project.create')return 'create';
 if(type==='project.update')return 'project-edit:'+p.id;
 if(['project.shelf','project.unshelf','worker.control'].includes(type))return 'project-life:'+(p.id||p.projectId);
 if(type==='ci.configure')return 'ci:'+p.projectId;
 if(type.startsWith('queue.'))return 'queue:'+p.projectId;
 if(type==='issue.cancel_unmaterialized')return 'supersession:'+p.issueId;
 if(['issue.retire','issue.reconcile_completed'].includes(type))return 'retirement:'+p.issueId;
 if(type.startsWith('issue.')&&type!=='issue.adopt_request')return 'issue:'+p.issueId;
 if(type==='intake.split')return 'issue:'+p.issueId;
 if(type==='pm.decide')return 'pm:'+p.id;
 if(type==='question.respond')return 'question:'+p.id;
 if(['workstream.update','workstream.remove_orphan'].includes(type))return 'workstream:'+p.id;
 if(type==='review.workshop_save'){const k='review:workshop:'+p.draftId;return guards[k]!==undefined?k:'project-source:'+p.projectId}
 if(type.startsWith('review.')&&type!=='review.create')return 'review:'+p.id;
 if(type.startsWith('workshop.')&&type!=='workshop.create')return 'workshop:'+p.sessionId;
 if(type.startsWith('guide.'))return 'guide:'+p.projectId;
 if(type.startsWith('adapter.'))return 'adapter:'+p.projectId;
 if(['capture.edit','capture.archive','capture.restore','capture.delete'].includes(type))return 'capture:'+p.id;
 if(type==='capture.create'&&!p.projectId||type==='event.record'&&!p.projectId)return 'unassigned';
 if(type==='pm.publish')return 'issue:'+p.issueId;
 if(p.projectId)return 'project-source:'+p.projectId;
 return null;
}
