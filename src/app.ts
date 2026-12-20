import { resolve } from 'node:path'
import { cors } from 'hono/cors'
import { createFactory } from 'hono/factory'
import { HTTPException } from 'hono/http-exception'
import { streamSSE } from 'hono/streaming'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { CLI_NAME, type ServerConfig, VERSION } from './config.ts'
import { applyUnityHeaders } from './headers.ts'
import { scanBuilds } from './scanner.ts'
import { isWildcardHost, lanUrls, localUrl } from './server.ts'
import { serveStaticFile } from './static.ts'
import { resolveTheme } from './ui/assets.generated.ts'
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
  const url = new URL(c.req.url)
  let pathname: string
  try {
    pathname = decodeURIComponent(url.pathname)
  } catch {
    throw new HTTPException(400, {
      message: `'${c.req.url}' is not a valid url component`,
    })
  }
  c.set('decodedPathname', pathname)
  await next()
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

  async function buildListPayload(): Promise<BuildsPayload> {
    const builds = await scanBuilds(config.targetDir, {
      enableWasmMultithreading: config.enableWasmMultithreading,
      hostname: config.hostname,
    })
    builds.sort((a, b) => a.name.localeCompare(b.name))
    return {
      targetDir: config.targetDir,
      hasRootBuild: builds.some((build) => build.path === '/'),
      builds,
    }
  }

  function serverInfoPayload(): ServerInfoPayload {
    const port = options.getPort?.() ?? config.port
    return {
      name: CLI_NAME,
      version: VERSION,
      hostname: config.hostname,
      port,
      targetDir: config.targetDir,
      enableCORS: config.enableCORS,
      enableWasmMultithreading: config.enableWasmMultithreading,
      localUrl: localUrl(config.hostname, port),
      lanUrls: isWildcardHost(config.hostname) ? lanUrls(port) : [],
    }
  }

  const serveRoot = factory.createHandlers(async (c) => {
    const payload = await buildListPayload()
    if (!payload.hasRootBuild) {
      return c.html(
        renderBuildsPage({
          ...payload,
          server: serverInfoPayload(),
          theme: resolveTheme(c.req.query('theme')),
        }),
      )
    }
    return serveStaticFile(c, '/', config)
  })

  const serveBuildsIndex = factory.createHandlers(async (c) => {
    const payload = await buildListPayload()
    return c.html(
      renderBuildsPage({
        ...payload,
        server: serverInfoPayload(),
        theme: resolveTheme(c.req.query('theme')),
      }),
    )
  })

  const serveApiBuilds = factory.createHandlers(async (c) => {
    c.header('cache-control', 'no-store')
    return c.json(await buildListPayload())
  })

  const serveApiServer = factory.createHandlers((c) => {
    c.header('cache-control', 'no-store')
    return c.json(serverInfoPayload())
  })

  const serveApiEvents = factory.createHandlers((c) => {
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
        const payload = await buildListPayload()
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
  port: 8080,
  targetDir: resolve('.'),
  enableCORS: false,
  enableWasmMultithreading: true,
})
