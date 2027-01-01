export const deliveryPhases=Object.freeze([
 {title:'Ideation',detail:'Capture ideas from Chat, Voice, Notes or Workshop. Agreement is not execution.'},
 {title:'Refine And Draft',detail:'Clarify the request, investigate proportionately and check repository duplicates. Prepare the exact issue draft.',gate:'Issue Draft PM Approval'},
 {title:'Create And Queue',detail:'Recheck duplicate evidence before creation. Queue the approved scope under the shared team and repository.'},
 {title:'Plan And Implement',detail:'Use the project constitution, specification, plan, tasks, analysis and failing-first tests. Transfer evidence-backed universal UX lessons, not private or project-specific feedback.'},
 {title:'Verify And Qualify',detail:'Verify the exact candidate in isolated Staging, CI and the Field Guide. Capture UX feedback and universal lessons; automatic external publication is disabled until the integration is qualified.',gate:'PM Testing Approval'},
 {title:'Production Release',detail:'Recheck current main, coordinate the release and promote the exact approved candidate. A changed candidate requires fresh qualification and PM Testing, not another release gate.'},
 {title:'Verify Release',detail:'Confirm the actual deployment or source release, health, access, data and matching Guide.'},
 {title:'Close Issue',detail:'Verify provider closure and retain the exact completion receipt.'},
 {title:'Cleanup And Continue',detail:'Release the exact coordination claims and clean only owned, verified merged branches. Continue the next approved scope.'}
]);
export function currentEnvironmentLabel(environment,{current=false,productionRollout=false}={}){return current&&environment==='Canary'&&!productionRollout?'Staging':environment}
export function releaseDisplayLabel(release,current=false){return currentEnvironmentLabel(release.environment,{current,productionRollout:release.productionRollout===true})==='Staging'?release.label.replace(/^Canary(?=\s|$)/,'Staging'):release.label}
