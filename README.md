# Workbench

A private, agent-neutral workspace for managing projects, reviewing work, and recording evidence-backed decisions. Use it from a browser on desktop, tablet, or phone, or connect the native macOS client to a supported service. Workbench coordinates people and agents; it does not replace source control or run external jobs itself.

## Get Started

### 1. Private ChatGPT Site (Recommended)

For an always-available personal workspace and ChatGPT agent integration, deploy the actual app as an owner-private, server-backed ChatGPT Site. You need the Sites capability, Node.js 22.16+, a separate Site source checkout, and permission to create and publish an owner-private Site with D1 storage and MCP enabled.

1. Follow [ChatGPT Sites Setup](docs/sites-hosting.md) to register a new private Site, configure its exact source and authenticated owner, and build the Worker.
2. Publish using the supported Sites workflow and verify the live owner-only URL, durable database and MCP readiness. A fresh workspace is empty; demonstration records belong in a separate test Site.
3. Open your Site, register projects using their stable provider IDs, and enable **Agent Access** only for projects whose work is not managed by another workspace.

### 2. Standalone Local / Native App

From a fresh clone of this repository, install dependencies and start a real empty local workspace:

```sh
npm ci --ignore-scripts
npm start
```

Open `http://127.0.0.1:8765`. The service binds only to loopback, with default storage at `private/state.json` and its SQLite companion. Use `npm start -- --data /absolute/private/state.json` for your own private data directory. Keep both storage artifacts and use the documented backup procedure.

On macOS 14+ with Xcode command-line tools, build the native app with `zsh mac/build.sh` and launch `open mac/build/Workbench.app`. It connects to the same local service by default. See [macOS Client Setup](mac/README.md) for supported remote connections and authentication. The ChatGPT Site uses its browser and MCP identity; native owner API access is not currently supported. See the [verified managed Site connection boundary](docs/native-managed-site-auth.md).

For independently hosted remote access, follow the [Cloudflare Access / D1 Setup](docs/deployment.md). Do not expose the local server publicly. For a fictional demonstration, stop the local app first and use `npm run demo` instead; it does not contain your real workspace data.

## How Workbench Works

| Area | Use It For |
| --- | --- |
| Command Deck | See owner attention, actual worker status, current work, and the next action. |
| Projects | Register stable source identities, inspect issue/PR/check links, and safely shelve or resume projects. |
| Issue Library | Request work, revise draft issues, attach private evidence, adopt verified existing issues without recreating them, and manage compatible batches in the ordered queue. |
| Review Studio | Review exact PM showcases, give actionable feedback, answer questions, and compare verified private visual options using stable short review references and immutable visual IDs. Grades are optional and independent of approval. |
| Activity | Retain attributed historical records, decisions and evidence links. |
| Request Issue | Use the global plus to create an immutable intake and reviewable issue draft; no provider issue is created before approval. |
| Development Field Guides | Navigate current and historical screen evidence, orientations, pages and stable references. |

There are **two routine approval gates**:

1. **Issue Draft Approval** — the PM approves the exact proposed issue and its source identity. A scoped adapter may then materialize the issue using the one-attempt receipt contract. Queue selection is not worker execution.
2. **PM Testing Approval** — the PM reviews an exact candidate, linked issue/PR where applicable, what changed, what to test, verification and supporting attachments. Request Changes preserves history and requires a new exact candidate. Approval enables only the defined, independently authorized expected-head merge path after required checks. Workbench’s own release policy permits its normal verified merge followed by deployment of current main; other projects retain their own release authority. See [delivery policy](docs/delivery.md).

Agents can report work and submit scoped evidence or requests without taking either owner decision. Actively Working requires an actual fresh worker lease; expired or unverified evidence is not proof. Shelving preserves history and waits for any worker to acknowledge a safe stop/checkpoint. No automatic external actions, credential grants, duplicate ownership, or private-data import occurs merely by connecting a workspace. See [Using Workbench](docs/usage.md) for status, private files, Guides and verification details. For hands-on testing, use the separate [disposable private Canary](docs/canary.md), pinned to the exact candidate; do not seed or reset Production.

## Documentation

| Topic | Documentation |
| --- | --- |
| Deploy and connect | [Private ChatGPT Sites](docs/sites-hosting.md) · [Cloudflare Access](docs/deployment.md) · [Native macOS](mac/README.md) |
| Project ownership and queue | [Registry and Worker Lifecycle](docs/lifecycle.md) · [Issue Intake and Managed Queue](docs/pipeline.md) · [Existing Issue Adoption](docs/adoption.md) · [Delivery and Batching](docs/delivery.md) |
| Reviews, private attachments, Guides and troubleshooting | [Using Workbench](docs/usage.md) |
| Agent integration | [API](docs/api.md) · [Reporting Protocol](docs/reporting.md) · [Decision Inbox](docs/decisions.md) · [Workbench Skill](https://github.com/Broville/skills/blob/main/skills/software-dev/workbench/SKILL.md) (canonical Broville Skills) · [Local Reporter Guide](skills/workbench/SKILL.md) |
| Storage and recovery | [Persistence, Backup and Rollback](docs/foundation.md) · [Migration Readiness](docs/migration-readiness.md) |
| Validation | [Disposable Canary](docs/canary.md) · [Current Test Workflow](.github/workflows/verify.yml) · [Local and Browser QA](docs/usage.md#validation-and-fictional-qa) |

License: [MIT](LICENSE). Source and fictional test assets are public; personal identities, credentials, private workspace records and attachments are not.

## REST API

The self-hosted optional owner-managed [REST API v1](docs/rest-api.md) supports independent personal keys and scoped service accounts. The [OpenAPI reference](docs/openapi.json) defines the endpoints and explicit human-only boundaries. Disabled by default.
