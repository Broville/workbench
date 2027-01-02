# Using Workbench

The owner manages review, queue and project controls; agents supply attributable work, source observations and evidence. The same backend serves responsive web and supported native clients. For setup see [private ChatGPT Sites](sites-hosting.md), [Cloudflare hosting](deployment.md) or the [macOS client](../mac/README.md).

## Project, Status And Queue

- Register canonical provider and stable native ID (for GitHub, the numeric repository ID), with its source URL. Owner-supplied source links are not automatically verified.
- **Request Issue** creates a draft, not an external issue. Exact **Issue Draft Approval** is the first routine PM gate. The authorized provider adapter may then use a fresh one-attempt permit and reconcile an exact external receipt; an unknown result must be looked up, never blindly repeated. Local/Site issues use their own opaque identity, not invented GitHub numbers.
- Issue Library retains verified records and ordering. Auto-Implementation and Auto-Order are independent per-project controls. Start selects a root, not a worker launch. One retained root/worker per project; compatible individually approved issues can be grouped into a single root and exact per-issue PM scope, with order and provenance preserved. Only a real worker start/heartbeat moves it to Actively Working. A shelved project cannot select new work. See [queue and provider receipt rules](pipeline.md), [safe existing issue adoption](adoption.md) and [delivery policy](delivery.md).
- Needs Review is an actual pending owner decision. On Hold is an acknowledged checkpoint with a reason and resume condition; once the resource is ready but a worker has not resumed, it remains Waiting. Expired or unknown ownership/source evidence is Verification Pending. Completed requires an attributed terminal success; registration or a claimed progress event is not proof. See [lifecycle and shelf controls](lifecycle.md).
- The server also retains reported workstreams and source observation history, separate from worker leases. No passive synchronization of another workspace's active ownership. Keep projects registered but grants disabled until a safe handoff. Do not pretend that a source link, queue item or note is an active worker.

## Reviews And The Second Approval Gate

Review Studio distinguishes **Issue Draft Approval**, **PM Testing Approval**, **Response Required**, and **Visual Preferences**. Questions record a response, not an approval. A visual decision records preference, not execution authorization.

A PM Testing Showcase binds an exact selected, draft-approved root and immutable candidate. Include what changed, what to test, actual app/Staging link or verified private raster evidence, required checks and limitations; include the exact issue and PR/head for a GitHub candidate, and optional Field Guide. Local/Site candidates use actual provider identity and terminal evidence, not fictional GitHub identifiers. Owner approval or Request Changes is explicit; optionally grade A++ through F or leave blank. Grade does not change approval. Changes preserve same issue and designated PR lineage and require a fresh exact candidate. Changed PR heads supersede the previous candidate; old approval does not carry over. Production release authority remains project-specific. For Workbench itself, the documented current-main release policy follows exact approved merge; do not apply that policy to other projects.

A scoped reporter may publish a showcase or question; owner-only actions decide/respond. An explicitly authorized read-only reporter can consume its own feedback, and an exact `pm.merge_scope` receipt returns only the eligible approved expected head after required checks. External agents independently verify provider protections/checks and their authorization; no default merge or release powers are granted by Workbench. See [reporting](reporting.md) and [decision inbox](decisions.md). Structured Markdown is display-only; Copy Markdown and actual HTTPS links remain available, with no active embedded HTML or remote image execution.

Short review references use three letters and four digits (e.g. ABC-1234), are copyable and searchable, and do not grant approval authority. Revisions retain their own references. Visual Preferences stay in Review Studio; grade options independently from the direction chosen, and retain previous immutable decisions. Scoped agents can publish verified original raster options via the backward-compatible `review.workshop` contract without approval authority; see [reporting](reporting.md#private-agent-visual-workshop). Standalone Workshop conversations are retired; old links reach read-only historical evidence or a clear retired destination, and retained issue drafts continue through their normal approvals.

## Private Files And Storage

The global plus opens **Request Issue**. Select the exact registered project, describe the requested outcome and optionally attach private evidence. The immutable intake is refined into an actionable reviewable draft, checked for repository duplicates, and requires Issue Draft Approval before any provider issue creation. Agent-managed notes are available only through the exact scoped agent interface; closed-issue context and legacy unbound notes are archived, not deleted. Attach private files in Request Issue, draft/PM feedback or visual/evidence workflows. Remove unwanted selections before submission. At most five files, 5 MiB per file and 20 MiB overall. Upload validates exact byte count, SHA-256, supported MIME/extension and actual raster or passive file structure; only a fully verified sealed manifest is attached. Retry the same exact manifest and missing chunks, not a duplicate request.

Verified PNG/JPEG images support original preview, zoom and download. JPEG accepts one complete 8-bit baseline, extended-sequential or progressive raster with at most 64 KiB of inert 00/FF alignment bytes after the structural EOI. Excess or arbitrary trailing bytes fail closed; original hash and bytes, including supported metadata/padding, remain intact. Dimensions are raw raster dimensions; EXIF orientation may rotate the preview. Plain text, Markdown, CSV and conservatively validated passive classic-xref PDFs are download-only; unsupported/active content is rejected rather than executed. No public media upload is required. Metadata-only historical references do not imply bytes exist.

Private data belongs to the owner instance. The ordinary hosted reporter/decision-reader roles cannot retrieve owner private bytes. The ChatGPT Site permits explicitly scoped agent upload/status operations on agent-owned sets for enabled projects; owner API handles actual owner preview/download. See [Site access](sites-hosting.md#d-use-the-workspace-and-agent-access), [structured storage/backups](foundation.md) and [migration readiness](migration-readiness.md). Back up the frozen legacy JSON plus SQLite with the online backup API locally, or the authorized D1 database/export and migration metadata for hosted instances; restore and verify in a separate private environment before any cutover. Never run old and new writers on the same data.

## Development Field Guides And Evidence

Agents reconcile existing canonical Guide identity and access with `guide.link`; the project detail exposes Development Field Guide when verified. Only verified absence enables Create Field Guide, a durable scoped request (not an external creation permit). Unknown/stale links must be reconciled. Agents record designated current environments through the scoped `guide.inventory` report, not owner Settings. One Field Guide per project presents current environments and historical/preview releases; unavailable environments retain explicit reasons. Scoped reports record immutable reference catalogs, measured native captures, complete release inventories, or explicit limited/unavailable states. Full, Tablet/Mobile orientations and paged native images retain original dimensions. Current and historical releases are separate, and stable screen/reference/page IDs stay bound to the original. An archive pointer rollback is not a release promotion. The companion uses the MIT Broville Development Field Guide template pinned in this repository's [canonical validation script](../scripts/verify-canonical-guide.sh); do not replace complete current coverage with a partial patch capture.

Source and evidence verification is the agent’s responsibility. Normal delivery uses the scoped issue/PR/check receipts, worker reports and Guide/deployment evidence without owner configuration of evidence kinds, intervals or environment lists. Existing optional adapter configuration and observation history are preserved as an internal/backward-compatible reporting contract; no owner-facing configuration panel is required. Scoped agents submit immutable external hints and fresh observations where that contract is already configured. Verified state must agree with independently retained exact source receipts. Unavailable, expired and unknown states remain explicit; retain prior verified evidence when current proof changes. A moved Guide pointer invalidates current verification until fresh matching evidence exists. No provider write or deployment is authorized merely by evidence reconciliation.

## Validation And Fictional QA

Use a [separate private disposable Staging](canary.md) for the exact application candidate and preserve its seed generation until PM resolves. Current fixtures include status lanes, four review types, private raster evidence and compatible queue/adoption cases. No actual external provider execution or data import is permitted there.

From a fresh clone, install pinned dependencies and run the actual unit/adapter suite:

```sh
npm ci --ignore-scripts
npm test
```

With Playwright Chromium installed (`npx playwright install chromium`), run the [current CI workflow](../.github/workflows/verify.yml) for the complete portable browser, Guide and migration suites; it also defines native macOS build, access, hidden-layout, live integration and actual Guide checks. Existing synthetic fixtures include:

| Fixture | Command (New Disposable Data File) |
| --- | --- |
| Queue | `node scripts/pipeline-fixture.mjs .tmp/queue-new.json` |
| Historical Visual Preferences | `node scripts/workshop-fixture.mjs .tmp/workshop-new.json` |
| Structured PM Reviews | `node scripts/pm-fixture.mjs .tmp/pm-new.json` |

For example, serve this isolated PM fixture with `node server/local.mjs --port 8771 --data .tmp/pm-new.json`, then open `http://127.0.0.1:8771/#reviews`. See [the native client tests](../mac/README.md#verify). All fixtures are fictional, not an actual live PM candidate or your real project data. Native executable/browser proof and actual live deployment qualification are different evidence. The tests never authorize provider calls or production cutover.

## Troubleshooting

| Symptom | What To Check |
| --- | --- |
| New Site publishes but app is disconnected/500 | Check actual worker logs and D1 schema; require the root migration journal packaged at `dist/.openai/drizzle`, then verify the exact live deployment. [Site preflight](sites-hosting.md#b-build-package-and-publish). |
| Site access denied | Confirm current owner-only access policy and intended authenticated identity. Do not bypass authentication, copy cookies or expose private records. |
| Agent access denied | Match registered provider identity and owner-enabled scoped grant. Check that no other workspace retains the task; do not enable access to circumvent a duplicate owner. |
| Project status does not match an external dashboard | Registered metadata or owner reports are not worker leases. Check the actual current source/worker ownership before transferring; unknown state stays explicit. |
| Stale edit/409 | Unrelated revision changes reconcile automatically only when the exact target/action preconditions remain unchanged. A changed draft/review/source still requires renewed confirmation. A stale or unknown provider create result is not permission to repeat it. |
| File rejected/incomplete | Check file type, raster integrity, limits and exact manifest. Retry missing chunks of the same set or stop safely, not a duplicate issue. |
| Local service unavailable | Check loopback port and Node.js version. Stop another demo/service using the port; confirm the private JSON and SQLite companion are the intended pair. |
| Data import/restore | Stop old writers, preserve and verify backups and use a separate private recovery instance. See [migration readiness](migration-readiness.md); no implicit cutover. |

### Evidence-Only PM Testing

Read-only GitHub audit reviews appear directly in Review Studio as **Evidence Only · PM Testing**. Review the issue, verified source revision, terminal evidence, findings and any private attachments; there is no fabricated PR or checks link. Approve the exact candidate (optionally grade), or request changes. Approval permits only verified closure of the existing issue, never merge or release. The issue and queue remain open until the actual provider closure is confirmed. See [reporting](reporting.md#evidence-only-github-pm-review).

### Retire Obsolete Selected Work

In Issue Library, open the selected root's **Retire Selected Issue** action. If an actual worker has not yet acknowledged a checkpoint, pause it first. Review the exact issue, worker and checkpoint, enter the reason, optionally choose a replacement already in the same project's queue, and approve retirement. This is not PM Testing approval. Workbench keeps the old root selected until the worker's actual stop and the provider's verified Not Planned state are reconciled; no merge or release is authorized. Local/Site roots use verified internal retirement. The old record remains Retired · Not Planned with its reason and replacement; the regular queue then selects the next eligible item. If the provider remains open or the source changes, the retirement stays unresolved for safe reconciliation, never a blind retry.

### CI Settings

In Settings, select a project and choose CI Settings. Standard Linux verification is always required; separately enable native Linux, macOS or Windows compatibility only where the project needs it. Each lane lets you permit GitHub Actions and/or qualified local runners and choose GitHub First or Local First. A required lane with neither allowed shows a concrete blocker. This does not change existing repository checks, host permissions, credentials or install anything. Existing unset projects show default standard Linux-only policy until you explicitly save their configuration. Agents must honor actual required provider checks even when optional compatibility is disabled.
