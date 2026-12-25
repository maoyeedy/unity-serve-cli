import type { NetworkInterfaceInfo } from 'node:os'
import { basename, resolve } from 'node:path'
import type { Context } from 'hono'
import { cors } from 'hono/cors'
import { createFactory } from 'hono/factory'
import { HTTPException } from 'hono/http-exception'
import { streamSSE } from 'hono/streaming'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { CLI_NAME, type ServerConfig, VERSION } from './config.ts'
import { applyUnityHeaders } from './headers.ts'
import { scanBuilds } from './scanner.ts'
import {
  currentInterfaces,
  isWildcardHost,
  lanUrls,
  localUrl,
} from './server.ts'
import { serveStaticFile } from './static.ts'
import { renderBuildsPage } from './ui/render.ts'
import type { BuildsPayload, ServerInfoPayload } from './ui/types.ts'
import { type BuildWatcher, createBuildWatcher } from './watcher.ts'

export type AppEnv = {
  Variables: {
    decodedPathname: string
  }
}

export interface CreateAppOptions {
  watcher?: BuildWatcher
  getPort?: () => number
  /** Milliseconds between SSE keepalive comments. Defaults to 5000. */
  sseHeartbeatMs?: number
  /** Called once per other device, on its first request. */
  onDevice?: (address: string) => void
  /** This PC's interfaces, whose addresses are not other devices. */
  interfaces?: () => readonly NetworkInterfaceInfo[]
}

export type { BuildsPayload, ServerInfoPayload }

/** Default interval between SSE keepalive comment frames. */
export const DEFAULT_SSE_HEARTBEAT_MS = 5000

const factory = createFactory<AppEnv>()

const HTTP_ERROR_TITLES: Readonly<Record<number, string>> = {
  400: 'Bad Request',
  403: 'Forbidden',
  404: 'Not Found',
  416: 'Range Not Satisfiable',
}

const decodePathnameMiddleware = factory.createMiddleware(async (c, next) => {
  let pathname: string
  try {
    // Bun accepts a malformed Host header, which makes the URL unparsable.
    const url = new URL(c.req.url)
    pathname = decodeURIComponent(url.pathname)
  } catch {
    throw new HTTPException(400, {
      message: `'${c.req.url}' is not a valid url component`,
    })
  }
  c.set('decodedPathname', pathname)
  await next()
})

/** Whether a host name or address, IPv6 with or without brackets, is loopback. */
function isLoopback(host: string): boolean {
  const bare = host.startsWith('[') ? host.slice(1, -1) : host
  const authority = bare.includes(':') ? `[${bare}]` : bare
  let name: string
  try {
    // Normalizes case and the other spellings of an address.
    name = new URL(`http://${authority}`).hostname
  } catch {
    return false
  }
  return (
    name === 'localhost' ||
    name === '[::1]' ||
    /^127(\.\d+){3}$/.test(name) ||
    // ::ffff:127.x.x.x, an IPv4 peer on a dual-stack socket.
    /^\[::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}\]$/.test(name)
  )
}

/**
 * A loopback server refuses other Host names, so that a web page whose domain
 * is rebound to 127.0.0.1 cannot read it.
 */
function loopbackHostMiddleware(bindHost: string) {
  const enforce = isLoopback(bindHost)
  return factory.createMiddleware(async (c, next) => {
    if (enforce) {
      const header = c.req.header('host') ?? new URL(c.req.url).host
      // The name without its port.
      const name = /^(\[[^\]]*\]|[^:/\\?#@[\]]*)(:\d*)?$/.exec(header)?.[1]
      if (!name || !isLoopback(name)) {
        throw new HTTPException(403, { message: 'Forbidden host' })
      }
    }
    await next()
  })
}

/**
 * The address the request comes from, as @hono/node-server or Bun.serve passes
 * it; null for an in-process request, which has neither.
 */
function peerAddress(c: Context): string | null | undefined {
  const env = c.env as
    | {
        incoming?: { socket?: { remoteAddress?: string } }
        requestIP?: (request: Request) => { address: string } | null
      }
    | undefined
  if (env?.incoming) return env.incoming.socket?.remoteAddress
  if (env?.requestIP) return env.requestIP(c.req.raw)?.address
  return null
}

/** Whether the request comes from this PC. */
function isLocalPeer(c: Context): boolean {
  const address = peerAddress(c)
  if (address === null) return true
  return address !== undefined && isLoopback(address)
}

/** An address without its IPv4-mapped prefix or IPv6 zone. */
function bareAddress(address: string): string {
  return address.replace(/^::ffff:(?=\d+\.)/i, '').replace(/%.*$/, '')
}

/**
 * Reports each other device once, which shows that its requests arrive. A
 * browser on this PC that opens a network URL comes from one of its own
 * addresses, so those are left out.
 */
function deviceMiddleware(
  onDevice: (address: string) => void,
  interfaces: () => readonly NetworkInterfaceInfo[],
) {
  const seen = new Set<string>()
  return factory.createMiddleware(async (c, next) => {
    const peer = peerAddress(c)
    const address = peer ? bareAddress(peer) : undefined
    if (address && !seen.has(address)) {
      seen.add(address)
      const own = interfaces().some(
        (info) => bareAddress(info.address) === address,
      )
      if (!own && !isLoopback(address)) onDevice(address)
    }
    await next()
  })
}

/**
 * Sent in place of any service worker: it clears the old caches, unregisters
 * and reloads its pages. A build's worker, such as the one in Unity's PWA
 * template, would otherwise keep showing what it cached at this address.
 * UnityCache is Unity's own data cache.
 */
const REMOVE_SERVICE_WORKER = `self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil((async () => {
  for (const name of await caches.keys()) if (!name.startsWith('UnityCache')) await caches.delete(name)
  await self.registration.unregister()
  for (const client of await self.clients.matchAll({ type: 'window' })) await client.navigate(client.url)
})()))
`

/** Browsers send this header only when they load a service worker. */
const serviceWorkerMiddleware = factory.createMiddleware(async (c, next) => {
  if (c.req.header('service-worker') !== 'script') return next()
  return c.body(REMOVE_SERVICE_WORKER, 200, {
    'content-type': 'text/javascript; charset=utf-8',
    'cache-control': 'no-store',
  })
})

function unityHeadersMiddleware(enableWasmMultithreading: boolean) {
  return factory.createMiddleware(async (c, next) => {
    await next()
    const pathname = c.get('decodedPathname') ?? '/'
    applyUnityHeaders(
      c.res.headers,
      c.res.status,
      pathname,
      enableWasmMultithreading,
    )
  })
}

export function createApp(
  config: ServerConfig,
  options: CreateAppOptions = {},
) {
  const app = factory.createApp()

  if (config.enableCORS) {
    app.use('*', cors({ origin: '*' }))
  }

  app.use('*', unityHeadersMiddleware(config.enableWasmMultithreading))
  app.use('*', decodePathnameMiddleware)
  app.use('*', loopbackHostMiddleware(config.hostname))
  if (options.onDevice) {
    const interfaces = options.interfaces ?? currentInterfaces
    app.use('*', deviceMiddleware(options.onDevice, interfaces))
  }
  app.use('*', serviceWorkerMiddleware)

  let lazyWatcher: BuildWatcher | null = null
  let activeSseSubscribers = 0

  function acquireWatcher(): { watcher: BuildWatcher; release: () => void } {
    if (options.watcher) {
      return { watcher: options.watcher, release: () => {} }
    }
    if (!lazyWatcher) {
      lazyWatcher = createBuildWatcher(config.targetDir)
    }
    activeSseSubscribers += 1
    let released = false
    return {
      watcher: lazyWatcher,
      release: () => {
        if (released) return
        released = true
        activeSseSubscribers -= 1
        if (activeSseSubscribers <= 0 && lazyWatcher) {
          lazyWatcher.close()
          lazyWatcher = null
        }
      },
    }
  }

  /** The served folder, as much of its path as the requester may see. */
  function shownTargetDir(local: boolean): string {
    return local ? config.targetDir : basename(config.targetDir)
  }

  async function buildListPayload(local: boolean): Promise<BuildsPayload> {
    const builds = await scanBuilds(config.targetDir, {
      enableWasmMultithreading: config.enableWasmMultithreading,
      hostname: config.hostname,
    })
    builds.sort((a, b) => a.name.localeCompare(b.name))
    return {
      targetDir: shownTargetDir(local),
      hasRootBuild: builds.some((build) => build.path === '/'),
      builds,
    }
  }

  function serverInfoPayload(local: boolean): ServerInfoPayload {
    const port = options.getPort?.() ?? config.port
    return {
      name: CLI_NAME,
      version: VERSION,
      hostname: config.hostname,
      port,
      targetDir: shownTargetDir(local),
      enableCORS: config.enableCORS,
      enableWasmMultithreading: config.enableWasmMultithreading,
      localUrl: localUrl(config.hostname, port),
      lanUrls: isWildcardHost(config.hostname) ? lanUrls(port) : [],
    }
  }

  const renderPage = (c: Context, payload: BuildsPayload) =>
    c.html(
      renderBuildsPage({
        ...payload,
        server: serverInfoPayload(isLocalPeer(c)),
      }),
    )

  const serveRoot = factory.createHandlers(async (c) => {
    const payload = await buildListPayload(isLocalPeer(c))
    if (!payload.hasRootBuild) {
      return renderPage(c, payload)
    }
    return serveStaticFile(c, '/', config)
  })

  const serveBuildsIndex = factory.createHandlers(async (c) => {
    return renderPage(c, await buildListPayload(isLocalPeer(c)))
  })

  const redirectToBuildsIndex = factory.createHandlers((c) => {
    const { search } = new URL(c.req.url)
    return c.redirect(`/__builds/${search}`, 301)
  })

  const serveApiBuilds = factory.createHandlers(async (c) => {
    c.header('cache-control', 'no-store')
    return c.json(await buildListPayload(isLocalPeer(c)))
  })

  const serveApiServer = factory.createHandlers((c) => {
    c.header('cache-control', 'no-store')
    return c.json(serverInfoPayload(isLocalPeer(c)))
  })

  const serveApiEvents = factory.createHandlers((c) => {
    // Hono drops a HEAD body, so a stream would never abort or unsubscribe.
    if (c.req.raw.method === 'HEAD') {
      return c.body(null, 200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
      })
    }
    const local = isLocalPeer(c)
    return streamSSE(c, async (stream) => {
      let aborted = false
      let eventId = 0
      let resolveClosed: (() => void) | undefined
      const closed = new Promise<void>((resolvePromise) => {
        resolveClosed = resolvePromise
      })
      const heartbeatMs = options.sseHeartbeatMs ?? DEFAULT_SSE_HEARTBEAT_MS
      let heartbeatTimer: ReturnType<typeof setTimeout> | undefined

      const clearHeartbeat = () => {
        if (heartbeatTimer !== undefined) {
          clearTimeout(heartbeatTimer)
          heartbeatTimer = undefined
        }
      }

      stream.onAbort(() => {
        aborted = true
        clearHeartbeat()
        resolveClosed?.()
      })

      const sendBuilds = async () => {
        if (aborted) return
        const payload = await buildListPayload(local)
        if (aborted) return
        await stream.writeSSE({
          event: 'builds',
          data: JSON.stringify(payload),
          id: String(eventId++),
        })
      }

      const { watcher, release } = acquireWatcher()
      let flushing = false
      let pending = false
      let flushScheduled = false

      const flushUpdates = async () => {
        if (flushing) {
          pending = true
          return
        }
        flushing = true
        try {
          do {
            pending = false
            if (aborted) break
            await sendBuilds()
          } while (pending && !aborted)
        } catch {
          // Client closed stream while writing
        } finally {
          flushing = false
        }
      }

      // Coalesce a synchronous burst of watcher events into one flush: the
      // scheduled microtask runs after every listener call of this tick.
      // Events that arrive during a running flush set `pending`, so the
      // in-flight loop sends one trailing update instead of one per event.
      const requestFlush = () => {
        if (flushScheduled) return
        flushScheduled = true
        queueMicrotask(() => {
          flushScheduled = false
          void flushUpdates()
        })
      }

      // Keepalive comments reset the socket idle timer between builds events.
      // Each timer is scheduled after the previous write settles, so heartbeat
      // writes cannot overlap each other or carry a builds event id.
      const scheduleHeartbeat = () => {
        if (aborted) return
        heartbeatTimer = setTimeout(() => {
          heartbeatTimer = undefined
          void sendHeartbeat()
        }, heartbeatMs)
      }

      const sendHeartbeat = async () => {
        if (aborted) return
        try {
          // A comment frame, not an event: it never touches the builds sequence.
          await stream.write(': keepalive\n\n')
        } catch {
          aborted = true
          resolveClosed?.()
          return
        }
        // Hono currently swallows writer errors. Stop when the runtime did
        // propagate an abort or close; otherwise rely on onAbort cleanup.
        if (aborted || stream.aborted || stream.closed) {
          aborted = true
          resolveClosed?.()
          return
        }
        scheduleHeartbeat()
      }

      const unsubscribe = watcher.subscribe(requestFlush)

      try {
        // Arm the heartbeat before the initial flush so a slow initial scan
        // cannot leave the connection idle past the socket timeout.
        scheduleHeartbeat()
        // Builds frames keep their existing serialized flush and id order.
        await flushUpdates()
        if (!aborted) {
          await closed
        }
      } finally {
        aborted = true
        clearHeartbeat()
        unsubscribe()
        release()
      }
    })
  })

  const serveStatic = factory.createHandlers((c) => {
    return serveStaticFile(c, c.var.decodedPathname, config)
  })

  const routes = app
    .get('/', ...serveRoot)
    .get('/__builds', ...redirectToBuildsIndex)
    .get('/__builds/', ...serveBuildsIndex)
    .get('/__api/builds', ...serveApiBuilds)
    .get('/__api/server', ...serveApiServer)
    .get('/__api/events', ...serveApiEvents)
    .get('*', ...serveStatic)

  app.notFound((c) => {
    const pathname = c.get('decodedPathname') ?? c.req.path
    return c.json(
      {
        message: `Route ${c.req.method}:${pathname} not found`,
        error: 'Not Found',
        statusCode: 404,
      },
      404,
    )
  })

  app.onError((err, c) => {
    if (err instanceof HTTPException) {
      const error = HTTP_ERROR_TITLES[err.status] ?? 'Error'
      return c.json(
        {
          statusCode: err.status,
          error,
          message: err.message,
        },
        err.status as ContentfulStatusCode,
      )
    }
    console.error(err)
    return c.json(
      {
        statusCode: 500,
        error: 'Internal Server Error',
        message: 'Internal Server Error',
      },
      500,
    )
  })

  return routes
}

export type AppType = ReturnType<typeof createApp>

export default createApp({
  hostname: 'localhost',
  port: 8658,
  targetDir: resolve('.'),
  enableCORS: false,
  enableWasmMultithreading: true,
})
