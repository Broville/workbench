# Workbench native macOS client

A native SwiftUI/AppKit front end for the agent-neutral Workbench API, not a WebView. For current work areas and two-gate workflow see [Using Workbench](../docs/usage.md). This client is standalone and uses the same service revision as the web app, no independent work database.

## Launch

Run from macOS 14+ with Xcode command-line tools, after starting the shared local service per [root README](../README.md#2-standalone-local--native-app). The existing private ChatGPT Site uses its own browser/MCP identity. Native owner API access to the managed Site is not currently supported; see [the verified connection boundary and future requirements](../docs/native-managed-site-auth.md). Loopback and separately configured Cloudflare Access services remain supported:

```sh
cd mac
./build.sh
open build/Workbench.app
```

The local bundle is ad-hoc signed and includes Workbench.icns from the shared approved two-tone raster D4 mark (bundle icon defaults to violet). Its default service is http://127.0.0.1:8765. It attempts a read when opened. Use **Connection** to enter a base URL (HTTPS for remote, HTTP only for loopback) and optional token. The base URL alone is stored in local UserDefaults. Token goes into an actual SecureField, held in memory for this app session only; no embedded secret, no token in preferences or logging. Ordinary tokens use Authorization: Bearer. Three-field base64url JWT values use Cf-Access-Token for Cloudflare Access. Tokens are attached only to the configured same origin; HTTP redirects are not followed, and external HTTPS media requires explicit load. For an HTTPS Cloudflare Access-protected service, click **Sign in with Cloudflare** to start the installed official cloudflared login. It opens the browser for the user and obtains a JWT only after the user completes sign-in; no automatic auth. The app invokes an explicit known executable (/opt/homebrew/bin/cloudflared or /usr/local/bin/cloudflared) with structured arguments and no shell, discards diagnostic stderr, validates bounded JWT-shaped stdout, and connects to the chosen origin. Cloudflared's documented token cache uses a private temporary HOME/XDG directory for this invocation, removed after completion, failure, timeout, cancel or normal quit. The app retains the token in memory only and does not change existing Cloudflare CLI credentials. An abnormal process kill/crash may leave a permissions-restricted temporary cache until OS cleanup; the external browser's own sign-in cookies are managed by the browser. Sign-in expires after 3 minutes; cancel terminates our helper, not the user's browser. If cloudflared is unavailable, manual secure token input remains available for those supported services. Known managed ChatGPT Site origins show Browser Access Only and an exact browser link; they never send a token or invoke Cloudflare login.

## Work areas

- **Command Deck:** pending review decisions, current worker leases and stale/unknown states, captures and reported activity. Disconnected indicator and last synced revision are explicit. No fake work status.
- **Projects:** project objective, source link, workstreams and review links; register projects and use Request Issue; workstreams are pipeline-managed and exact legacy orphans may be removed with retained audit.
- **Review Studio:** native candidate media, explicit choice, A++ through F (or optional blank) grade, notes and recorded decision. Agent-originated reviews and workshops. A review decision never authorizes deployment, commands or tool execution.
- **Activity:** read the reported event and optional evidence pointer. Reported proof links do not verify work themselves.
- **Capture:** create a note with optional project association, only reports save after a successful API revision. No implicit task creation.
- Menu bar has a monochrome template mark; its button opens the native window. Closing the window leaves the app available; Cmd+Q quits.

Writes bind exact target/action preconditions. Unrelated changes can reconcile automatically; a genuine scope conflict refreshes and requires renewed confirmation. Disconnection preserves last in-memory snapshot as stale read-only, writes disabled. No persistent owner task data, credentials or endpoints in source. Image decoding is native; same-origin image files are fetched automatically, external HTTPS images only via explicit click, and other schemes rejected. Unsafe SVG types/actions and unsupported/oversized images show unavailable rather than rendering raw HTML. The server is responsible for action validation.

## Verify

```sh
./build.sh
build/Workbench.app/Contents/MacOS/Workbench --self-test
build/Workbench.app/Contents/MacOS/Workbench --access-test
build/Workbench.app/Contents/MacOS/Workbench --render-proofs
```

For the end-to-end integration checks, start a **disposable generic demo service** at a distinct port and state file (do not use the owner's actual state):

```sh
# From the repository root, use a new nonexistent disposable data path:
node server/local.mjs --demo --port 8766 --data .tmp/native-test-new.json
# From mac/ in another terminal:
build/Workbench.app/Contents/MacOS/Workbench --hidden-smoke http://127.0.0.1:8766
build/Workbench.app/Contents/MacOS/Workbench --live-test http://127.0.0.1:8766
```

15 native core tests; 11 synthetic local Cloudflare process/argument/auth/cancel/cache-cleanup tests; 3 actual native hidden window/API/media assertions; 8 real API GET/action/conflict assertions against isolated generic data passed. Six labeled offscreen fixture views including narrow 1050-point review. All UI proofs use generic illustrative fixtures, not actual activity, owner data or service decisions. Interactive SwiftUI uses the same views; offscreen rendering substitutes static text for platform-backed TextEditor and scroll clips. No visible launch or actual real user interaction was performed; real OS keyboard/mouse interaction, real Cloudflare browser login/remote token and accessibility assistive-tech remain unverified. See evidence/*.txt and proofs/*.png. Screenshot files contain only fictional Atlas/Field Notes examples.

Cloudflare CLI reference: `cloudflared access login --help` documents the browser flow, JWT-only output with `--no-verbose`, and CLI local token cache. Upstream cache behavior: https://github.com/cloudflare/cloudflared/blob/master/token/token.go . Real sign-in was not invoked during tests.

See [structured foundation](../docs/foundation.md) for v0.5 server compatibility and status observation semantics. The native client continues using the existing bounded owner API; v2 paging is not yet wired into UI navigation.

v0.6 adds stable project registration/editing, server-derived project lanes and scoped worker control requests. Native CI uses a disposable synthetic lifecycle fixture; no actual worker execution or production migration is implied. See [lifecycle contract](../docs/lifecycle.md).

The Issue Library (v0.7) uses the same owner-authenticated service and revision CAS as web: durable Request Issue, exact draft review/feedback/revision, verified records and managed queue controls. The local fictional pipeline fixture exercises native HTTP without real credentials or provider mutations.

For the native version control, trusted distribution prerequisites and signed updates, see [Native Client Updates](NATIVE-RELEASE.md).
