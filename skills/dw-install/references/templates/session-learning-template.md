---
shape: session-learning
category: meta
purpose: Reusable takeaway extracted from a live session with verbatim dialogue and focused diffs.
---

<!--
SELF-CONTAINED & SCANNABLE CHECKLIST:
- Reader was NOT in the session: include brief project and trigger context in the table.
- Metadata in table (<=5 rows), never jammed into prose paragraphs.
- Dialogue: one blockquote per turn, bold speaker labels, preserve exact wording (light typo fixes and `[...]` noise trimming allowed; never paraphrase), <=4 turns.
- Code: `file:lines` header, real lang tag or `diff`, <=20 lines (+/-3 lines context).
- Excerpts: `**Source:**` line -> `>` blockquote (<=15 lines) -> optional `*Relevance:*`.
- References: real external URLs or published wiki article paths only. Never link `.meta/local/`, `.meta/attachments/`, or other wikis; keep local session IDs as inline code in the table.
-->

## Summary

One to two sentences stating what triggered this learning and the rule or pattern it establishes.

| Field | Value |
| --- | --- |
| **Project** | `<repo-or-domain>` |
| **Trigger** | `<one-line task, symptom, or user correction>` |
| **Session** | `<harness>` `<short-id>` (`<YYYY-MM-DD>`) |

## Context

### Conversation

> **User:**
> Verbatim user request or correction (light typo fixes and `[...]` trimming allowed; never paraphrase).

> **Agent (unverified):**
> Short verbatim reply only when needed to understand the next turn.

### Code change

`path/to/file.ts:42-51`

```diff
- prior or faulty implementation
+ corrected implementation
```

## Implication

Generalized rule, trade-off, or reusable recipe in Simple English. Use `###` subheadings, tables, Mermaid diagrams, or short generalized snippets when helpful. Never list updated articles here.

## References

- [PR, commit, or documentation title](https://example.com)
- [Related wiki article](../../../../<topic>/<slug>/index.md)
