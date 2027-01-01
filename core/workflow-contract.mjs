// Prospective selection contract. Existing selected issue/worker/review is never
// stamped by a read, migration, or unrelated settings action.
export const WORKFLOW_VERSION=2;
export function ensureWorkflowTeam(project,now){
 if(!project.workflowTeam||project.workflowTeam.legacyDemo===true)project.workflowTeam={version:WORKFLOW_VERSION,id:'team:'+project.id,createdAt:now};
 return project.workflowTeam;
}
export function stampWorkflowSelection(project,issue,now){
 if(issue.workflow)return issue.workflow;
 // The explicit fictional legacy demo fixture exercises pre-upgrade contracts.
 // Registering a real provider through owner actions upgrades that sample.
 if(project.workflowTeam?.legacyDemo===true)return null;
 const team=ensureWorkflowTeam(project,now);
 const completed=issue.approval?.receiptOnly===true&&issue.adoption?.ownerConfirmedStopped===true&&issue.adoption?.priorWork?.status==='completed'&&issue.adoption.priorWork.candidate===issue.external?.prHead&&issue.adoption.external?.prHead===issue.external?.prHead;
 return issue.workflow={version:WORKFLOW_VERSION,teamId:team.id,selectedAt:now,coordinationRequired:project.identity?.provider==='github'&&!completed,...completed?{exception:'previously-qualified-adoption'}:{}};
}
