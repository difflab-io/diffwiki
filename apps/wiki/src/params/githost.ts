import type { ParamMatcher } from '@sveltejs/kit';

// api -------------------------------------------------------------------------

/**
 * Match Git host segments containing a dot (for example `github.com`, `gitlab.com`).
 * Wiki slugs forbid `.` characters so `/<wiki>/<slug>` never collides with
 * `/<host>/<owner>/<repo>`.
 */
export const match: ParamMatcher = (param) => param.includes('.') && /^[A-Za-z0-9.-]+$/.test(param);
