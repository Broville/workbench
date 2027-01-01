# Manager’s Office patch notes (experimental)

Patch Notes is a read-only view of the already authorized Workbench snapshot.
It makes no new provider calls, adds no polling, and never changes a project,
review, approval, release target or queue. Select a project or All projects.

## Authoring

Use the existing exact PM Review **Owner Summary** field. Opt in with this
plain-text format, without Markdown headings, links, paths, credentials,
raw receipts, secrets, or private source material:

    Patch notes
    Added: A new owner-facing view.
    Changed: The status wording is clearer.
    Fixed: A duplicate entry no longer appears.
    Removed: An obsolete control.
    Security: Authentication checks are stricter.

Only include meaningful reviewed outcomes. One line per outcome, any of the
five categories; 240 printable characters maximum per line, up to 20 lines
within the existing 1,600-character summary. Duplicated outcomes in conflicting
categories must be reconciled; unsafe or malformed blocks are withheld.
The parser does not infer a changelog from issue titles, raw worker output,
review changes, commit messages, or missing notes. An approved revision must
retain the matching immutable owner-summary copy in its decision. Batch
companions contribute only their matching explicit member summaries.
The skill can draft compatible text but cannot approve or publish it.

## Delivery meaning

- **Candidate:** the exact current review, not verified as merged or shipped.
- **Source merged:** exact typed merge evidence; deployment not established.
- **Source delivery verified:** source-only distribution evidence; not live
  deployment or installation.
- **Live delivery verified:** exact typed historical target evidence, including
  required protection/health fields. Does not attest current live state,
  actual device installation, or subsequent rollback. Prior rollback reference
  retention is not execution of a rollback.
- **Evidence-only review:** no code change inferred.

Version labels use recorded source/candidate commit prefixes; no semantic
version number is fabricated. Dates are the retained evidence observation
dates (review date for candidates), not inferred rollout dates. An absent
explicit summary or missing evidence means changes are unknown, not unchanged.
Incomplete, stale, ambiguous or cross-project records never gain stronger
delivery status. Exact duplicate delivery records group; duplicate change
outcomes deduplicate, conflicting category claims are withheld. Keep bounded
recent results; older omitted records remain in Advanced review history.

Only internal links to existing exact review evidence are exposed. Patch notes
are plain-text display, not an authorization or release workflow. Existing
approval and production controls remain authoritative. The native Mac interface
and actual installation records are not modified by this change.
