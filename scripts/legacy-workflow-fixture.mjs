// Only disposable, pre-upgrade fictional GitHub fixture projects use legacy receipts.
// The real owner project-registration/selection and provider coordination guards are unchanged.
export function markLegacyFixtureProject(before,next,type,payload){
 if(type!=="project.create"||payload.identity?.provider!=="github")return;
 if(!/^https:\/\/github\.com\/example\/[a-z0-9-]+$/i.test(payload.sourceUrl||""))throw Error("Expected fictional legacy fixture repository");
 const created=next.projects.filter(p=>!before.projects.some(old=>old.id===p.id));
 if(created.length!==1||created[0].identity?.externalId!==payload.identity.externalId||created[0].sourceUrl!==payload.sourceUrl)throw Error("Expected exact new fictional fixture project");
 created[0].workflowTeam={version:1,id:"team:"+created[0].id,legacyDemo:true};
}
