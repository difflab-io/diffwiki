---
shape: session-summary
category: meta
purpose: Local-only end-of-session digest with verbatim user requests, observed outcomes, and raw attachments.
---

<!--
LOCAL-ONLY RECORD (stored under gitignored `.meta/local/records/`).
- Put bulky raw harness transcripts or logs under `.meta/attachments/YYYYMMDD-<slug>/` and link them under `## References`.
- Format dialogue turns as separate blockquotes with bold speaker labels (`> **User:**`).
- Never paraphrase human quotes; light typo fixes and `[...]` trimming are fine.
-->

## Summary

One to two sentences stating the session goal and outcome.

| Field | Value |
| --- | --- |
| **Project** | `<repo-or-path>` |
| **Harness** | `<claude-code | antigravity | codex | cursor | opencode | goose | pi | aider>` |
| **Session** | `<session-id>` (`<YYYY-MM-DD>`) |

## Context

### Verbatim user requests

> **User:**
> Exact user request (never paraphrased).

### Key actions and observed results

- `<command or change>` — exact observed outcome.

## Implication

Conceptual takeaway or reusable guideline extracted from this session.

## References

- [Raw session transcript or attachment](../attachments/YYYYMMDD-slug/transcript.jsonl)
- [Related PR or commit](https://example.com)
