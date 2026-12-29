# Standalone Private ChatGPT Site Hosting

Deploy the real Workbench web app and shared Worker API, not a static preview or an imported workspace. Each Site has an independent durable D1 database, authenticated owner and separately controlled agent access. The generic [Cloudflare](deployment.md) and [local/native](../README.md#2-standalone-local--native-app) modes are unchanged.

## Prerequisites

- A ChatGPT account with the supported Sites plugin/tools and permission to register and publish an owner-private Site. Check live Sites capabilities for Worker hosting, D1 and Site MCP before proceeding; availability depends on the hosting environment.
- Node.js 22.16+, Git and a clean, separate private Site source checkout. Use the desired immutable commit from this public repository. Never copy another workspace's data or credentials into the checkout.
- The intended owner must be able to sign in to the Site. No external provider credentials are needed to deploy Workbench itself.

## A. Register And Prepare

1. In the Sites tools, register a **new**, owner-private server-backed Site (or identify the existing exact Site for an update). Confirm its access settings with `get_site`: only the intended owner, no other editors, viewers or external visitors. Preserve the returned project ID and source repository access. Resolve any uncertain registration before retrying.
2. Follow the installed Sites skill's supported source workflow to open the private source checkout using the returned source credential. Copy the exact Workbench source from the chosen immutable public commit into the private checkout, excluding Git metadata, unrelated artifacts and any private data; preserve the Sites checkout's own Git identity. The private repository and public project are distinct. Credentials belong only in session memory and are passed to the supported helper through stdin, not exposed in logs, arguments or files.
3. In the private checkout, create or preserve `.openai/hosting.json`. Use the actual returned Site ID, D1 binding `DB` and MCP capability; omit `static` for a Worker build:

   ```json
   {"project_id":"<SITE_PROJECT_ID>","d1":"DB","capabilities":["mcp"]}
   ```

4. Create `.openai/workbench-site.json` in that private checkout only. Set the verified owner's email and the full 40-character upstream source commit (not a shortened SHA or the separate Site repository's commit):

   ```json
   {"ownerEmail":"owner@example.test","sourceCommit":"<40-HEX-UPSTREAM-COMMIT>"}
   ```

   The Site dispatch-authenticated principal is the authority; an email value alone does not authenticate a request. The first matching authenticated principal pins the Site-scoped owner ID in that instance's D1 database. A different or absent principal fails closed. Never publish a real owner identity, Site ID, private configuration or any deployment credentials in this public repository.

## B. Build, Package And Publish

Run in the prepared private checkout:

```sh
npm ci --ignore-scripts
npm test
node scripts/build-sites.mjs
```

The build emits `dist/server/index.js` (Worker ES module, protected assets embedded), `dist/.openai/hosting.json`, and the D1 migration source under `dist/drizzle/`. The tracked root `drizzle/` contains the **ordered SQL migration and `meta/_journal.json`**. Keep both; append subsequent migrations rather than rewriting applied ones.

Use the officially installed Sites source helper to validate/package the checkout and commit/push its private Site source. Its entry point is `node <plugin-root>/scripts/site-workflow.mjs --project-id <SITE_PROJECT_ID>`; follow the current installed skill for the supported launch and stdin credential/source/commands/archivePath contract (the plugin root is environment-specific). Pass the exact build commands as needed; do not inject or expose credentials in a shell. Use the helper-returned full Site source commit SHA and unchanged absolute deployment archive for publication.

**Critical preflight:** the Sites packager copies the tracked root migration directory into `dist/.openai/drizzle/` in the deployment archive. Inspect the archive before publication:

```sh
tar -tzf "$SITE_ARCHIVE" | grep -E 'dist/(server/index.js|\.openai/(hosting.json|drizzle/))'
```

Here `SITE_ARCHIVE` is the absolute verified path returned by the helper. Require these files at minimum:

- `dist/server/index.js`
- `dist/.openai/hosting.json`
- `dist/.openai/drizzle/0000_workbench.sql`
- `dist/.openai/drizzle/0001_review_ids.sql`
- `dist/.openai/drizzle/0002_canary.sql`
- `dist/.openai/drizzle/meta/_journal.json`

A build with only `dist/drizzle/` is **not** sufficient for this host. A publication may report success while its actual DB has no tables and the app returns a server error. Verify the packaged sidecar and journal, not merely a successful bundling command.

Use `save_version_and_deploy_private` with the exact Site `project_id`, helper-returned private `commit_sha` and archive. Retain the saved version and deployment IDs. Poll `get_deployment_status` for that deployment until terminal success; resume the original saved version on an unchanged retry rather than registering another Site. When source or schema changes, build/package an exact new version and preserve the same database. Never point this Site at another Workbench's database.

## C. Verify Live Behavior

- Re-read `get_site` for the actual live URL, owner-only access and current MCP connection. Publication status is necessary, not proof that authentication or stored operations work.
- Inspect `read_database_overview` for the actual `DB` binding. At the current schema, expect 14 `workbench_*` tables: state, metadata and typed records, pipeline, structured review, Guide, attachment records, upload sets/chunks/verified, review IDs, Canary seed marker, Site owner and agent grants. Missing tables mean the deployment is not ready; correct the migration package instead of writing instances by hand.
- Open the actual live Site as the intended owner. Confirm **Connected**, navigation and an empty project registry for a fresh workspace. Confirm denied access for absent or mismatched authentication through supported checks. An authenticated session's `list_projects` should report revision 0 and no projects before real registration; the public product does not have a universal deployed URL.
- For write qualification, use a **separate owner-private QA Site** with its own D1 binding and fictional records. The [disposable Canary setup](canary.md) initializes an exact seed generation; Production must omit the canary configuration entirely. Register a fictional local project, create an Issue Request, attach a small original JPEG/PNG, verify preview/download, approve the local draft, and verify the active request clears and the open item retains its private attachment. Reload, then republish the **identical saved QA version**, and check the record and actual downloaded bytes again (compare SHA-256 to the original). This demonstrates live persistence beyond a successful HTTP response. Do not populate the real fresh workspace with demonstration data. For an existing Site, compare before/after private project identities, grants, review and attachment references, database binding, owner-only access and live source provenance; retain the previous immutable version and use authorized data recovery if necessary. An immutable release is not a database backup.
- On a failed upload or disconnected view, inspect actual error/status and Workbench source and deployment version; diagnose using `get_site_worker_logs`, the D1 overview, and exact source tests. Never bypass owner auth or expose actual DB rows, credentials or attachments to public tooling. See [operational troubleshooting](usage.md#troubleshooting).

## D. Use The Workspace And Agent Access

Open the private Site, sign in through ChatGPT, register the canonical project identity and make a Request Issue. The two routine approvals remain owner decisions in the browser.

Use **Agent Access** to explicitly enable reporting, scoped issue intake, evidence and private agent attachments for an exact project/provider identity. All grants start disabled and are invalidated if their source identity changes. Enable only after confirming there is no competing managed workspace or owned task; revoke when no longer required. A project registration alone grants no agent access.

The Site MCP is a separate owner-authenticated interface; use the published connection returned by `get_site` with MCP details when the platform supports it. `list_projects` provides scoped registry/status and grant flags; `get_project`, `request_issue`, `report_project`, and evidence attachment tools require exact enabled project scope. Verify permitted and denied paths in a separately authorized fictional QA project; do not claim grant-dependent live operations if only the local adapter tests ran. MCP does not submit owner approvals, transfer ownership, supply provider credentials or execute arbitrary commands.

External provider creation/merge/release needs independently authorized provider access and exact receipt rules. Reuse an existing issue only through [receipt-only adoption](adoption.md). Enabling Agent Access does not launch a worker, claim an existing task, synchronize another Workbench's live status, or import its records. A new Site starts empty; private cutover requires separate, reviewed migration and rollback. Use the [storage and recovery instructions](foundation.md) and [migration limits](migration-readiness.md) before any import.
