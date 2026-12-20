import { type ChildProcess, spawn } from 'node:child_process'
import type { Stats } from 'node:fs'
import { stat } from 'node:fs/promises'
import type { Server as HttpServer } from 'node:http'
import { createServer as createNetServer } from 'node:net'
import { type NetworkInterfaceInfo, networkInterfaces } from 'node:os'
import { createAdaptorServer } from '@hono/node-server'
import { getRuntimeKey } from 'hono/adapter'
import { CLI_NAME, CliError, type ServerConfig, VERSION } from './config.ts'
import { type BuildInfo, scanBuilds } from './scanner.ts'

export interface FetchApp {
  fetch: (request: Request) => Response | Promise<Response>
}

export interface RunningServer {
  port: number
  hostname: string
  close(): Promise<void>
}

/** A stream that startup output is written to, such as process.stdout. */
export interface Output {
  write(chunk: string): unknown
  isTTY?: boolean
}

export interface StartOptions {
  /** Open the local URL in the default browser once the server listens. */
  readonly open?: boolean
  /**
   * Style the startup summary with ANSI escapes. Defaults to what a terminal,
   * NO_COLOR, and FORCE_COLOR allow.
   */
  readonly color?: boolean
  /** Where the startup output goes. Defaults to process.stdout. */
  readonly stdout?: Output
  /** Opens the browser in place of the platform's own launcher. */
  readonly launch?: (url: string) => void
  /**
   * Called with the actual bound port the moment the socket starts
   * listening, before the startup summary scan runs. The bound port can
   * differ from the configured one when a busy port falls back to the next
   * one or when port 0 binds an ephemeral port.
   */
  readonly onListening?: (port: number) => void
}

function isAddrInUse(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const record = err as { code?: unknown; message?: unknown }
  if (record.code === 'EADDRINUSE') return true
  return (
    typeof record.message === 'string' && record.message.includes('EADDRINUSE')
  )
}

function listenError(err: unknown, hostname: string, port: number): CliError {
  const reason = err instanceof Error ? err.message : String(err)
  return new CliError(`Cannot listen on ${hostname}:${port}: ${reason}`)
}

function listenNode(
  server: HttpServer,
  port: number,
  hostname: string,
): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    const onError = (err: Error) => {
      server.off('listening', onListening)
      reject(err)
    }
    const onListening = () => {
      server.off('error', onError)
      resolvePromise()
    }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(port, hostname)
  })
}

function reportBusyPort(
  stdout: { write(chunk: string): unknown },
  port: number,
): void {
  stdout.write(`Port ${port} is in use, trying ${port + 1}...\n`)
}

/**
 * Bun.serve reports unassignable hosts as EADDRINUSE; probing port 0 via
 * node:net surfaces the real OS error (e.g. EADDRNOTAVAIL) before port scan.
 */
function probeBindableHost(hostname: string): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    const probe = createNetServer()
    probe.once('error', (err) => {
      reject(err)
    })
    probe.once('listening', () => {
      probe.close(() => resolvePromise())
    })
    probe.listen(0, hostname)
  })
}

async function startBunServer(
  app: FetchApp,
  config: ServerConfig,
  stdout: { write(chunk: string): unknown },
  onListening?: (port: number) => void,
): Promise<RunningServer> {
  let port = config.port
  let hostVerified = false
  while (true) {
    try {
      const bunServer = Bun.serve({
        fetch: app.fetch,
        hostname: config.hostname,
        port,
        // SSE keepalive comments reset the idle timer. Raise the timeout to
        // its maximum instead of disabling it (0), so ordinary idle
        // connections stay bounded.
        idleTimeout: 255,
      })
      const boundPort = bunServer.port ?? port
      onListening?.(boundPort)
      return {
        port: boundPort,
        hostname: config.hostname,
        async close(): Promise<void> {
          await bunServer.stop(true)
        },
      }
    } catch (err) {
      if (!isAddrInUse(err) || port >= 65535) {
        throw listenError(err, config.hostname, port)
      }
      if (!hostVerified) {
        try {
          await probeBindableHost(config.hostname)
        } catch (probeErr) {
          throw listenError(probeErr, config.hostname, port)
        }
        hostVerified = true
      }
      reportBusyPort(stdout, port)
      port += 1
    }
  }
}

async function startNodeServer(
  app: FetchApp,
  config: ServerConfig,
  stdout: { write(chunk: string): unknown },
  onListening?: (port: number) => void,
): Promise<RunningServer> {
  const server = createAdaptorServer({ fetch: app.fetch }) as HttpServer
  server.keepAliveTimeout = 72000

  let port = config.port
  while (true) {
    try {
      await listenNode(server, port, config.hostname)
      const addr = server.address()
      const boundPort = typeof addr === 'object' && addr ? addr.port : port
      onListening?.(boundPort)
      return {
        port: boundPort,
        hostname: config.hostname,
        close(): Promise<void> {
          return new Promise((resolveClose) => {
            server.close(() => resolveClose())
            server.closeAllConnections()
          })
        },
      }
    } catch (err) {
      if (!isAddrInUse(err) || port >= 65535) {
        throw listenError(err, config.hostname, port)
      }
      reportBusyPort(stdout, port)
      port += 1
    }
  }
}

const SUMMARY_INDENT = '  '
/** Width of the widest label, such as 'Network:', before the two-column gap. */
const SUMMARY_LABEL_WIDTH = 8
const SUMMARY_GAP = '  '

const WILDCARD_HOSTS: ReadonlySet<string> = new Set(['0.0.0.0', '::', '[::]'])

export function isWildcardHost(hostname: string): boolean {
  return WILDCARD_HOSTS.has(hostname)
}

/** The URL that reaches the server from the machine it runs on. */
export function localUrl(hostname: string, port: number): string {
  const host = isWildcardHost(hostname)
    ? 'localhost'
    : hostname.includes(':') && !hostname.startsWith('[')
      ? `[${hostname}]`
      : hostname
  return `http://${host}:${port}/`
}

function currentInterfaces(): NetworkInterfaceInfo[] {
  return Object.values(networkInterfaces()).flatMap((infos) => infos ?? [])
}

/** One URL per address that other devices on the network can reach. */
export function lanUrls(
  port: number,
  interfaces: readonly NetworkInterfaceInfo[] = currentInterfaces(),
): string[] {
  const addresses = new Set(
    interfaces
      .filter((info) => info.family === 'IPv4' && !info.internal)
      .map((info) => info.address),
  )
  return [...addresses].map((address) => `http://${address}:${port}/`)
}

interface Style {
  bold(text: string): string
  cyan(text: string): string
  green(text: string): string
}

function wrap(code: string, text: string): string {
  return `\x1b[${code}m${text}\x1b[0m`
}

const PLAIN_STYLE: Style = {
  bold: (text) => text,
  cyan: (text) => text,
  green: (text) => text,
}

const ANSI_STYLE: Style = {
  bold: (text) => wrap('1', text),
  cyan: (text) => wrap('36', text),
  green: (text) => wrap('32', text),
}

/**
 * Decides whether output written to the stream may carry ANSI escapes.
 * FORCE_COLOR forces them on, or off when it is 0 or false. Otherwise
 * NO_COLOR turns them off and a terminal turns them on.
 */
export function supportsColor(
  stream: { isTTY?: boolean },
  env: NodeJS.ProcessEnv,
): boolean {
  const forceColor = env.FORCE_COLOR
  if (forceColor !== undefined && forceColor !== '') {
    return forceColor !== '0' && forceColor !== 'false'
  }
  if (env.NO_COLOR) return false
  return stream.isTTY === true
}

export interface StartupSummaryOptions {
  /** Style the text with ANSI escapes. */
  readonly color: boolean
  /** Interfaces that LAN URLs are listed from. Defaults to the real ones. */
  readonly interfaces?: readonly NetworkInterfaceInfo[]
}

/** Formats what the server is serving and how to reach it, ending in a newline. */
export function formatStartupSummary(
  config: ServerConfig,
  port: number,
  builds: readonly Pick<BuildInfo, 'path'>[],
  options: StartupSummaryOptions,
): string {
  const style = options.color ? ANSI_STYLE : PLAIN_STYLE
  const local = localUrl(config.hostname, port)
  const wildcard = isWildcardHost(config.hostname)
  const lan = wildcard
    ? lanUrls(port, options.interfaces ?? currentInterfaces())
    : []
  const activeHeaders: string[] = []
  if (config.enableWasmMultithreading) activeHeaders.push('COOP/COEP/CORP')
  if (config.enableCORS) activeHeaders.push('CORS')

  const lines: string[] = [style.bold(`${CLI_NAME} ${VERSION}`), '']
  const row = (
    label: string,
    value: string,
    paint: (text: string) => string = (text) => text,
  ): void => {
    const name = style.cyan(label.padEnd(SUMMARY_LABEL_WIDTH))
    lines.push(`${SUMMARY_INDENT}${name}${SUMMARY_GAP}${paint(value)}`)
  }

  row('Local:', local, style.bold)
  if (wildcard) {
    const [first, ...rest] = lan
    row('Network:', first ?? 'no network address found', style.bold)
    const continuation = `${SUMMARY_INDENT}${' '.repeat(SUMMARY_LABEL_WIDTH + SUMMARY_GAP.length)}`
    for (const url of rest) lines.push(`${continuation}${style.bold(url)}`)
  }
  row('Target:', config.targetDir)
  row(
    'Builds:',
    builds.length === 0 ? 'none discovered' : `${builds.length} discovered`,
  )
  row(
    'Headers:',
    activeHeaders.length === 0
      ? 'none'
      : activeHeaders.map(style.green).join(', '),
  )

  if (builds.some((build) => build.path === '/')) {
    lines.push(
      '',
      `  The target directory is itself a Unity build and is served at /.`,
      `  Browse all builds at ${style.bold(`${local}__builds/`)}`,
    )
  }
  return `${lines.join('\n')}\n`
}

type Spawn = typeof spawn

export interface OpenBrowserOptions {
  /** Platform whose launcher to use. Defaults to the current one. */
  readonly platform?: NodeJS.Platform
  /** Environment to look up the Windows command interpreter in. */
  readonly env?: NodeJS.ProcessEnv
  /** Starts the launcher in place of the real spawn. */
  readonly spawn?: Spawn
}

/**
 * Opens the URL in the default browser and returns without waiting for it.
 * Opening is best effort: a launcher that cannot start is reported, never
 * thrown, so the server keeps running.
 */
export function openBrowser(
  url: string,
  options: OpenBrowserOptions = {},
): void {
  const platform = options.platform ?? process.platform
  const windows = platform === 'win32'
  const command = windows
    ? (options.env?.ComSpec ?? 'cmd.exe')
    : platform === 'darwin'
      ? 'open'
      : 'xdg-open'
  // cmd.exe gets the command line as written: `start` takes the first quoted
  // argument as the window title, so the URL is given a title of its own.
  const args = windows ? ['/d', '/c', `start "" "${url}"`] : [url]
  let child: ChildProcess
  try {
    child = (options.spawn ?? spawn)(command, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      windowsVerbatimArguments: windows,
    })
  } catch {
    return
  }
  child.once('error', (err: Error) => {
    console.error(
      `${CLI_NAME}: could not open the browser (${err.message}). Open ${url} manually.`,
    )
  })
  child.unref()
}

export async function startServer(
  app: FetchApp,
  config: ServerConfig,
  options: StartOptions = {},
): Promise<RunningServer> {
  let target: Stats
  try {
    target = await stat(config.targetDir)
  } catch {
    throw new CliError(`Target directory not found: ${config.targetDir}`)
  }
  if (!target.isDirectory()) {
    throw new CliError(`Target is not a directory: ${config.targetDir}`)
  }

  const stdout = options.stdout ?? process.stdout
  const running =
    getRuntimeKey() === 'bun'
      ? await startBunServer(app, config, stdout, options.onListening)
      : await startNodeServer(app, config, stdout, options.onListening)

  const color = options.color ?? supportsColor(stdout, process.env)
  const builds = await scanBuilds(config.targetDir)
  stdout.write(formatStartupSummary(config, running.port, builds, { color }))
  if (options.open) {
    const launch = options.launch ?? openBrowser
    try {
      launch(localUrl(config.hostname, running.port))
    } catch {
      // The server is useful without a browser window.
    }
  }
  return running
}

export interface ShutdownOptions {
  /** Closes the build watcher during shutdown. */
  readonly watcher: { close(): void }
  /** Closes the running server; it may reject or never settle. */
  readonly running: { close(): Promise<void> }
  /** Where the clean shutdown message goes. Defaults to process.stdout. */
  readonly stdout?: Output
  /** Where failure messages go. Defaults to process.stderr. */
  readonly stderr?: Output
  /** Exits the process. Defaults to process.exit. */
  readonly exit?: (code: number) => void
  /**
   * Upper bound for a graceful shutdown in milliseconds before the process
   * is forced out. Defaults to 5000.
   */
  readonly timeoutMs?: number
}

const DEFAULT_SHUTDOWN_TIMEOUT_MS = 5000

/**
 * Builds the handler the CLI registers for SIGINT and SIGTERM. The first
 * signal closes the watcher and the server and exits once shutdown
 * finishes. A second signal forces the exit immediately, and so does the
 * timeout when the server close never settles or rejects.
 */
export function createShutdownHandler(options: ShutdownOptions): () => void {
  const stdout = options.stdout ?? process.stdout
  const stderr = options.stderr ?? process.stderr
  const exit = options.exit ?? ((code: number) => process.exit(code))
  const timeoutMs = options.timeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS

  let stopping = false
  let forceExit: ReturnType<typeof setTimeout> | null = null

  const cancelForceExit = () => {
    if (forceExit) {
      clearTimeout(forceExit)
      forceExit = null
    }
  }

  return () => {
    if (stopping) {
      // A second signal means the first shutdown is stuck.
      cancelForceExit()
      stderr.write(`${CLI_NAME}: forced exit\n`)
      exit(1)
      return
    }
    stopping = true
    options.watcher.close()
    forceExit = setTimeout(() => {
      forceExit = null
      stderr.write(`${CLI_NAME}: shutdown timed out, forcing exit\n`)
      exit(1)
    }, timeoutMs)
    options.running.close().then(
      () => {
        cancelForceExit()
        stdout.write('Server stopped.\n')
        exit(0)
      },
      (err: unknown) => {
        cancelForceExit()
        const reason = err instanceof Error ? err.message : String(err)
        stderr.write(`${CLI_NAME}: shutdown failed: ${reason}\n`)
        exit(1)
      },
    )
  }
}
