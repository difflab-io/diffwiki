---
shape: pr-learning
category: meta
purpose: Human PR, MR, or plan-revision review feedback with causal Before -> Review -> After evidence.
---

<!--
SELF-CONTAINED & SCANNABLE CHECKLIST:
- Reader was NOT on the PR: follow strict causal order in ## Context:
  1. What existed (Before): actual concrete code, test, PR body, or plan excerpt under review — never abstract `{{...}}` template placeholders.
  2. Review thread: verbatim human reviewer comment (exclude AI review comments), one blockquote per turn, bold speaker labels (`**Reviewer (@handle):**`, `**Author (@handle):**`), preserving paragraph breaks and nested bullet indentation (never flatten multi-line comments), <=4 turns.
  3. What changed (After): focused `diff` or `After` code/screenshot (`![After](../artifacts/after.png)`), <=20 lines (+/-3 lines context).
- Lightweight visual/text evidence belongs in Git-tracked `../artifacts/<file>` (never gitignored `../attachments/` or `../local/`).
- References: real PR, commit, `../artifacts/<file>`, or published wiki links only.
-->

## Summary

One to two sentences stating the human review feedback and the resulting engineering rule.

| Field | Value |
| --- | --- |
| **Project** | `<org/repo>` |
| **PR / Revision** | `<PR #N or plan revision>` |
| **Trigger** | `<one-line review concern or design correction>` |

## Context

### Code or plan under review (Before)

`path/to/file.ts:18-30`

```ts
// Exact snippet the reviewer commented on (<=20 lines)
```

### Review thread

> **Reviewer (@handle):**
> Verbatim human reviewer comment (light typo fixes and `[...]` trimming allowed; never paraphrase).

> **Author (@handle):**
> Short verbatim reply only when needed for context.

### Resolution (After)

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
