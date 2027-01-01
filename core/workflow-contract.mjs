// Prospective selection contract. Existing selected issue/worker/review is never
// stamped by a read, migration, or unrelated settings action.
export const WORKFLOW_VERSION=2;
export function ensureWorkflowTeam(project,now){
 if(!project.workflowTeam)project.workflowTeam={version:WORKFLOW_VERSION,id:'team:'+project.id,createdAt:now};
 return project.workflowTeam;
}
export function stampWorkflowSelection(project,issue,now){
 if(issue.workflow)return issue.workflow;
 const team=ensureWorkflowTeam(project,now);
 return issue.workflow={version:WORKFLOW_VERSION,teamId:team.id,selectedAt:now,coordinationRequired:project.identity?.provider==='github'};
}
