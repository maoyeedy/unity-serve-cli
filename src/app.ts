import { resolve } from 'node:path'
import { cors } from 'hono/cors'
import { createFactory } from 'hono/factory'
import { HTTPException } from 'hono/http-exception'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import type { ServerConfig } from './config.ts'
import { applyUnityHeaders } from './headers.ts'
import { generateHomepage, scanBuilds } from './scanner.ts'
import { serveStaticFile } from './static.ts'

export type AppEnv = {
  Variables: {
    decodedPathname: string
  }
}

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

export function createApp(config: ServerConfig) {
  const app = factory.createApp()

  if (config.enableCORS) {
    app.use('*', cors({ origin: '*' }))
  }

  app.use('*', unityHeadersMiddleware(config.enableWasmMultithreading))
  app.use('*', decodePathnameMiddleware)

  const serveRoot = factory.createHandlers(async (c) => {
    const builds = await scanBuilds(config.targetDir)
    if (!builds.some((build) => build.path === '/')) {
      return c.html(await generateHomepage(config.targetDir, builds))
    }
    return serveStaticFile(c, '/', config)
  })

  const serveBuildsIndex = factory.createHandlers(async (c) => {
    return c.html(await generateHomepage(config.targetDir))
  })

  const serveStatic = factory.createHandlers((c) => {
    return serveStaticFile(c, c.var.decodedPathname, config)
  })

  const routes = app
    .get('/', ...serveRoot)
    .get('/__builds/', ...serveBuildsIndex)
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
