# Responsive Layered Views
## Pre-Change Inventory

| Surface | Previous Pattern | Replacement |
| --- | --- | --- |
| Projects (web) | Project Details And Controls disclosure | Select the project name or card; one overlapping project layer preserves the list and scroll position. |
| Projects (web/native) | Worker Task And Evidence, workstreams, and reviews disclosures | Clearly titled sections inside the project layer, not additional nested expansion controls. |
| Issue Library (web/native) | Source And Exact Draft disclosure | Explicitly named detail layer/sheet with same original source, draft, approval and receipt. |
| Activity (web/native) | Milestone disclosure and related history | Named detail layer on web and existing native secondary pane, with readable related history inside. |
| Today (web) | Inert recent milestone summaries | Same single activity detail view, not an accordion. |
| Field Guide (web) | Release and capture provenance disclosures | Explicit named responsive dialogs; release notes remain separately available. |
| Projects (macOS) | Persistent split detail pane | Dismissible overlapping detail view, preserving selected project and list. |
| Review Studio, Capture, Queue Settings, Agent Access, native Connection | Already dedicated screens or explicit dialogs, not accordions | Retained; generic native form sheet now scrolls internally. |

The web detail dialog owns focus while open, keeps underlying list scroll, and the existing action form temporarily replaces it; Back returns to the detail view. Escape and visible Close dismiss it. Phone layouts fill available height; desktop/tablet layouts retain an overlapping context. All data, provider identity, review approvals, worker lifecycle, queue, shelving and access rules are unchanged. Existing Field Guide captured content and provenance remain immutable.

The app-wide regression includes six browser profiles in `scripts/qa-layered-browser.mjs`, existing workflow browser suites, both Field Guide orientation paths and native hosted build/self/access/hidden/live/Guide checks.
