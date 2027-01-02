---
shape: session-learning
category: meta
purpose: Reusable takeaway extracted from a live session with causal Before -> Feedback -> After evidence.
---

<!--
SELF-CONTAINED & SCANNABLE CHECKLIST:
- Reader was NOT in the session: follow strict causal order in ## Context:
  1. What existed (Before): the actual concrete code, report, PR body, command output, or screenshot (`![Before](../artifacts/before.png)`) the user reacted to — never abstract `{{...}}` template placeholders.
  2. Feedback / Conversation: one blockquote per turn, bold speaker labels, preserve exact wording AND multi-line structure (paragraph breaks, nested `-` bullets, or indented trees as nested lists — never flatten into one paragraph; light typo fixes and `[...]` trimming allowed), <=4 turns.
  3. What changed (After): focused `diff` or `After` code/report/screenshot (`![After](../artifacts/after.png)`).
- Metadata in table (<=5 rows), never jammed into prose paragraphs.
- Code: `file:lines` header, real lang tag or `diff`, <=20 lines (+/-3 lines context).
- Lightweight visual/text evidence belongs in Git-tracked `../artifacts/<file>` (never gitignored `../attachments/` or `../local/`).
- References: real external URLs, `../artifacts/<file>`, or published wiki article paths (relative from `.meta/records/`) only.
-->

## Summary

One to two sentences stating what triggered this learning and the rule or pattern it establishes.

| Field | Value |
| --- | --- |
| **Project** | `<repo-or-domain>` |
| **Trigger** | `<one-line task, symptom, or user correction>` |
| **Session** | `<harness>` `<short-id>` (`<YYYY-MM-DD>`) |

## Context

### What existed (Before)

`path/to/file.ts:42-51`

```ts
// Exact code, report excerpt, or agent proposal the user was looking at (<=20 lines)
```

<!-- Optional lightweight visual artifact stored in `<slug>/.meta/artifacts/`:
![Before state](../artifacts/before.png)
-->

### Conversation

> **User:**
> Verbatim user request or correction reacting to the state above (light typo fixes and `[...]` trimming allowed; never paraphrase).

> **Agent (unverified):**
> Short verbatim reply only when needed to understand the next turn.

### What changed (After)

`path/to/file.ts:42-51`

```diff
- prior or faulty implementation
+ corrected implementation
```

<!-- Optional updated visual or report artifact stored in `<slug>/.meta/artifacts/`:
![After state](../artifacts/after.png)
-->

## Implication

Generalized rule, trade-off, or reusable recipe in Simple English. Use `###` subheadings, tables, Mermaid diagrams, or short generalized snippets when helpful. Never list updated articles here.

## References

- [PR, commit, or documentation title](https://example.com)
- [Related wiki article](../../../../<topic>/<slug>/index.md)
