# lanyard

Local server for Unity WebGL builds, on this PC and your network. For anyone who wants to try a build without setting up a web server.

[![npm](https://img.shields.io/npm/v/lanyard-webgl)](https://www.npmjs.com/package/lanyard-webgl)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE.md)

![The lanyard page listing five WebGL builds, with the files and headers of the selected one](docs/images/screenshot.png)

Most static servers do not send all the headers Unity builds need. With no configuration:

| | `lanyard` | `sirv-cli` | `serve` | `http-server` |
| --- | --- | --- | --- | --- |
| Brotli and Gzip builds start | Yes | Yes | No | No |
| Headers for multithreaded builds | Yes | No | No | No |
| A page that lists your builds | Yes | No | No | No |

Formerly published as `unity-serve`.

## Start

```shell
npx lanyard-webgl Builds
# or, with Bun
bunx lanyard-webgl Builds
```

Then open http://localhost:8658. `Builds` is a folder that holds WebGL builds, or one build. Without it, the current folder is served, so you can also run it inside a build.

To install the `lanyard` command:

```shell
npm install -g lanyard-webgl
lanyard Builds
```

It needs Node.js 22.12.0 or later, and also runs on Bun.

## What it does

- Lists every build in the folder, with search, sorting, sizes and dates.
- Shows the files, compression and response headers of each build, and warns about setups that will not run.
- Launches a build in a new tab, or copies its URL.
- Updates the list while you rebuild.
- Runs a single build at `/` when you point it at one. The list stays at `/__builds/`.
- Works offline: the page loads nothing from other sites.

## Options

```shell
lanyard [options] [directory]
```

| Option | Environment variable | What it does |
| --- | --- | --- |
| `-p, --port <port>` | `PORT` | Port to listen on. Default: `8658`. A busy port moves to the next one. |
| `-H, --host <host>` | `HOST` | Address to bind. Default: `localhost`. `0.0.0.0` also serves your local network. |
| `--open` | | Open the local URL in the default browser. |
| `--cors` | `ENABLE_CORS=true` | Send `Access-Control-Allow-Origin: *` on every response. |
| `--no-mt` | `ENABLE_WASM_MULTITHREADING=false` | Omit the isolation headers (COOP/COEP/CORP), which multithreaded builds need. |
| `-v, --version` | | Print the version. |
| `-h, --help` | | Print help. |

A flag overrides its environment variable, which overrides the default. `ENABLE_CORS` and `ENABLE_WASM_MULTITHREADING` take `true` or `false`; any other value is an error. `NO_COLOR` disables colored output and `FORCE_COLOR` keeps it.

## Good to know

- This is a development server. It has no authentication and no HTTPS, so do not put it on the internet.
- By default only this PC can reach it.
- `-H 0.0.0.0` lets everyone on your network open every build and read the other files in the served folder. There are no private links: use it only on a network you trust.
- With `-H 0.0.0.0`, a terminal also shows a QR code of the network address, and prints a line such as `192.168.1.57 connected` when a device first asks for something. No line means the request did not arrive: check the network and the firewall.
- A build's offline mode, or a service worker of your own, does not run: lanyard replaces every service worker with one that removes itself, so that you always see what is on disk. It also clears the page's Cache API stores, except Unity's data cache (`UnityCache`), and code that waits for `navigator.serviceWorker.ready` may wait forever.
- Over plain HTTP, other devices may refuse Brotli builds, and multithreaded builds run only on this PC.
- Files and folders whose name starts with a dot are never served. `node_modules`, `Library`, `Temp` and `Obj` are served only inside a build.
- Other devices see the served folder's name, not its full path.
- A wrong option or a missing folder exits with code 1.

## Development

```shell
bun install --frozen-lockfile
bun run dev
bun run check
```

`bun run check` is the full gate. The page is written in Svelte 5 in `src/ui/`; `bun run build:ui` regenerates the files generated from it. See [docs/roadmap.md](https://github.com/maoyeedy/lanyard-webgl/blob/master/docs/roadmap.md) for decisions.

## License

Open source under the [MIT license](LICENSE.md). The bundled Inter font is under the [SIL OFL](FONT-LICENSE.txt); the QR code encoder, [uqr](https://github.com/unjs/uqr), is under the [MIT license](UQR-LICENSE.txt). Not affiliated with Unity Technologies.
