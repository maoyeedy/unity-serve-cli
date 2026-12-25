# Unity Serve

[![Unity Serve](https://img.shields.io/npm/v/unity-serve)](https://www.npmjs.com/package/unity-serve)

<img src="Assets/Screenshot.png" alt="Screenshot" width="500px" />

A fast local server for Unity WebGL builds. It serves builds with the exact headers Unity expects (Brotli and Gzip content encoding, cross-origin isolation, range requests, and caching) and includes a built-in browser UI for browsing and launching builds.

## Installation

```shell
# Globally install the package
npm install -g unity-serve
unity-serve $Path

# Or one time use
npx unity-serve $Path

# Or with Bun
bunx unity-serve $Path
```

Unity Serve 2.0 requires Node.js 22.12.0 or later, and it also runs on Bun: the same single-file CLI uses `Bun.serve` on Bun and `@hono/node-server` on Node. The server starts at http://localhost:8080 and scans `$Path` for WebGL builds. If `$Path` is itself one Unity build, `/` serves that build directly; otherwise `/` shows the build list. The list is always available at `/__builds/`.

## Routes

- `/`: the browser UI, or the target build's `index.html` when the served directory is itself a Unity build (at the root, `TemplateData` plus `Build/*.wasm*`, or `index.html` plus `Build/*.loader.js`).
- `/__builds/`: the browser UI, always.
- `/__api/builds` and `/__api/server`: the build list and server info as JSON.
- `/__api/events`: a server-sent events stream that pushes build list updates as files change.

## The browser UI

The UI is a two-pane build browser in the Unity Editor Dark theme. The builds pane offers search (`Ctrl+F`), sorting by name, modified time, or size, and keyboard navigation. The inspector pane shows collapsible Build Info, Artifacts, Server Headers, and Actions sections, with Launch Build and Copy URL actions and Unity HelpBox warnings. A status bar shows the target directory, build count, server address, and a freshness state (`Watching`, `Up to date`, or `Reconnecting`) driven by the `/__api/events` stream.

The UI is fully offline: all JavaScript and CSS are bundled into the CLI, with no external requests. Unity Editor Dark is the only supported theme. The splitter preserves the requested position and clamps it before first paint, and timestamps use UTC. Live updates preserve selection, keyboard focus, section state, copy feedback, and list/inspector scroll position.

## CLI options

```
unity-serve [options] [directory]
```

- `-p, --port <port>`: port to listen on (env `PORT`, default `8080`). If the port is in use, the next one is tried automatically.
- `-H, --host <host>`: host address to bind (env `HOST`, default `localhost`). `0.0.0.0` also serves the builds on the local network.
- `--open`: open the local URL in the default browser after startup.
- `--cors`: send `Access-Control-Allow-Origin: *` on every response (env `ENABLE_CORS=true`). Disabled by default.
- `--no-mt`: omit the COOP/COEP/CORP cross-origin isolation headers (env `ENABLE_WASM_MULTITHREADING=false`). Isolation headers are sent by default; multithreaded builds need them.
- `-v, --version`: print the version and exit.
- `-h, --help`: print help and exit.

A flag overrides its environment variable, which overrides the default. `NO_COLOR` disables colored output and `FORCE_COLOR` forces it.

## Security model

This is a local development server, not a production hosting service. It binds to `localhost` by default and has no authentication or HTTPS. While bound to a loopback address it answers only requests whose `Host` is `localhost` or a loopback address. Files and folders whose name starts with a dot are never served, and `node_modules`, `Library`, `Temp` and `Obj` are served only inside a build. Visitors from other devices see the served folder's name, not its path. Binding to `0.0.0.0` exposes the builds on your network; use that only on a trusted local network and serve a directory containing only files you intend to share. Use a production web server or static host for internet-facing deployments.

## Development

```shell
bun install --frozen-lockfile
bun run check
```

`bun run check` is the single verification gate: build with deterministic UI/CLI byte budgets, typecheck (including `svelte-check`), lint, format check, tests, and a route listing.

The browser UI lives in `src/ui/` as Svelte 5 components (`App.svelte`, `BuildsPane.svelte`, `InspectorPane.svelte`) with scoped styles. `scripts/build-ui.ts` compiles them with Vite -- a client IIFE plus a self-contained SSR bundle -- and inlines everything into the single-file CLI. `src/ui/assets.generated.ts` and `src/ui/ssr.generated.js` are generated; regenerate them only through `bun run build:ui`.

## Release

Creating a GitHub release triggers `.github/workflows/npm-publish.yml`, which runs the full `bun run check` gate, fails on stale generated artifacts (`git diff --exit-code`), and publishes to npm with `npm publish --provenance --access public`. Provenance signing uses GitHub Actions OIDC (`id-token: write`); registry authentication uses the `NPM_TOKEN` secret.

## References

- [Unity WebGL Documentation](https://docs.unity3d.com/Manual/webgl-building.html)
- [Unity Server Config Documentation](https://docs.unity3d.com/6000.0/Documentation/Manual/webgl-server-configuration-code-samples.html)
