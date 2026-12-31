# Manager’s Office (experimental)

An opt-in owner-facing view of the existing authenticated Workbench state. Manager’s Office is for owners who want a plain-language project overview without navigating the full execution interface. It is not another scheduler, project board, or source of truth.

## Try it
- Web: click **Manager’s Office** in the sidebar, or **Manager** in the mobile header. The four sections are Today, Roadmap, Decisions, and Completed. Advanced workspace returns to the existing interface.
- macOS: click **Manager’s Office (experimental)** in the top bar. Switch back to Advanced workspace at any time.
- All recommendations are advisory. Decision and issue buttons open the existing exact review or issue flow; Manager’s Office itself has no action forms, dispatch command, issue creation, provider connection, or approval capability.

## What it reports
- Verified working: an exact selected managed issue plus an authenticated matching current worker lease. A stale/disconnected/mismatched snapshot is not shown as current execution.
- Selected work that is waiting, checking, or blocked is separated from active work. Recommendations prioritize real owner requests, existing blockers, verified active work, then recorded queue items. No external deadline or milestone is invented.
- Existing review requests route to Review Studio. For a current matched PM candidate, the web and native views surface the count of recorded required checks passed and evidence attachments, not a blanket safety certification. Research coverage is explicitly unknown because there is no structured research source in the existing public contract; read the exact review and any links.
- Completed means a recorded closed managed issue, not an unverified agent report. Lists are bounded and display omitted counts. Roadmap coverage is managed Workbench issues, not an independently imported GitHub backlog.

## Boundaries
- No new API route, storage schema, credentials, network endpoint, external integrations, write permission, or provider action. The mode uses the existing instance owner snapshot; it never requests an extra snapshot.
- The mode throttles the existing periodic state refresh to about one minute and rechecks lease freshness locally. This does not replace a full deployment-specific quota review; Advanced mode keeps its existing refresh behavior.
- Repository source only. No instance workspace data, credentials, private upstream source history, screenshots of real work, packaging/signing keys, production deployment or update feed.
- Native integration is compile-qualified; physical device interaction requires separately authorized testing. Public experimental preview is not a production release.

## Qualification
Run `npm test` and the synthetic browser test:
```sh
CHROMIUM_PATH=/path/to/chromium node scripts/qa-manager-office-experimental.mjs
```
The browser test uses a disposable local fixture and checks desktop, portrait, tablet, phone, and narrow viewports, exact existing review navigation, Advanced fallback, zero state writes, and zero external requests. For native source qualification, typecheck the Swift sources without launching or installing an app.

No Workbench skill contract or agent execution workflow changes; this is an owner UI presentation experiment.
