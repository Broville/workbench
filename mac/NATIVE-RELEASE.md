# Native Client Updates

Native client build numbers are independent of Site deployments and workspace revisions. The bottom-right version opens the update panel; the primary service connection remains on the left. An eligible signed release displays **Update Available**. Opening the panel or the bounded periodic check downloads only the signed manifest, never an executable. Explicit **Update** revalidates the exact offer, verifies the archive and signed app, atomically swaps the app bundle on its current writable volume, retains the prior verified bundle, and relaunches. The panel reports the retained prior app path; no workspace data, preferences, or service credentials are migrated. On relaunch failure the updater attempts the same atomic swap back; if rollback itself fails the prior bundle remains at the reported recovery path. A crash during replacement leaves both complete bundles on disk. No automatic cleanup deletes the retained prior app.

## Existing Distribution Boundary

The ordinary repository CI build is **ad-hoc signed**, build 11 at this writing. It intentionally cannot download or install native updates. No approved Developer ID signing identity, notarized artifact, trusted manifest public key, or immutable official native release was established in this change. A first trusted native installation requires an independently authorized signing/distribution process and user-authorized installation of that signed client. This is not a reason to bypass Gatekeeper, install untrusted tools, create credentials, pay for an account, or distribute an unsigned executable. The app shows the real unavailable state until trusted prerequisites exist.

## Prepare An Authorized Native Release

Only after exact native candidate QA and owner PM approval, verified ordinary merge and exact qualified current main:

1. Confirm the official `Broville/workbench` canonical repository, merged source/tree, qualified main checks, native compatibility and actual authenticated owner PM receipt. Keep the exact receipt and release evidence in a private file, not the public repo. The preparation script checks the offline binding; only independently verified authentic records establish authority.
2. Choose a fresh independent monotonic native build number and semantic display version. Check all existing official native release tags. Do not reuse build numbers or modify signed artifacts for an existing build.
3. On an authorized macOS distribution environment with the already-approved Developer ID certificate, existing notarization capability, approved Ed25519 manifest public key, and matching Apple Team ID, run the distribution build. These are requirements, not a request to introduce credentials or new tools. Use a clean fresh canonical checkout and approved main SHA. For example, set the documented nonsecret identity fields and opt into the distribution build:

   ```sh
   WORKBENCH_NATIVE_DISTRIBUTION=1 \
   WORKBENCH_NATIVE_SIGN_IDENTITY='<existing authorized Developer ID identity>' \
   WORKBENCH_NATIVE_TEAM_ID='<approved 10-character Apple Team ID>' \
   WORKBENCH_NATIVE_PUBLIC_KEY='<approved 32-byte Ed25519 public key, base64>' \
   WORKBENCH_NATIVE_VERSION='<new native x.y.z version>' \
   WORKBENCH_NATIVE_BUILD='<new native build integer>' \
   WORKBENCH_NATIVE_SOURCE='<verified current main SHA>' \
   zsh mac/build.sh
   ```

   The normal build does not read or enable these fields. The distribution build checks exact local canonical main and embeds its SHA, immutable client identity and approved public trust roots into the signed bundle. Run the normal native qualification and use the existing authorized Apple notarization procedure to notarize and staple the exact signed bundle. Do not perform distribution when the certificate, key, notarization or approved native policy is unavailable.

4. Prepare an artifact and exact detached manifest payload from the signed, stapled app. The input receipt has `{review,release}`, where `review` is the actual exact authenticated native PM review and `release` is the actual merge/qualification evidence from that same issue. The script checks required canonical merge ancestry, tree and qualification receipts, fresh official remote main, all existing official native build tags, Apple Team/bundle signature, Gatekeeper, stapled notarization and architecture. Supply the prior signed manifest. The first distribution may instead use a separately verified initial ad-hoc identity `{"firstTrustedRelease":true,"build":11,"basis":"audited-ad-hoc-build-11"}`; official native tags still prevent reusing that or a newer published build.

   ```sh
   node mac/native-release.mjs prepare mac/build/Workbench.app PRIVATE_RECEIPT.json PRIOR_NATIVE_MANIFEST.json NEW_OUTPUT_DIR arm64 RELEASE_NOTES.txt
   ```

   Use the actual verified architecture; `universal` requires both slices, not a relabelled single-architecture binary. Output contains `Workbench-<architecture>.zip` and exact `manifest.payload.json`. The script never publishes. It rejects stale source, same/older builds, unsigned/incompatible/unnotarized app, tampered provenance or unauthorized repository URL.

5. Using the independently authorized **existing** offline Ed25519 manifest signing mechanism, sign the exact payload bytes to a detached 64-byte signature (the private key never enters this script, app, Git, command history, or output). Verify and seal with the approved pinned public key:

   ```sh
   node mac/native-release.mjs seal NEW_OUTPUT_DIR DETACHED_SIGNATURE.bin APPROVED_PUBLIC_KEY_BASE64
   ```

   This verifies the signature, release identity, exact ZIP size and hash. It outputs `workbench-native.json`. Do not publish the unsigned payload as a manifest.

6. Only under actual authorized native distribution, publish the completed ZIP and authenticated manifest as official immutable versioned GitHub release assets on tag `native-v<version>-<build>` in **Broville/workbench**. Mark the qualified native release as latest for the manifest lookup; do not replace a prior release, reuse its build number, publish a PR candidate, expose a private Site archive/credential, or issue arbitrary approval claims. Verify official live release URL, manifest signature and exact SHA-256 artifact identity against the approved release. The app reads the fixed official latest manifest path, validates its Ed25519 envelope and exact versioned artifact path, and permits redirects only to official repository releases and the GitHub release asset CDN. HTTPS alone or an unsigned checksum is insufficient. No signing credentials are provisioned or real release published by this implementation.

## Verify And Recover

The native self-test uses ephemeral synthetic Ed25519 keys and data and isolated dummy app directories to demonstrate exact manifest validation, same-build conflict and downgrade rejection, incompatible OS/architecture, corrupt or truncated archive, unsigned candidate rejection, atomic replacement and rollback. Portable tests cover manifest and exact current-main PM provenance. Actual signed and notarized distribution, OS Gatekeeper acceptance, real installation and real relaunch require established distribution trust and a dedicated isolated approved candidate; they are not implied by the synthetic proof.

When a prior-app path is shown, preserve it. If manual recovery is ever needed, quit both clients and use the retained known-good signed app, verify its signature/source/build first, and restore with the user's authorization. Never replace or delete a different app or workspace data.
