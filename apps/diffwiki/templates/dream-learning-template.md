---
shape: dream-learning
category: meta
purpose: Self-contained provenance for a maintenance rewrite, consolidation, or deprecation by dw-dream.
---

<!--
SELF-CONTAINED & SCANNABLE CHECKLIST:
- Never write "Not repeated; see linked record." Carry forward the load-bearing quote and snippet inline.
- Metadata in table (<=5 rows), never jammed into prose.
- Quote triggering evidence verbatim (`> **User:**` or `**Source:**`).
- Show causal Before -> Feedback -> After: triggering evidence, focused `diff` snippet (<=20 lines) with file path header, and optional `../artifacts/<file>` screenshots.
- References: real external URLs, Git-tracked `../artifacts/<file>`, or published wiki article links only. Never link gitignored `.meta/local/` or broken sibling `.meta/` files.
-->

## Summary

One to two sentences stating the maintenance change and observed result.

| Field | Value |
| --- | --- |
| **Action** | `<rewrite | consolidation | deprecation>` |
| **Trigger** | `<lint failure, user steering, or duplicate articles>` |
| **Result** | `<observed lint or structural outcome>` |

## Context

### Triggering evidence

> **User:**
> Verbatim user request, review quote, or primary evidence excerpt (light typo fixes allowed; never paraphrase).

### Patch summary

`<article-slug>/index.md`

```diff
- prior structure or stale guidance
+ updated structure or consolidated guidance
```

## Implication

Conceptual maintenance rule or generalized pattern extracted from this change. Never list updated articles here.

## References

- [Related PR, commit, or upstream doc](https://example.com)
- [Related wiki article](../../../../<topic>/<slug>/index.md)
