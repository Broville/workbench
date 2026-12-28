// One server decision, shared by web and native clients. A report is not a live lease.
export const REPORT_TTL_MS = 24 * 60 * 60 * 1000;
export function observation(workstream, now = new Date().toISOString()) {
  const t = Date.parse(workstream.updatedAt), n = Date.parse(now);
  const valid = Number.isFinite(t) && Number.isFinite(n) && t <= n + 120000;
  const expiresAt = valid && workstream.status === "running" ? new Date(t + REPORT_TTL_MS).toISOString() : null;
  const effectiveStatus = workstream.status === "running" && (!valid || n >= t + REPORT_TTL_MS) ? "stale" : workstream.status;
  const agent = workstream.reportSource!=="owner-report" && Boolean(workstream.reporterId);
  return {
    effectiveStatus, observedAt: valid ? new Date(t).toISOString() : null, expiresAt,
    source: agent ? "agent-report" : "owner-report",
    reporterId: agent ? workstream.reporterId : null, reporterLabel: agent ? workstream.reporterLabel || null : null,
    independentVerification: false
  };
}
export function presentRecord(kind, value, now) {
  return kind === "workstreams" ? {...value, observation: observation(value, now)} : value;
}
export function presentState(state, now = new Date().toISOString()) {
  return {...state, observedAt: now, workstreams: state.workstreams.map(w => presentRecord("workstreams", w, now))};
}
