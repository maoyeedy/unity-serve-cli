# Roadmap

Planning doc for the `unity-serve` 2.0 rework. Layout convention: ../../scope.md, "Member layout".

## Now

The 2.0 rework is complete: all milestones M1-M6b are done, including the stage-2b Svelte 5 migration and the stage-0 prune pass, and the whole line landed on `master` on 2026-12-22 via the `refactor/sveltify` squash (PR #3). The earlier `v2.0.0` tag and GitHub release (cut 2026-12-20 from the d9839dd squash, whose npm publish had failed) were force-deleted on 2026-12-22 as fucked. No tag now: owner rule -- `v2.0.0` is tagged only after the redesign has fully landed, which is the end of the farm design handoff (../../design-handoff.md), on the then-current master; the same rule holds for each member (see Open). Next work: the farm redesign sessions 1-3 on `refactor/redesign`.

## Decisions

- **Package name:** keep `unity-serve` (no rename).
- **Backend:** Hono v5 (`hono@5.x`, ESM-only, Node `>=22.12.0`), `@hono/node-server` on Node and native `Bun.serve({ fetch: app.fetch })` on Bun.
- **Toolchain:** Bun (`bun test`, `bun build` single-file ESM CLI to `dist/cli.js` with `#!/usr/bin/env node`), TypeScript (`"module": "Preserve"`, `"moduleResolution": "bundler"`), built-in `bun check`/`bun lint`/`bun fmt` gates, `@hono/cli`.
- **Static engine:** custom Hono handler over `node:fs` preserving exact Unity WebGL headers (`200/206/304` `Content-Encoding`, `unityContentType`, `COOP`/`COEP`/`CORP` on HTML/JS only, `Range`/weak `ETag`/`304`, ignoring `cache-control: no-cache` when `if-none-match` or `if-modified-since` is present per Unity 7000.0, path traversal guard).
- **Live updates:** `GET /__api/events` via Hono `streamSSE` (`hono/streaming`) backed by debounced `fs.watch`.
- **Frontend:** Svelte 5 components (runes, scoped styles) compiled at build time and bundled inline into the CLI (100% offline, zero external CDNs), following the `frontend-design` Unity Editor Dark preset. Unity Dark is the only supported theme; there is no theme toggle.
- **Syntax highlighting:** no highlighting dependency; the UI has no code-display surface. Reconsider only when one exists, and then bundle it offline under the same byte budgets.
- **Performance gates:** deterministic operation-count, regression, and byte-budget checks belong in `bun run check`; wall-clock benchmarks are informational and never release gates. The byte budgets themselves live in `scripts/build-ui.ts` and `scripts/check-bundle.ts`.

## Shipped

Oldest first:

- M1: toolchain and Hono v5 skeleton -- modular `src/`, dual Bun/Node runtime entry with port auto-increment and clean shutdown, CI gates before publish.
- M2: CLI flags with env var fallbacks and a startup summary (local/LAN URL, target directory, build count, header flags).
- M3: Unity static engine with the exact WebGL header rules, rich build scanner metadata, JSON build/server endpoints plus SSE events, root-build routing.
- M4: Unity Editor Dark token sheet over a shared semantic layout, dark-only.
- M5: two-pane build browser -- toolbar, builds pane with keyboard navigation and splitter, inspector pane with HelpBox warnings, status bar.
- M6: live SSE updates preserving selection and focus, Unity empty state, responsive single-pane collapse.
- M6a: layout, splitter, state, keyboard/offline, static/runtime, scanner/watcher and generated-output hardening.
- M6b: deterministic performance guards -- counting-filesystem operation budget and UTF-8 byte budgets enforced during the build.
- Unity visual repair: embedded offline Inter 400/600, Unity dark hairlines and window grammar, focusable mobile artifacts scroll region, independent font-CSS budget.
- Stage-2b Svelte 5 migration: SSR port to App/BuildsPane/InspectorPane components, interactive client mount, skin moved into scoped styles, test pins repointed, byte budgets re-baselined for the inline Svelte runtimes.
- Stage-0 prune pass: dark-only (`?theme=` and the light/minimal token sets removed), UI-pinning tests deleted.

## Open

Release execution record and what remains:

1. Done 2026-12-20: the earlier `2.0` line was squash-merged to `master` (PR #2, tree identical to d9839dd).
2. Failed 2026-12-20: the release workflow's `npm publish` of `unity-serve@2.0.0` failed after the pre-publish gate passed -- the registry rejected the PUT with E404 (run 50683824295); npm `latest` is still 1.2.2.
3. Deleted 2026-12-22: the `v2.0.0` tag and GitHub release cut from that squash were force-deleted as fucked (owner decision), and the stale `NPM_TOKEN` Actions secret (dated 2025-05-10) was deleted the same day.
4. Done 2026-12-22: the full rework line (Unity visual repair, offline Inter fonts, farm alignment, stage-2b Svelte 5 migration, stage-0 prune) was squash-merged to `master` from `refactor/sveltify` (PR #3) after clean-checkout CI passed. `package.json` stays at 2.0.0.
5. Open (owner rule, corrected 2026-12-22): NO tag now, and current master is not to be tagged. `v2.0.0` is tagged only after the redesign has fully landed -- the end of the farm design handoff (../../design-handoff.md) -- on the then-current `master`; the same rule holds for each member. Then create the GitHub release and publish, which additionally requires a fresh npm automation token stored as the `NPM_TOKEN` Actions secret (the stale one was deleted; local login verified: `npm whoami` = maoyeedy). Runbook: farm `docs/ci-npm.md`.
