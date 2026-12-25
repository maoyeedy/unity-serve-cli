# Decisions

Why lanyard is built the way it is. Layout convention: ../../scope.md, "Member layout".

- **Name:** the npm package and repo are `lanyard-webgl`; the command is `lanyard`.
- **Server:** Hono v5 (ESM-only, Node `>=22.12.0`), `@hono/node-server` on Node and native `Bun.serve({ fetch: app.fetch })` on Bun.
- **Toolchain:** Bun (`bun test`, `bun build` to a single-file ESM CLI at `dist/cli.js` with `#!/usr/bin/env node`), TypeScript (`"module": "Preserve"`, `"moduleResolution": "bundler"`), built-in `bun check`/`bun lint`/`bun fmt` gates, `@hono/cli`.
- **Static engine:** a Hono handler over `node:fs` that keeps the exact Unity WebGL headers (`Content-Encoding` on `200/206/304`, the Unity content types, COOP/COEP/CORP on HTML and JavaScript only, `Range`, weak `ETag` and `304`, ignoring `cache-control: no-cache` when `if-none-match` or `if-modified-since` is present per Unity 7000.0, path traversal guard).
- **Live updates:** `GET /__api/events` through Hono `streamSSE`, backed by a debounced `fs.watch`.
- **Page:** Svelte 5 components on the farm design kit, compiled at build time and inlined into the CLI. It is offline: no external CDNs. Dark theme only.
- **Syntax highlighting:** none; the page shows no code to highlight. If that changes, bundle it offline under the same byte budgets.
- **Performance gates:** operation counts, regressions and byte budgets belong in `bun run check`; wall-clock benchmarks are informational and never release gates. The byte budgets live in `scripts/build-ui.ts` and `scripts/check-bundle.ts`.

## Release

A GitHub release publishes the package through npm trusted publishing (`.github/workflows/npm-publish.yml`). Runbook: farm `docs/npm.md`.
