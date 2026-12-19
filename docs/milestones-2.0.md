# unity-serve 2.0 Milestones

This branch (`2.0`) is the new baseline for the 2.0 rework. Do not merge to `master` until all milestones are complete and verified.

## Architecture & Locked Decisions

- **Package Name:** Keep `unity-serve` (no rename).
- **Backend:** Hono v5 (`hono@5.x`, ESM-only, Node `>=22.12.0`), `@hono/node-server` on Node and native `Bun.serve({ fetch: app.fetch })` on Bun.
- **Toolchain:** Bun (`bun test`, `bun build` single-file ESM CLI to `dist/cli.js` with `#!/usr/bin/env node`), TypeScript (`"module": "Preserve"`, `"moduleResolution": "bundler"`), built-in `bun check`/`bun lint`/`bun fmt` gates, `@hono/cli`.
- **Static Engine:** Custom Hono handler over `node:fs` preserving exact Unity WebGL headers (`200/206/304` `Content-Encoding`, `unityContentType`, `COOP`/`COEP`/`CORP` on HTML/JS only, `Range`/weak `ETag`/`304`, ignoring `cache-control: no-cache` when `if-none-match` or `if-modified-since` is present per Unity 7000.0, path traversal guard).
- **Live Updates:** `GET /__api/events` via Hono `streamSSE` (`hono/streaming`) backed by debounced `fs.watch`.
- **Frontend:** Vanilla TypeScript + CSS bundled inline into the CLI (100% offline, zero external CDNs), strictly following the `frontend-design` Unity Editor Dark preset (`references/unity.md` Dark theme only; no light theme toggle).

## Backend Milestones

### M1 -- Toolchain & Hono v5 Skeleton (Done)

- [x] Configure `tsconfig.json` (`"module": "esnext"`, `"moduleResolution": "bundler"`, strict TypeScript) and `bunfig.toml` (built-in `bun check`, `bun lint`, `bun fmt` gates).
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
- [x] Support local theme prototyping via `?theme=unity-dark|minimal|unity-light` token sheets over a shared semantic `layout.css`.

### M5 -- Two-Pane Build Browser (List + Inspector) (Done)

- [x] **Toolbar:** Search filter (`Ctrl+F`), sort selector (Name / Modified / Size), Refresh button.
- [x] **Builds Pane:** Fixed-height selectable rows with keyboard navigation (`Up`/`Down`/`Home`/`End`, `Enter`/double-click to launch), focused blue vs unfocused grey selection, compression and size columns, and draggable vertical splitter.
- [x] **Inspector Pane:** Collapsible sections (`Build Info`, `Artifacts`, `Server Headers`, `Actions`), 40/60 field rows, multithreading detection (`.mem`), Launch Build & Copy URL actions, and Unity HelpBox warnings (`--no-mt` on multithreaded builds, Brotli over non-localhost HTTP, uncompressed large builds).
- [x] **Status Bar:** Dim one-line footer with target directory, build count, server address, and named freshness state (`Watching` / `Up to date` / `Reconnecting`).

### M6 -- Live SSE Updates, Empty States & Quality Gates (Done)

- [x] Wire `EventSource('/__api/events')` to diff-update the list and inspector while preserving selection, section collapse state, and keyboard focus.
- [x] Implement Unity empty state when no builds are found (centered 12px text, no error icon).
- [x] Support responsive single-pane collapse on narrow viewports and pass all `frontend-design` review and accessibility gates.

### M7 -- Docs, Repo Settings & 2.0 Release (Final Step)

- [ ] Update `README.md` and `CLAUDE.md` to reflect the completed 2.0 architecture, CLI flags, env vars, and UI.
- [ ] Capture a fresh 2.0 screenshot to `Assets/Screenshot.png`.
- [ ] Bump `package.json` version to `2.0.0` and pass the full verification gate (`bun run check`).
- [ ] Merge `2.0` into `master`, review/update GitHub repository settings (description, topics, homepage), create and push tag `v2.0.0`, create the GitHub Release, and publish/verify `unity-serve@2.0.0` on npm.

## Toolchain notes

Dated facts probed on the main machine; version-specific findings live here, not in the migration skill.

- 2026-12-19, Bun 1.5.0 (embedded TypeScript 7.1.2): `bun check`, `bun lint` and `bun fmt` run the same-named package script when one exists (pass `--no-script` for the built-in); `bun test` runs the built-in runner regardless. `bun check --no-script -i` writes `tsconfig.bun-check.tsbuildinfo` beside `tsconfig.json` (gitignored).
- 2026-12-19: `@types/bun` 1.5.0 matches runtime Bun 1.5.0; pinned exact in `package.json` (`bun pm view @types/bun version` lists the registry latest).
- 2026-12-19: `bun run build` regenerates `src/ui/assets.generated.ts`; under Bun 1.5.0 the minified `CLIENT_JS` differed from the previously committed blob (stale artifact). Regenerated and committed; both workflows now fail on drift via `git diff --exit-code` after `bun run check`.
- 2026-12-19: `bun lint` default rules flag `no-useless-assignment` where Biome's recommended preset stayed silent (two findings in `src/ui/client.ts`, fixed the same day).
