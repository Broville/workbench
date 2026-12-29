# Adopt Existing GitHub Issues Without Recreating Work

This is a receipt-only handoff of a current unfinished provider issue, not a history migration. It works for canonical GitHub issues with and without a historical Workbench marker. No GitHub mutation is executed by Workbench, and no provider-create permit can be issued for adopted roots.

1. Stop prior workspace dispatch, verify no retained active worker, preserve its prior review and checkpoint/terminal evidence. Confirm the exact provider repository and issue identities independently. Do not alter a legacy GitHub issue body to add a marker.
2. In the new Workbench select the registered GitHub project in **Issue Library → Adopt Existing Issue**. Enter its actual issue number, a private handoff evidence link, and concise handoff note. Confirm prior dispatch is stopped. This creates an adoption request only, shown as Awaiting Existing Issue Verification; no draft approval or external issue creation.
3. An explicitly project-scoped reporter independently fetches the actual open issue, repository ID, exact numeric issue ID/number, canonical URL, exact title/body, and any designated PR/head/check identity. Report `issue.adopt` with the existing adoption request ID. The owner can inspect the exact receipt, previous evidence, and any prior pending review. A changed source receipt updates the exact revision; repeated receipt IDs are deduplicated.
4. The owner opens **Approve Adoption** at the existing Issue Draft Approval gate. Confirm the exact title/body/source and no overlapping dispatch. Fresh verified evidence is required (refresh a receipt older than 15 minutes without modifying the source); an adopted issue is queued from the verified existing provider identity. An active selected root or retained worker must first reconcile/finish. Queue selection does not imply a new actual worker start.
5. Present a new exact PM Testing Showcase for the adopted designated PR; verify independently the current head/checks. Prior review evidence is retained as reference, not transferred PM approval. Changed source invalidates the prior PM candidate. After fresh explicit PM approval, the existing normal guarded expected-head merge may proceed if independently authorized. For an unchanged candidate with verified prior terminal qualification, selected closure can retain that evidence instead of inventing a new worker run. If the candidate changes or prior work was only checkpointed, new actual work/qualification is required. No production release is implied.

## Scoped Connector Report

For an owner-approved project grant, the existing report interface accepts `issue.adopt`. `reportId` is an immutable source report receipt; `observedAt` and provider `receipt.observedAt` are current UTC within 60 seconds. Use real verification evidence URLs. Example values below are fictional:

```json
{
  "type": "issue.adopt",
  "reportId": "existing-issue-observation-1",
  "projectId": "fictional-project-id",
  "issueId": "fictional-adoption-request-id",
  "observedAt": "<current UTC>",
  "receipt": {
    "provider": "github", "repositoryId": "123456", "externalId": "50018",
    "number": 18, "url": "https://github.com/example/atlas/issues/18", "state": "open",
    "title": "Existing title", "body": "Exact original body", "marker": null, "matches": 1,
    "observedAt": "<current UTC>", "evidenceUrl": "https://api.github.com/repos/example/atlas/issues/18",
    "prNumber": 19, "prUrl": "https://github.com/example/atlas/pull/19", "prIssueId": "50018",
    "prHead": "<exact 40-hex-head>", "checksHead": "<same head>",
    "checksUrl": "https://github.com/example/atlas/pull/19/checks"
  },
  "priorWork": {"status": "completed", "candidate": "<same head>", "summary": "Prior worker qualification and terminal checkpoint verified", "evidenceUrl": "https://example.test/handoff-evidence"},
  "priorReview": {"title": "Prior pending review", "candidate": "<same head>", "summary": "Original review scope and test evidence; no approval transferred", "evidenceUrl": "https://example.test/prior-review"},
  "priorChecks": [{"label": "Portable", "status": "passed", "required": true, "candidate": "<same head>", "evidenceUrl": "https://github.com/example/atlas/pull/19/checks"}]
}
```

Use the full actual body unchanged. If it contains a single valid `<!-- workbench-request:... -->`, report that exact marker; otherwise send `null` for a markerless issue. Never insert a new marker or substitute an approximate title/body. For an issue without a PR, omit all PR/check fields and prior review/terminal candidate claims. `priorWork` is optional and admits `none`, `checkpointed`, or `completed`; only a completed outcome with current exact PR/checks and passed required prior check evidence can support the special no-new-worker closure path. If evidence is ambiguous, keep it pending/unverified rather than inventing a prior worker result. A changed candidate must be reviewed and qualified anew. Prior evidence consists of attributed references and summaries; privately reattach actual supporting files to the fresh PM Showcase only when separately available and authorized, never invent or automatically copy them.

An adoption report cannot approve, revise the actual provider body, create an issue, or grant an external execution permit. It requires an actual owner-created receipt-only request and an enabled project scope. Existing `issue.adapter lookup` may later update exact source evidence; `reserve` always rejects adopted roots. Approval/closure are protected by the normal revision, canonical source, duplicate identity and single-worker scope rules.

The actual API, browser and native source use the same reducer. Tests use fictional repositories and evidence, never actual provider creation or historical import.
