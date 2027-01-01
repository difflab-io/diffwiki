# `app` (`apps/wiki` — SvelteKit Web App & Hono API): software architecture

## Overview

`apps/wiki` (`diffwiki-app`) is the SvelteKit 2 + Svelte 5 web application and embedded Hono `/api/*` server for browsing remembered wikis, inspecting rename-safe version history and `/meta` provenance records, searching, exploring the knowledge graph, managing drafts via HTTP APIs, and exporting fully static sites.

## Requirement

### Functional

- Serve all remembered wikis, rendered articles, folder listings, knowledge graphs, and search results through a single responsive shell that works identically in live SSR mode and static export mode.
- Render published articles from `main` by default and support viewing past commit revisions (`?rev=<sha>`) and draft branches (`?draft=1`, `?pr=<n>`, `?branch=<ref>`) inline via URL query parameters and the right-side History drawer.
- Provide a dedicated `/<wiki>/<slug>/meta` provenance route showing all `.meta/records/*.md` records inline with a nested `ON THIS PAGE` TOC and serving Git-tracked `.meta/artifacts/*` binaries checkout-free.
- Expose a composable Hono `/api/*` application (`createApiApp`) with dependency-injection hooks (`authMiddleware`, `resolveActor`, `forgeFactory`) so hosted products (such as Difflab) can mount the same API with custom authentication and GitHub App tokens.
- Keep read-only wikis and static exports strictly free of write/draft mutations (returning HTTP 403 on write endpoints when static or read-only).

### Non-Functional

- Performance: keep page navigation non-blocking by loading local graphs asynchronously in live mode and precomputing settled layouts and BM25 indexes in static exports (`<= 2000ms` load, zero `/api/*` requests).
- Maintainability: implement app-level server services (`WikiService`, `DraftService`, `SearchService`, `HealthService`) as classes accepting injectable dependencies and an optional LogTape logger, keeping pure domain logic in `libs/*`.
- Isolation: disable live-only routes (`/open`, `/[host=githost]/...`, `/api/watch`, `/api/drafts/*`, `/api/doc/*/history`) when compiled in static mode (`IS_STATIC`).

## Design

### Components and Responsibilities

```mermaid
flowchart TD
  Pages["SvelteKit Routes<br/>/, /search, /open, /[wiki]/[...slug], /[wiki]/[...slug]/meta"] --> Seam["src/lib/data-source.ts<br/>compile-time IS_STATIC seam"]
  Seam -->|"static build"| StaticJson["_data/*.json + search-index.json"]
  Seam -->|"live build"| ApiEntry["routes/api/[...path]/+server.ts"]

  ApiEntry --> Hono["server/api/app.ts (createApiApp)"]
  Hono --> Mw["middleware/{logging,error}.ts + optional authMiddleware"]
  Hono --> Routes["routes/{health,wikis,nav-tree,doc,drafts,graph,search,site,watch}.ts"]

  Routes --> WikiSvc["WikiService"]
  Routes --> DraftSvc["DraftService"]
  Routes --> SearchSvc["SearchService"]
  Routes --> HealthSvc["HealthService"]

  WikiSvc --> Core["diffwiki-core"]
  WikiSvc --> Graph["diffwiki-graph/server"]
  DraftSvc --> Core
  SearchSvc --> Search["diffwiki-search"]
  HealthSvc --> Core
```

- `src/lib/data-source.ts`: compile-time `IS_STATIC` switch choosing between live `/api/*` fetches and pre-generated `_data/*.json` files.
- `src/lib/server/api/app.ts`: composes Hono routes, logging/error middleware, optional hosted `authMiddleware`, and service instances via `createApiApp(options)`.
- `src/lib/server/api/services/{wiki,draft,search,health}.ts`: injectable service classes wrapping `diffwiki-core`, `diffwiki-graph/server`, and `diffwiki-search` with scoped LogTape loggers.
- `src/lib/components/`: Svelte 5 UI components (`ArticleBody.svelte` with Shiki-to-`CodeBlock` hydration and `file:lines` label absorption, `VersionHistoryDrawer.svelte`, `MetaProvenanceView.svelte`, `KnowledgeGraph.svelte`, `AppShell`).

### Data and Control Flow

#### Article, Revision & `/meta` Route Resolution

```mermaid
sequenceDiagram
  participant Browser as Browser / SvelteKit
  participant Route as /[wiki]/[...slug] or /meta
  participant Api as Hono /api/doc & /api/drafts
  participant Core as diffwiki-core (history.ts / site.ts)

  Browser->>Route: Navigate to /<wiki>/<slug>[/meta][?rev=|?pr=|?branch=]
  alt /meta route
    Route->>Api: GET /api/doc/:wiki/:slug/meta[?rev=|?scope=|?pr=|?branch=]
    Api->>Core: readPageRevision() or readPageMetaRecords()
    Core-->>Api: Rendered records + nested TOC + /api/doc/.../meta/artifacts/* URLs
    Api-->>Route: JSON payload (no working-tree checkout)
  else Article route with ?rev=<sha>
    Route->>Api: GET /api/doc/:wiki/:slug/revisions/:sha
    Api->>Core: readPageRevision(wiki, slug, sha)
    Core-->>Api: Immutable historical snapshot (Cache-Control: immutable)
  else Article route (published default)
    Route->>Api: GET /api/doc/:wiki/:slug
    Api->>Core: resolvePage() + async GET /api/doc/:wiki/:slug/graph
  end
```

### Interfaces and Contracts

#### Hosted DI Usage & Core Types (`src/lib/server/api/app.ts`)

```ts
import { createApiApp, type ApiAppOptions } from '$lib/server/api/app';

const app = createApiApp({
  authMiddleware: async (c, next) => {
    // Verify session or bearer token before accessing /api/*
    await next();
  },
  resolveActor: (c) => ({ username: c.get('user').login, teams: c.get('user').teams }),
  forgeFactory: (remoteUrl) => createGitHubAppForge(remoteUrl),
});

const res = await app.request('/api/drafts/eng/recipes/setup?scope=learning&topic=recipes');
```

```ts
interface ActorContext {
  readonly username: string;
  readonly teams?: readonly string[];
}

interface ApiAppOptions {
  readonly healthService?: HealthService;
  readonly wikiService?: WikiService;
  readonly searchService?: SearchService;
  readonly draftService?: DraftService;
  readonly authMiddleware?: MiddlewareHandler<ApiEnv>;
  readonly resolveActor?: (c: Context<ApiEnv>) => Promise<ActorContext | undefined> | ActorContext | undefined;
  readonly forgeFactory?: (remoteUrl: string) => ForgeAdapter;
  readonly watchHeartbeatMs?: number;
}
```

#### Hono HTTP API (`/api/*`)

| Endpoint | Contract | Runtime | Usage |
| --- | --- | --- | --- |
| `GET /api/health` | `200 { ok, state, detectedVersion, targetVersion, pendingMigrations }` | Node (Hono) | Startup/migration health check |
| `GET /api/wikis` | `200 WikiInfo[]` | Node (Hono) | List visible remembered wikis |
| `POST /api/wikis/open` | `{ url, subPath? }` → `200 { wiki, created }` / `403` (static) | Node (Hono) | Discover, clone, register remote Git wiki, invalidate graph |
| `POST /api/wikis/:slug/refresh` | `200 WikiInfo[]` / `403` (static) / `404` | Node (Hono) | Fast-forward wiki and refresh cached write permissions |
| `GET /api/nav-tree` | `200 WikiTree[]` | Node (Hono) | Sidebar navigation tree |
| `GET /api/graph` | `200 LinkGraph` | Node (Hono) | Whole-wiki link graph with precomputed layouts |
| `GET /api/site` | `200 SiteConfig` | Node (Hono) | Home cards, repo link, and copyright metadata |
| `GET /api/doc/:wiki[/*]` | `200 PageData` / `404` | Node (Hono) | Published article or directory listing |
| `GET /api/doc/:wiki/*/graph` | `200 LocalGraph` | Node (Hono) | Asynchronous per-page local knowledge graph |
| `GET /api/doc/:wiki/*/history` | `?limit=` → `200 { revisions }` / `403` (static) | Node (Hono) | Paginated rename-safe commit history on published `main` |
| `GET /api/doc/:wiki/*/revisions/:sha` | `200 PageRevisionSnapshot` (`immutable` cache unless legacy disk) | Node (Hono) | Historical article snapshot + `.meta/records/` at `sha` |
| `GET /api/doc/:wiki/*/meta` | `?rev=&scope=&topic=&pr=&branch=` → `200 PageMetaRecordsResult` | Node (Hono) | All rendered provenance records for published, historical, or draft view |
| `GET /api/doc/:wiki/*/meta/artifacts/*` | `?rev=&scope=&topic=&pr=&branch=` → binary/text bytes + MIME type | Node (Hono) | Checkout-free streaming of Git-tracked `<slug>/.meta/artifacts/*` |
| `GET /api/drafts/:wiki` | `?scope=&topic=&fetch=` → `200 DraftListResult` | Node (Hono) | Active personal and rolling learning drafts + overlap metadata |
| `GET /api/drafts/:wiki/*` | `?scope=&topic=&pr=&branch=` → `200 DraftPageSnapshot` | Node (Hono) | Scoped draft markdown, `baseSha`, and branch/PR metadata |
| `PUT /api/drafts/:wiki/*` | `{ title?, body, tags?, selector?, baseSha?, message? }` → `200` / `403` / `409` | Node (Hono) | Commit draft update with `baseSha` optimistic concurrency |
| `DELETE /api/drafts/:wiki/*` | `?scope=&topic=&pr=&branch=` → `200 DiscardResult` | Node (Hono) | Discard draft article (auto-closing empty learning PRs) |
| `POST /api/drafts/:wiki/*/publish` | `{ selector?, message? }` → `200 PublishPageResult` | Node (Hono) | Single-page publish PR + learning/personal reconciliation |
| `GET /api/search` / `GET /api/search-modes` | `?q=&w=&prefix=&engine=&type=` → `200` | Node (Hono) | Ranked search and available search engines |
| `GET /api/watch` | `text/event-stream` (SSE) | Node (Hono) | Live reload notifications on local file changes |

#### Hosted Dependency Injection (`src/lib/server/api/app.ts`)

| Export | Signature | Runtime | Usage |
| --- | --- | --- | --- |
| `createApiApp` | `(options?: ApiAppOptions) => Hono<ApiEnv>` | Node | Mount `/api/*` with optional `authMiddleware`, `resolveActor`, `forgeFactory`, and custom services |

## Implementation

### Error Mapping (`middleware/error.ts`)

Domain errors thrown by `diffwiki-core` map centrally to HTTP status codes: `InvalidTargetError` → 400, `WikiReadOnlyError` → 403, `WikiNotFoundError` / `ArticleNotFoundError` → 404, `DraftConflictError` / `AmbiguousDraftError` → 409, `WikiSourceNotFoundError` → 422, `LegacyMigrationRequiredError` / `HomeVersionTooNewError` → 503.

### Related UI & Export Docs

- [App Shell & Layout](app-shell.md) — three-column responsive layout, right sidebar drawer overlay, and tokens.
- [Static Site Generation](static-site-generation.md) — `IS_STATIC` seam, `_data/*.json` emission, and prerendering.
- [UI Primitives (`@diffwiki/ui`)](../ui.md) — domain-free Svelte 5 primitives consumed by `apps/wiki`.
- [Knowledge Graph UI](../diffwiki-graph/ui.md) — `ForceGraph`, `KnowledgeGraph`, and static hydration parity.

## References

- [`diffwiki-core` Architecture](../diffwiki-core/README.md)
- [`cli` Architecture](../cli.md)
- [User Guide: CLI & Web UI Reference](../../user-guide/cli-and-ui.md)
- Source: `apps/wiki/src/lib/server/api/` and `apps/wiki/src/routes/`
