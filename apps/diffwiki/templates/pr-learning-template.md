---
shape: pr-learning
category: meta
purpose: Human PR, MR, or plan-revision review feedback with verbatim comments and focused diffs.
---

<!--
SELF-CONTAINED & SCANNABLE CHECKLIST:
- Reader was NOT on the PR: include repo, PR/revision, and trigger in the table.
- Copy human reviewer comments verbatim (exclude AI review comments); <=4 turns per snippet.
- Dialogue: one blockquote per turn, bold speaker labels (`**Reviewer (@handle):**`, `**Author (@handle):**`).
- Code: `file:lines` header, single `diff` fence (or labeled Before/After with real lang tags), <=20 lines (+/-3 lines context).
- References: real PR, commit, or published wiki links only. Never link `.meta/local/` or `.meta/attachments/`.
-->

## Summary

One to two sentences stating the human review feedback and the resulting engineering rule.

| Field | Value |
| --- | --- |
| **Project** | `<org/repo>` |
| **PR / Revision** | `<PR #N or plan revision>` |
| **Trigger** | `<one-line review concern or design correction>` |

## Context

### Review thread

> **Reviewer (@handle):**
> Verbatim human reviewer comment (light typo fixes and `[...]` trimming allowed; never paraphrase).

> **Author (@handle):**
> Short verbatim reply only when needed for context.

### Code change

`path/to/file.ts:18-30`

```diff
- code before addressing review feedback
+ code after addressing review feedback
```

## Implication

Generalized rule, pattern, or architecture recipe extracted from the review. Use `###` subheadings, tables, Mermaid diagrams, or short generalized snippets when helpful. Never list updated articles here.

## References

- [PR #N: Readable PR title](https://example.com/org/repo/pull/1)
- [Commit abc1234: Readable commit summary](https://example.com/org/repo/commit/abc1234)
