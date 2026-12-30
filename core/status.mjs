import {eligibleOrphan,visibleWorkstream} from "./workstreams.mjs";
import {effectiveCIPolicy} from "./ci-policy.mjs";
import {batchAvailability} from "./pipeline.mjs";
import {commandDeck} from "./command-deck.mjs";
import {ciMonitoring} from "./ci-monitor.mjs";
import {reconcileStatus} from "./reconciliation.mjs";
import {projectObservation} from "./lifecycle.mjs";
// One server decision, shared by web and native clients. A report is not a live lease.
export const REPORT_TTL_MS = 24 * 60 * 60 * 1000;
export function observation(workstream, now = new Date().toISOString()) {
  const t = Date.parse(workstream.updatedAt), n = Date.parse(now);
  const valid = Number.isFinite(t) && Number.isFinite(n) && t <= n + 120000;
  const retainedLease=workstream.workerRun?.retained===true;
  const expiry=retainedLease?Date.parse(workstream.workerRun.leaseExpiresAt):t+REPORT_TTL_MS;
  const expiresAt = valid && workstream.status === "running" && Number.isFinite(expiry) ? new Date(expiry).toISOString() : null;
  const effectiveStatus = workstream.status === "running" && (!valid || !Number.isFinite(expiry) || n >= expiry) ? "stale" : workstream.status;
  const agent = workstream.reportSource!=="owner-report" && Boolean(workstream.reporterId);
  return {
    effectiveStatus, observedAt: valid ? new Date(t).toISOString() : null, expiresAt,
    source: agent ? "agent-report" : "owner-report",
    reporterId: agent ? workstream.reporterId : null, reporterLabel: agent ? workstream.reporterLabel || null : null,
    independentVerification: false
  };
}
export function presentRecord(kind, value, now, hasPendingReview=false) {
  if(kind === "projects")return {...value,ciPolicy:effectiveCIPolicy(value),reconciliation:reconcileStatus(value,now),ciMonitoring:ciMonitoring(value,now),lifecycle:projectObservation(value,hasPendingReview,now)};
  return kind === "workstreams" ? {...value, observation: observation(value, now)} : value;
}
export function presentState(state, now = new Date().toISOString()) {
  return {...state, commandDeck:commandDeck(state,now), observedAt: now, projects: state.projects.map(p=>({...presentRecord("projects",p,now,[...state.reviews,...(state.pmReviews||[]),...(state.questions||[])].some(r=>r.projectId===p.id&&r.status==="pending")),batchAvailability:batchAvailability(state,p)})),workstreams: state.workstreams.filter(visibleWorkstream).map(w => ({...presentRecord("workstreams", w, now),orphanRemovalEligible:eligibleOrphan(state,w)}))};
}
