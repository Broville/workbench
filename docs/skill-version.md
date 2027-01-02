# Workbench Skill Startup Version Signal

This optional, advisory product capability describes the exact independently verified official Broville Workbench skill release at the time this product revision was qualified. It is not installation authority, an approval gate, a live package resolver or a required network dependency. The official package and its immutable manifest/digest must still be independently verified by the installed skill. A newer compatible release can exist even if this pinned product hint is older.

- Scoped REST: `GET /api/v1/skill-version` using an existing credential with `projects:read`; no query, workspace snapshot, provider request or product mutation.
- Native scoped MCP: `get_skill_version({projectId})` under the existing enabled project/source grant. The response has `skill`, `version`, `source` (canonical repository, immutable commit/tree/path), `startupContract`, `versionKind` (`pinned-supported-release`), `latestVersion` (null, because this product does not claim to resolve a live latest release), `latestCompatibleMustBeIndependentlyResolved`, `advisory`, `authorizesActions`, and `checkFrequency`. No private data or executable instructions.
- Older deployments may not expose either read. Do not guess a route, change credentials or delay compatible work.

## Report Once At Startup

The existing Full Agent Access workflow report route `POST /api/v1/projects/{projectId}/workflow/reports` or native `report_project` accepts `skill.version` under the exact project grant. Example (fictional IDs):

```json
{"type":"skill.version","projectId":"fixture-project","reportId":"skill-startup:fixture-startup-1","startupId":"fixture-startup-1","observedAt":"2027-01-01T00:00:00Z","installedVersion":"1.27.0","candidateVersion":"1.27.1","result":"check_failed","failureCategory":"network-unavailable"}
```

Use a bounded opaque startup ID, stable for exact retry. Reported versions must be stable semantic numeric versions or null when unknown. Results are `current`, `updated`, `compatible-outdated`, or `check_failed`; the first three are local advisory observations, not a server guarantee of install integrity. Use null failureCategory for non-failures. Failure categories: `network-unavailable`, `source-unavailable`, `version-unavailable`, `unknown-integrity`, `integrity-mismatch`, `incompatible`, `refresh-unavailable`, `refresh-failed`, `rollback-uncertain`, `host-unavailable`, `other`. Do not include raw errors, paths, secrets, or commands.

Receipt `diagnosis=requested` records one distinct failure for the scoped reporter/project and version/category; the existing skill should invoke its separate bounded diagnosis callback once, without taking the selected worker or creating an issue automatically. The server does not claim an external diagnosis was dispatched. `already-recorded` suppresses repeated alerts and duplicate diagnosis dispatch; `none` is a nonfailure observation. Exact replay yields `duplicate:true`; changed content for the same startup ID fails. `executionPermit:false` always applies. This report cannot change the worker, queue, existing approvals, project capability, credentials or installed skill.
