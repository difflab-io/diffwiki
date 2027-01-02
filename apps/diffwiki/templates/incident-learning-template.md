---
shape: incident-learning
category: meta
purpose: Root-cause and fix provenance from a bug, outage, or regression with verbatim error evidence and diffs.
---

<!--
SELF-CONTAINED & SCANNABLE CHECKLIST:
- Include project, symptom, and root cause summary in the table so a reader sees the incident at a glance.
- Error logs: short verbatim snippet (<=20 lines) with command/context header.
- Fix: `file:lines` header + single `diff` fence (or labeled Before/After with real lang tags), <=20 lines. Lightweight screenshots/traces belong in Git-tracked `../artifacts/<file>`.
- References: real issue, PR, commit, `../artifacts/<file>`, or published wiki links only. Never link `.meta/local/` or `.meta/attachments/`.
-->

## Summary

One to two sentences stating the failure symptom, root cause, and fix.

| Field | Value |
| --- | --- |
| **Project** | `<org/repo or service>` |
| **Symptom** | `<observed error or broken behavior>` |
| **Root cause** | `<one-line confirmed cause>` |
| **Fix** | `<PR #N or commit sha>` |

## Context

### Observed failure

`<command or runtime context>`

```text
Exact failing log line, stack frame, or reproduction output (<=20 lines).
```

### Fix diff

`path/to/file.ts:40-52`

```diff
- faulty code or configuration
+ fixed code or configuration
```

## Implication

Generalized prevention rule or diagnostic recipe in Simple English. Use `###` subheadings, tables, Mermaid diagrams, or short checks when helpful. Never list updated articles here.

## References

- [Issue ID: Readable issue title](https://example.com/issues/1)
- [Fix PR #N and commit abc1234](https://example.com/org/repo/pull/1)
