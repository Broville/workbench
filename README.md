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
