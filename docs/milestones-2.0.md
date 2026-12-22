# unity-serve 2.0 Milestones

This branch (`feat/serve-2-rework`) is the new baseline for the 2.0 rework. Do not merge to `master` until every pre-release checkbox below is complete and verified. External release execution is listed separately and happens only after that gate.

## Architecture & Locked Decisions

- **Package Name:** Keep `unity-serve` (no rename).
- **Backend:** Hono v5 (`hono@5.x`, ESM-only, Node `>=22.12.0`), `@hono/node-server` on Node and native `Bun.serve({ fetch: app.fetch })` on Bun.
- **Toolchain:** Bun (`bun test`, `bun build` single-file ESM CLI to `dist/cli.js` with `#!/usr/bin/env node`), TypeScript (`"module": "Preserve"`, `"moduleResolution": "bundler"`), built-in `bun check`/`bun lint`/`bun fmt` gates, `@hono/cli`.
- **Static Engine:** Custom Hono handler over `node:fs` preserving exact Unity WebGL headers (`200/206/304` `Content-Encoding`, `unityContentType`, `COOP`/`COEP`/`CORP` on HTML/JS only, `Range`/weak `ETag`/`304`, ignoring `cache-control: no-cache` when `if-none-match` or `if-modified-since` is present per Unity 7000.0, path traversal guard).
- **Live Updates:** `GET /__api/events` via Hono `streamSSE` (`hono/streaming`) backed by debounced `fs.watch`.
- **Frontend:** Svelte 5 components (runes, scoped styles) compiled at build time and bundled inline into the CLI (100% offline, zero external CDNs), strictly following the `frontend-design` Unity Editor Dark preset (`references/unity.md` Dark theme only). Unity Dark is the only supported theme and there is no theme toggle. _(Amended 2026-12-22 by the stage-2b Svelte migration; previously "Vanilla TypeScript + CSS bundled inline".)_
- **Syntax Highlighting:** No highlighting dependency in 2.0. The UI has no source-code, JSON, or log viewer. Reconsider only when a code-display surface exists, and then bundle it offline under the same byte budgets.
- **Performance Gates:** Deterministic operation-count, regression, and byte-budget checks belong in `bun run check`; wall-clock benchmarks are informational and never release gates.

## Backend Milestones

### M1 -- Toolchain & Hono v5 Skeleton (Done)

- [x] Configure `tsconfig.json` (`"module": "Preserve"`, `"moduleResolution": "bundler"`, strict TypeScript) and `bunfig.toml` (built-in `bun check`, `bun lint`, `bun fmt` gates).
- [x] Set up `bun test` and `bun build` to output a single-file ESM CLI at `dist/cli.js` with `#!/usr/bin/env node`.
- [x] Replace monolithic `index.js` and `homepage.js` with modular `src/` files: `cli.ts`, `config.ts`, `headers.ts`, `static.ts`, `scanner.ts`, `watcher.ts`, `app.ts`, `server.ts`.
- [x] Implement dual runtime entry (`Bun.serve` when running on Bun, `@hono/node-server` when running on Node) with `EADDRINUSE` port auto-increment and clean `SIGINT`/`SIGTERM` shutdown.
- [x] Update `.github/workflows/npm-publish.yml` to run test, typecheck, and build gates before `npm publish`.

### M2 -- CLI & Config UX (Done)

- [x] Add CLI flags (`-p/--port`, `-H/--host`, `--open`, `--cors`, `--no-mt`, `-v/--version`, `-h/--help`) with env var fallbacks (`PORT`, `HOST`, `ENABLE_CORS`, `ENABLE_WASM_MULTITHREADING`).
- [x] Print a clean startup summary showing local URL, LAN URL when bound to `0.0.0.0`, target directory, discovered build count, and active header flags.

### M3 -- Unity Static Engine, Build API & SSE (Done)

- [x] Port and verify all Unity WebGL static/header rules in `bun test` (drop legacy `FST_ERR_BAD_URL` error code; ignore `cache-control: no-cache` when `if-none-match` or `if-modified-since` is set so Unity Loader's manual cache revalidation gets `304`).
- [x] Upgrade `src/scanner.ts` to return rich metadata: `name`, `path`, `size`, `compressionType`, `modifiedAt`, artifact breakdown (`.wasm`, `.mem` multithreaded heap image, `.data`, `.framework.js`, `.loader.js`, `.symbols.json`, classified by suffix only to support Unity's "Name Files As Hashes"), multithreading detection (`.mem` presence), and build health warnings (e.g. `--no-mt` on a multithreaded build, or Brotli served over non-localhost HTTP).
- [x] Expose JSON endpoints `GET /__api/builds` and `GET /__api/server`, plus `GET /__api/events` (`streamSSE` backed by debounced `fs.watch`).
- [x] Preserve root routing behavior: if the target directory is itself a Unity build (`TemplateData` + `Build/*.wasm*` at root), `/` serves its `index.html` directly and `/__builds/` opens the browser UI; otherwise `/` opens the browser UI.

## Frontend & Release Milestones

### M4 -- Unity Editor Dark Shell & Tokens (Done)

- [x] Implement the Unity Editor Dark theme token sheet (`#383838` window, `#282828` panes, `#3C3C3C` toolbar, `#242424` 1px borders, blue `#2C5D87`/`#3A79BB` strictly for focus/selected/pressed, zero shadows or gradients, 2-3px radius on controls only).
- [x] Apply `frontend-design` floor lifts: `24px` control height, `#81B4FF` links, `#FF8F88` error text, and `#808080` HelpBox border for 3:1 boundary contrast.
- [x] Ship a single dark token sheet (`unity-dark.css`) over a shared semantic `layout.css` (dark-only; the query-param prototyping hook and the light/minimal token sheets were removed in the session-0 prune pass).

### M5 -- Two-Pane Build Browser (List + Inspector) (Done)

- [x] **Toolbar:** Search filter (`Ctrl+F`), sort selector (Name / Modified / Size), Refresh button.
- [x] **Builds Pane:** Fixed-height selectable rows with keyboard navigation (`Up`/`Down`/`Home`/`End`, `Enter`/double-click to launch), focused blue vs unfocused grey selection, compression and size columns, and draggable vertical splitter.
- [x] **Inspector Pane:** Collapsible sections (`Build Info`, `Artifacts`, `Server Headers`, `Actions`), 40/60 field rows, multithreading detection (`.mem`), Launch Build & Copy URL actions, and Unity HelpBox warnings (`--no-mt` on multithreaded builds, Brotli over non-localhost HTTP, uncompressed large builds).
- [x] **Status Bar:** Dim one-line footer with target directory, build count, server address, and named freshness state (`Watching` / `Up to date` / `Reconnecting`).

### M6 -- Live SSE Updates, Empty States & Quality Gates (Done)

- [x] Wire `EventSource('/__api/events')` to diff-update the list and inspector while preserving selection, section collapse state, and keyboard focus.
- [x] Implement Unity empty state when no builds are found (centered 12px text, no error icon).
- [x] Support responsive single-pane collapse on narrow viewports and pass all `frontend-design` review and accessibility gates.

Implementation integration: squash-land each hardening worktree into `feat/serve-2-rework` as one Conventional Commit per workstream and run the full gate after every landing. This integration is part of the pre-release work and must finish before the M6a/M6b boxes can be checked.

### M6a -- Layout, State & Runtime Hardening (Done)

- [x] **Layout:** Share one list-track definition between header and rows; allow flexible pane shrink/clamping; remove conflicting `vh`/`dvh` minima. At 1400, 1000, 780, 768, and 400 px there is no horizontal clipping, long names/paths/artifacts stay inside their panes, the desktop status bar remains visible, and narrow content remains vertically reachable.
- [x] **Splitter:** Apply a saved split before first paint; clamp drag, keyboard, and resize behavior to the available pixel width; keep `aria-valuenow` equal to the effective rendered split; preserve pointer, touch, arrows, Home/End, and double-click reset behavior.
- [x] **State:** Format timestamps in explicit UTC on both SSR and client; SSE/refresh preserves selection, keyboard focus target, section state, list/inspector scroll, and copy feedback; root-build payload changes cannot leave stale UI; register section listeners once.
- [x] **Keyboard & Offline:** Verify list/splitter keyboard operation and zero external requests. Do not add a syntax-highlighting dependency because this UI has no code-display surface.
- [x] **Static & Runtime:** Canonicalize directory URLs with a trailing slash; reject symlink escapes while allowing a symlinked target root; pin range, multi-range, and empty-file behavior; report the bound port as soon as listening starts; coalesce SSE bursts; bound shutdown so it cannot hang indefinitely and a second signal forces exit.
- [x] **Scanner & Watcher:** Traverse each build tree once for size/mtime/artifacts; exclude ignored, hidden, and nested symlinked entries while preserving target/`Build` root behavior; keep healthy builds when one subdirectory is inaccessible; test debounce with an injected scheduler rather than sleeps.
- [x] **Generated Output:** Prevent inline client JavaScript from terminating its script element; regenerate `src/ui/assets.generated.ts` and `src/ui/ssr.generated.js` only through `scripts/build-ui.ts` and retain the CI drift check.

### M6b -- Deterministic Performance Guards (Done)

- [x] Add a counting-filesystem test proving one build-tree traversal and an exact operation budget on a fixed fixture; no wall-clock assertions.
- [x] Enforce UTF-8 byte budgets during the build: boot JavaScript <= 4 KiB, client JavaScript <= 128 KiB, frame CSS <= 16 KiB, component CSS <= 24 KiB, theme CSS <= 8 KiB, font CSS <= 24 KiB, generated assets <= 160 KiB, server bundle <= 64 KiB, and the minified Node CLI <= 320 KiB (1 KiB = 1024 bytes). _(Budgets re-baselined 2026-12-22 for the Svelte 5 runtime; see the toolchain notes addendum. Originally: client 32 KiB, generated assets 64 KiB, CLI 192 KiB, no server-bundle or component-CSS lines.)_
- [x] Keep `bun run check` as the single local gate and retain clean-checkout CI plus `git diff --exit-code` for stale generated artifacts. Any live throughput measurement is informational only.

Verification evidence (2026-12-20 UTC, integrated `feat/serve-2-rework` with the Unity visual repair): `bun run check` passed 304 tests with one Windows child-signal skip, 0 failures, and 1,537 assertions. Final bytes: boot 1,184/4,096; client 19,401/32,768; layout 13,542/16,384; largest theme 1,215/8,192; font CSS 22,982/24,576; generated assets 63,042/65,536; CLI 145,328/196,608. Consecutive UI builds were byte-identical. Fresh 1440x900 and 390x844 Chromium captures had no overflow, console/request failures, or external requests; CDP confirmed embedded Inter 400/600 and identical pre/post-font pane geometry. `Assets/Screenshot.png` was recaptured from this revision. A clean SSE probe stayed `Up to date`, splitter keyboard/resize behavior passed, and a real SSE artifact update preserved the focused Artifacts region at `scrollLeft = 200` on the 390px layout.

### M7 -- Docs, Repo Settings & 2.0 Release (Final Step)

Pre-release checkboxes:

- [x] Update `README.md` and `CLAUDE.md` to reflect the completed 2.0 architecture, CLI flags, env vars, UI, verification, and release flow.
- [x] Capture a fresh integrated 2.0 screenshot to `Assets/Screenshot.png`.
- [x] Bump `package.json` to `2.0.0`, regenerate the lockfile if needed, and pass `bun run check` on integrated `feat/serve-2-rework`. Clean-checkout CI is required at the PR gate below.
- [x] Review GitHub description/topics/homepage and verify the `NPM_TOKEN` secret plus provenance-enabled publish workflow.

Release execution (external actions, only after every pre-release checkbox in M6a, M6b, and M7 is checked):

1. `feat/serve-2-rework` is pushed (2026-12-22); open a pull request to `master`, and squash-merge only after clean-checkout CI passes.
2. Tag the merged `master` commit as `v2.0.0`, push the tag, and create the GitHub Release.
3. Let the release workflow publish `unity-serve@2.0.0` with provenance, then verify the npm version, tarball contents, tag, and release.

## Toolchain notes

Dated facts probed on the main machine; version-specific findings live here, not in the migration skill.

- 2026-12-19, Bun 1.5.0 (embedded TypeScript 7.1.2): `bun check`, `bun lint` and `bun fmt` run the same-named package script when one exists (pass `--no-script` for the built-in); `bun test` runs the built-in runner regardless. `bun check --no-script -i` writes `tsconfig.bun-check.tsbuildinfo` beside `tsconfig.json` (gitignored).
- 2026-12-19: `@types/bun` 1.5.0 matches runtime Bun 1.5.0; pinned exact in `package.json` (`bun pm view @types/bun version` lists the registry latest).
- 2026-12-19: `bun run build` regenerates `src/ui/assets.generated.ts`; under Bun 1.5.0 the minified `CLIENT_JS` differed from the previously committed blob (stale artifact). Regenerated and committed; both workflows now fail on drift via `git diff --exit-code` after `bun run check`.
- 2026-12-19: `bun lint` default rules flag `no-useless-assignment` where Biome's recommended preset stayed silent (two findings in `src/ui/client.ts`, fixed the same day).
- 2026-12-20: Baseline `bun run check` passed 132 tests; measured 13,530 bytes of client JavaScript, 10,655 bytes of layout CSS, 30,112 bytes of generated assets, and 108,567 bytes of minified CLI. `hono snapshot --status-only` is unsuitable while `/__api/events` is infinite; use finite `routes`/`request`/`batch` probes and browser checks for SSE.
- 2026-12-20: GitHub Docs confirm Actions secret references are case-insensitive; the repository has `NPM_TOKEN`. Current npm/GitHub documentation supports `id-token: write`, `contents: read`, and `npm publish --provenance --access public` on a GitHub-hosted runner.
- 2026-12-22: stage-2b Svelte 5 migration landed on `feat/serve-2-rework` (four slices plus a build fix). The UI is now Svelte 5 components: server-rendered through a Vite SSR build committed as `src/ui/ssr.generated.js` (the `assets.generated.ts` pattern) and client-mounted from a Vite lib-mode IIFE inlined as `CLIENT_JS`; `scripts/build-ui.ts` drives both builds programmatically and collects the scoped component CSS into `COMPONENT_CSS`. Byte budgets re-baselined for the inline Svelte runtimes, measured after the final slice: boot 1,184/4,096; client 81,711/131,072; frame CSS 577/16,384; component CSS 17,297/24,576; largest theme 1,215/8,192; font CSS 22,982/24,576; generated assets 130,813/163,840; server bundle 38,318/65,536; CLI 242,865/327,680. Rollup tree-shaking measured 46 KiB vs 62 KiB for Bun.build on a trivial probe, which is why the client bundle builds through Vite lib mode rather than `Bun.build`. Verified: full gate green (304 tests, svelte-check 0/0), a 525-property computed-style diff against the pre-migration build across all three themes with zero differences, a 390px mobile probe, and a 22-assertion live Chromium interaction probe (selection, keyboard, sort, filter, copy, sections, SSE focus/section persistence, splitter, refresh).
