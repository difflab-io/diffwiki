# Knowledge Graph Architecture

The knowledge graph spans a shared server/client library (`libs/diffwiki-graph`), a presentational SVG renderer (`@diffwiki/ui`), and SvelteKit integration (`apps/wiki`).

- [Server and Package Architecture](server.md) — `libs/diffwiki-graph` exports (`diffwiki-graph/server`, `diffwiki-graph/client`), publishable static-export filtering, and `resolvePage()` integration.
- [UI Component Architecture](ui.md) — `ForceGraph`, `KnowledgeGraph`, `GraphOverlay`, client view projection, accessibility, and precomputed static hydration latency.
