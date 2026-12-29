# Standalone Private ChatGPT Site Hosting

This deployment adapter reuses the actual Workbench web UI, Worker API, exact reducers, transaction/store and private attachment validation. It is not a fixture or a migration. Each Site receives its own durable D1 binding; owner and agent grants are local to that instance. The generic Cloudflare Access and local/native modes remain unchanged.

## Build

In a separately owned private Site source checkout, configure `.openai/hosting.json` with the actual Site project ID, `"d1": "DB"`, and `"capabilities": ["mcp"]`. Set `.openai/workbench-site.json` to the verified owner's email and exact upstream source commit SHA using the owner's private deployment context. Its shape is `{"ownerEmail":"owner@example.test","sourceCommit":"<40-hex-commit>"}`. Do not commit the actual owner email, Site identity, runtime data, or credentials to a public source repository. The owner email is an access restriction (not a credential); the Site dispatch identity is the actual verified principal. The first authenticated exact-email principal pins the Site-scoped identifier in the instance DB.

Run `npm ci --ignore-scripts` then `node scripts/build-sites.mjs`. The Worker embeds only repo-owned web assets and serves them through the existing protected API. The build emits `dist/server/index.js`, `dist/.openai/hosting.json` and ordered schema-only D1 migrations under source `drizzle/` and `dist/drizzle`; the supported Sites source packager includes the source migration sidecar at `dist/.openai/drizzle`. Append later migrations rather than rewrite applied files. Publish owner-only with the Sites workflow; never reattach another Workbench's DB.

## Using The Site

Open the private Site, sign in through ChatGPT, register only a project that is not actively managed by another workspace, and create a Request Issue. The two normal approvals remain in the browser. Use Agent Access to explicitly enable reporting, scoped issue intake, source evidence and private agent attachments for that exact project provider identity; disabled by default and invalidated when identity changes. The owner may revoke access. The same-origin browser owner API remains separate from the Site's MCP tool interface. MCP exposes project reads, intake and scoped report/attachment operations, not owner approvals, ownership transfer, direct external credentials or arbitrary external execution.

The native Mac app's existing Cloudflare Access and loopback connection modes are unchanged; a ChatGPT Site uses its own browser/MCP identity rather than copying those credentials. External provider creation/merge/release requires an independently authorized adapter and exact existing receipt rules; enabling agent access alone does not grant provider credentials or another workspace's ownership. No automatic worker launch or migration occurs. Sites platform storage/memory limits apply; oversized or resource-exhausting media can be rejected by existing validators.

For QA, use a separate owner-private Site/database with fictional project/attachment records only; production begins empty. Verify owner access, persistence across reload/redeploy, native source provenance and private attachment bytes. No public source contains owner data.
