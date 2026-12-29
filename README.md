# Workbench

A private decision and workstream console for people who work with agents, collaborators, and automation. An open-source product, not a public data service. The implementation is neutral toward user, agent, model, and project provider.

## Why

Workbench tracks the decisions that need a person, the work in motion, and the evidence behind a result. It does not replace your issue tracker, source control, documents, or chat history. It records preferences and outcomes, never treats a review selection as permission to execute a privileged action.

- **Today** — decisions, blockers, live/recently reported work.
- **Projects** — objective, linked workstreams, source links.
- **Review Studio** — labeled visual choices, one selection, grade and notes.
- **Activity** — revisioned audit events with source/evidence links.
- **Capture** — quick ideas connected to a project or unassigned inbox.

## Quickstart

Requires Node.js 22.16+. No third-party runtime packages for the local service.
```sh
npm test
npm run demo
```
Open `http://127.0.0.1:8765` for a **fictional demo**. The demo data is isolated in `.tmp/demo.json` and its structured SQLite companion. Start empty with `npm start`; choose an absolute private state path using `--data` or `WORKBENCH_DATA`. The loopback server is intentionally not reachable from the network. It rejects untrusted Host/Origin values and never executes commands from action payloads. Keep the frozen v1 file and back up the structured SQLite database using SQLite online backup; see [structured foundation](docs/foundation.md). Stop the demo before starting the empty instance on the same port.

A native SwiftUI macOS client uses the same HTTP API; see [macOS client](mac/README.md). The mobile-first web client is served by the same backend, not a separate data silo.

## Data and adapters

[API contract](docs/api.md) is the integration boundary. Human reports, agent outputs and provider webhooks can be transformed into validated actions. `scripts/workbench.mjs state` reads the current revision; `scripts/workbench.mjs action path/to/action.json` writes only a supported action (see API docs). The CLI uses an explicit endpoint and optionally an authorization token from its environment; never put tokens in the repository.

Project/workstream status is a report, not omniscient monitoring. A claimed "verified" result should include a source link. No automatic provider sync, privileged execution, remote shell, AI inference, account scraping, or broad access to existing conversations in v0.1. Provider-specific adapters are future extensions; each must be explicitly configured with least privilege and deduplicated event IDs.

## Deployment

Run a personal local instance or create a separately gated remote deployment. The [Cloudflare adapter](docs/deployment.md) uses a D1 compare-and-swap update and requires a cryptographically verified Access JWT with the expected hostname, audience, issuer and owner email. This first release is one owner per instance, not a hosted multi-tenant SaaS. Never put an owner's config, credentials, or project data in a source repo. Do not deploy with public bypass, aliases or unauthenticated asset routes. Use a private test instance before real data.

## Roadmap

Next: native sign-in via managed OAuth; private uploads; explicit agent reporting adapters; GitHub issue and release webhook ingestion; stale-work detection; per-option comparison and richer review revision history. Build these only against real end-to-end workflow tests.

License: MIT. Generic sample maps and icon artwork are included solely as fictional demonstration assets; no private project data or credentials are distributed.

Agent authors can adopt the optional [Workbench reporting protocol](skills/workbench/SKILL.md) with any toolchain. It is deliberately a data contract rather than a model vendor or agent runtime.

### Scoped reporting (v0.2)
[Agent reporting](docs/reporting.md) accepts machine-only progress, evidence and review requests through a separate least-privilege credential. Reports are attributed, scoped and deduplicated. The reporter cannot read owner workspace state or submit decisions. The portable CLI `scripts/report.mjs` uses the same contract for any authorized agent; no AI provider required.

### Decision inbox (v0.3)
[Decision inbox](docs/decisions.md) is an optional read-only feed for owner-authorized agents, separate from report-only credentials. It exposes only recorded review preferences and supports stable pagination for deduplicated consumption. There is no privileged action execution in the feed.

### Milestone Activity (v0.4)
Activity combines closely related updates for the same workstream or review into a compact milestone, with the latest status, project, evidence, and next step. Expand an entry for detail and related history; turn on raw history to see every original event. Project and status colors can be toggled independently, and labels remain visible in monochrome. Older events are grouped only when their identity can be determined unambiguously, and a current next step is clearly distinguished from recorded historical context. No audit events are discarded.

### Structured foundation (v0.5)
[Versioned persistence, private metadata, server-derived status, access boundaries and recovery](docs/foundation.md) preserve the existing clients and reporting protocol without introducing new workflow features.

### Project registry and worker lifecycle (v0.6)

[Stable provider identity, actual reported worker leases and terminal evidence, safe shelf/recovery and shared status projection](docs/lifecycle.md) extend the existing native/web clients. Workbench still does not dispatch or execute external work. A fictional lifecycle fixture is available for isolated testing.

### Unified issue intake and managed queue (v0.7)

[Issue Draft Approval, durable source receipts, scoped one-attempt provider reconciliation and managed queue](docs/pipeline.md) extend the existing status and native/web clients. Run the fictional pipeline fixture for isolated review. No provider execution, external credential changes, or private byte uploads are included.

### Phase 4: Private Attachments And Design Workshop

Open **Request Issue** or draft feedback/revision and choose, drop, or paste local files. Remove selections before submitting. The service validates bounded file count (5), per-file size (5 MiB), total size (20 MiB), extension/MIME, SHA-256, canonical chunk bytes, and actual decoded JPEG/PNG raster. A single complete 8-bit baseline, extended-sequential, or progressive JPEG may end with at most 64 KiB of inert 00/FF alignment bytes; the decoder only reads through the structural EOI marker, arbitrary or excessive trailers fail closed, and the original bytes/hash (including metadata and padding) remain exact. Stored dimensions are raw raster dimensions; an EXIF orientation can rotate the native/browser preview. Uploads retry the same manifest and missing chunks; no source reference is committed until the complete set is sealed. Verified original images support full-size zoom and download. Plain text, Markdown, CSV and conservatively validated passive classic-xref PDFs are download-only. PDF encryption, opaque/active objects, annotations and names requiring escaping are rejected rather than rendered or executed. Private bytes stay inside the configured authenticated owner instance; reporter and decision-reader roles cannot retrieve them. Existing metadata-only artifact references remain readable without pretending their bytes are available.

Choose **Review Studio → New Workshop** to create a resumable draft. Add two to five distinct verified image options and optional supporting files, save, then publish the saved exact revision. Immutable global visual IDs distinguish every iteration. Grade each option independently, save optional ratings/notes, choose any design direction, and retain the prior review/decision when creating the next iteration. Visual direction is feedback only, not approval to execute or release. The separate formal PM Testing gate is not added here. Existing legacy two-option reviews retain their behavior.

To try a disposable **fictional** preview (no actual provider execution, real data, or production changes):
```sh
npm ci --ignore-scripts
npm test
node scripts/workshop-fixture.mjs .tmp/phase4-fictional.json
node server/local.mjs --port 8771 --data .tmp/phase4-fictional.json
```
Open `http://127.0.0.1:8771/#reviews` or connect the native development build to that isolated local instance. Choose Workshop Fixture in Issue Library. The fixture path must be new; use a different path for another run. The preserved native acceptance suite additionally exercises authenticated private original download, selected file decode, isolated pasteboard and item provider, upload/seal, issue binding and independent design decisions.

**Temporary consolidation test policy:** Only the named same-repository Phase 4–6 PR branches and corresponding normal merge pushes (standard `Merge pull request #... from Broville/<exact phase branch>` titles) skip both hosted jobs. Run the portable and browser suites locally for every intermediate phase; native executable checks remain pending until final Phase 7. Phase 7 must remove both job conditions and complete the full Linux/macOS suite before PM testing. Other PR branches and unrelated main commits keep normal CI. This exception does not change repository permissions or disable Actions globally.

#### Hosted CI Deferred To Phase 7 — Native Parity Checklist

The isolated `Workshop Fixture` is shared by actual browser acceptance and the preserved native `--hidden-smoke` / `--live-test` executable checks. The Phase 4 browser suite passed all three profiles; status below is deferred native qualification, not a native pass.

| Native path | Synthetic action and required evidence at Phase 7 |
| --- | --- |
| Picker / paste / drop | Select a newly created fictional JPEG URL through the same native picker handler; use a named temporary pasteboard and actual item provider; decode real pixels, remove one file, confirm exact source-bound upload/set seal. Exercise visible OS picker/drop on an authorized native test environment when available. |
| Original preview and download | Retrieve the verified private image with authenticated API, compare complete byte count and SHA-256; decode via NSImage and lay out hidden native workshop; make sure visual preview, zoom controls (25–300%, keyboard/gesture) and save panel download are usable in the native app. |
| Optional grade and selection | Save A++ on one fixture option and F on the chosen option, reload persisted draft, record direction; selected grade F and both ratings remain. |
| Revision / history | Start a new iteration using original sealed images, verify new disjoint global visual IDs, save and reload exact revision 2, publish; previous immutable decision remains. |

The executable test covers local file URL, native pasteboard/item provider, exact hash/download, decoded image, zoom bounds, state actions and revised history. Full interactive native controls must still be visually qualified during Phase 7; CI hidden layout is not a substitute for a human-visible UI test.

### Phase 5: Structured Reviews, PM Testing And Feedback Grading

Review Studio distinguishes Issue Draft Approval, PM Testing Approval, Response Required, and Visual Preferences. A PM Showcase must identify the exact selected, PM-draft-approved root, current immutable candidate and linked provider evidence; provide changes, test steps, checks and limitations, an actual app/Canary link or verified private raster evidence, and optional Field Guide. GitHub candidates require the exact designated PR/head and a recent scoped provider-adapter receipt. Local/Site candidates use their actual provider identity and exact terminal evidence; no fictional GitHub issue/PR numbers or merge authority.

Owner feedback is explicit `approved` or `changes_requested`; grade (A++ through F or blank) and optional comments are independent of that decision. Changes require actionable feedback or private evidence, retain the same selected issue and PR, and require a fresh exact revision. Pending or approved prior candidates become superseded if the verified PR head changes, never reusing authority. Prior decisions, grades, evidence and lineage survive revision. Newly created managed roots must obtain exact PM approval before eligible selected closure; pre-existing stored roots are preserved, and any root entering structured PM is governed by the same fence.

A configured project-scoped reporter may publish `pm.showcase` or `question.request` with a fresh unique report ID; owner-only actions `pm.decide` and `question.respond` record decisions. The original reporter can retrieve only its own exact response or feedback through separately enabled `question.observe` / `pm.observe` read-only scopes, not private bytes or owner state. `pm.merge_scope` is a separate explicit reporter grant returning only a fresh exact approved expected-head scope with required checks passed. External agents must independently verify provider protections/checks/authorization before normal merge; no credentials, executable commands, dispatch, bypass or production authority are supplied. Existing visual decision reader remains unchanged.

Markup is display-only: headings, lists, tables, fenced code and simple inline styling; web links permit HTTPS, raw HTML and embedded remote images are inert. Copy Markdown and actual source links remain available. Private evidence is source-bound; upload validation and role isolation carry forward.

Run the fictional review demo in an isolated local directory:

```sh
npm ci --ignore-scripts
npm test
node scripts/pm-fixture.mjs .tmp/phase5-fictional.json
node server/local.mjs --port 8771 --data .tmp/phase5-fictional.json
```

Open `http://127.0.0.1:8771/#reviews`. Open Review Fictional Candidate; review changes, what to test, exact issue/PR/check links, and private preview; request changes with grade A++ (not an approval), then review a revised fixture. Open Fictional Local PM Testing and approve with grade blank, with no GitHub merge scope. Answer the two fictional questions independently. Synthetic example URLs are not real provider builds; browser acceptance drives an isolated fixture adapter to submit new exact head and checks without external network access.

#### Hosted CI Deferred To Phase 7 — Native Parity Checklist

The preserved `--hidden-smoke` and `--live-test` executable tests use the shared fictional `pm-fixture.mjs`, including all earlier Phase 4 paths; no hosted native execution is claimed for Phase 5.

| Native path | Required final Phase 7 evidence |
| --- | --- |
| Distinct inbox and Markdown | Open exact Issue Draft Approval, PM Testing and question views; native headings/lists/tables/code, Copy Markdown, actual source links, readable dark layout, and no active embedded HTML. |
| Private Showcase/feedback | Actual sealed screenshot fetch, decoded native preview, exact byte/SHA through native API, selected local file/paste/drop, zoom and download controls, attachment source `pm_feedback:<issueId>:<revision>`. |
| Optional grade and exact decision | Request Changes with A++ and attachment; prior revision remains visible and merge scope is false. Submit revision 2 on same issue/designated PR, then B+ approval; historical and current grades both persist after refresh; approve separate local candidate with blank grade, no merge scope. |
| Questions and stale source | Choice and free text respond, never approve; verify read-only originating reporter scoped feedback, stale source invalidation, exact candidate/PR race and provider protection through existing portable tests. |

The actual native integration path exercises authenticated private decoded bytes, source-scoped feedback upload, A++ changes, second same-PR revision, B+ approval, blank grade, choice and free-text response, and hidden native layouts. Full interactive native qualification and both hosted suites are still required at final Phase 7; intermediate local Chromium proof is not native execution.

## Phase 6 — Development Field Guides, Evidence And Provider Automation

The owner configures designated current environments. The scoped reporter adds immutable stable reference catalogs, measured native PNG capture records (exact private upload scope/hash/viewport), complete release inventories, or an explicit limited preview/unavailable report. The connected companion uses the MIT Broville Development Field Guide template from Broville/skills commit `68cd1caeba3cdd9c51edd30992db6b52fc69887e`, skill 1.3.11; its local owner-authenticated data/media adapter preserves the canonical catalog and index. Full, Tablet/Mobile orientations and ordered pages retain actual capture sizes. Historical archive pointers are not application deployments, and restoring a pointer never promotes a release. Guide records are append-only and excluded from the ordinary workspace snapshot; project-specific read failures are explicit, not partial or silently stale.

Evidence reconciliation is an optional scoped, read-only capability: configure observation kinds and the interval, supply immutable external-event hints, request due work, then report actual observation receipts. It never dispatches provider writes, creates a credential, or authorizes a deployment. Verified observations must agree with an existing exact scoped source receipt; unavailable and expired observations stay distinct and retain last verified evidence. Moving or restoring a Guide manifest pointer immediately invalidates the current verified observation, preserves the prior receipt, and makes source reconciliation due; only fresh matching evidence restores Verified. Search Activity for attributed historical evidence. Authorization remains with owner/reporter/reader separation.

### Fictional Acceptance Fixture

For local browser qualification, use previously installed Playwright and Chromium:
```sh
npm ci --ignore-scripts
npm test
PLAYWRIGHT_MODULE=/path/to/playwright CHROMIUM_PATH=/path/to/chromium node scripts/guide-fixture.mjs .tmp/guide-fixture/state.json .tmp/guide-proof
```
The fixture starts an isolated loopback app, captures a single explicitly fictional question-response screen natively in Full plus both tablet and mobile orientations (two pages each), seals the bytes through private storage, creates two complete synthetic archive revisions, exports the canonical catalog/index/assets and verifies responsive playback and archive navigation. This is a small synthetic coverage fixture, **not the actual Workbench product's complete field guide**. Use the pinned skill's Python validator on `release-1` and `current` with the prior catalog/index to validate complete current inventory and preserved historical data.

### Hosted CI Deferred To Phase 7

The exact owner-approved temporary no-hosted-CI branch/normal merge exception remains in place for consolidation Phases 4–6. Native source and tests remain intact; no native macOS pass is claimed here. Phase 7 removes both exclusions and runs full Linux/macOS coverage. In addition to prior tests, on macOS with Playwright and Chromium available, run the same fixture command with `KEEP_GUIDE_CURRENT=1`, serve the generated state at loopback, and execute:

```sh
mac/build/Workbench.app/Contents/MacOS/Workbench --guide-test http://127.0.0.1:8765
```

| Native Deferred Path | Expected |
| --- | --- |
| Actual private capture API | Every screenshot decodes, exact SHA and scope retained; no remote pixels |
| Full, Tablet/Mobile orientation and paging | Two native pages per view, no stretched substitute |
| Historical archive selection and pointer rollback | Historical only, no app promotion; prior archives stay immutable |
| Stable reference search, outline and copied feedback | Exact screen/reference/page IDs and entered text |
| Unknown/expired/current reconciliation | No false verified source, no provider write |

## Phase 7 — Unified Workbench (1.0.0 Candidate)

The shared service produces the Command Deck attention and project next-action projection using the same retained issue, PM, question and visual preference records. Today summarizes the next few attention items while Review Studio is the complete Review Desk. Project cards retain direct issue/PR/check links and group detailed controls behind an explicit expandable section. The dark web/native clients preserve original navigation, source status and two approval gates. Browser session text/grade drafts survive reload; native unsent choices survive navigation for the same connection and are cleared on connection/auth change. Server-owned saved issue and workshop drafts remain authoritative. Unsent attachments are never silently persisted or uploaded.

Phase 7 removes the temporary Phase 4–6 hosted CI exceptions. Both portable Linux and native macOS jobs run the full supported suites, including actual native hidden layout, picker/paste/drop/hash/zoom, exact revised PM same-PR new-head/grade behavior, actual Guide archived/preview/unavailable/rollback/recovery, and actual native proof renders from the isolated shared service. Web verifies desktop, compact desktop, tablet and mobile in both orientations, keyboard/touch controls, exact source links, and draft restoration. CI artifacts contain fictional data only.

For a clean-room local preview with Node 22.16+:

```sh
npm ci --ignore-scripts
npx playwright install chromium
node scripts/pm-fixture.mjs .tmp/pm-preview/state.json
node server/local.mjs --data .tmp/pm-preview/state.json --port 8765
```

Then visit http://127.0.0.1:8765. On macOS, build separately with `zsh mac/build.sh` and connect to the loopback fixture; do not replace an installed application. For an actual Guide test fixture, set `CHROMIUM_PATH` to `node -e 'console.log(require("playwright").chromium.executablePath())'`, run `KEEP_GUIDE_CURRENT=1 node scripts/guide-fixture.mjs .tmp/guide-preview/state.json .tmp/guide-proof`, then serve that new fixture. Native test executables in the CI workflow require `WORKBENCH_NATIVE_FIXTURE_DATA` pointing at their exact isolated fixture path. The actual private migration and retirement remain unapproved: see [Migration Readiness](docs/migration-readiness.md) for the fictional shadow mapping, receipts/replay, backup/rollback and separately gated real-cutover procedure.
