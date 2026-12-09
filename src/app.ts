import { resolve } from 'node:path'
import { type Context, Hono } from 'hono'
import type { ServerConfig } from './config.ts'
import { applyUnityHeaders, jsonErrorResponse } from './headers.ts'
import { generateHomepage, scanBuilds } from './scanner.ts'
import { serveStaticFile } from './static.ts'

function decodeRawPathname(rawUrl: string): string | null {
  const url = new URL(rawUrl)
  try {
    return decodeURIComponent(url.pathname)
  } catch {
    return null
  }
}

function htmlResponse(
  html: string,
  pathname: string,
  config: ServerConfig,
  method: string,
): Response {
  const headers = new Headers({
    'content-type': 'text/html; charset=utf-8',
    'content-length': String(Buffer.byteLength(html)),
  })
  applyUnityHeaders(headers, 200, pathname, config)
  return new Response(method === 'HEAD' ? null : html, { status: 200, headers })
}

export function createApp(config: ServerConfig): Hono {
  const app = new Hono()

  const handleStaticOrBadUrl = (c: Context) => {
    const pathname = decodeRawPathname(c.req.url)
    if (pathname === null) {
      return jsonErrorResponse(
        400,
        '/',
        {
          statusCode: 400,
          error: 'Bad Request',
          message: `'${c.req.url}' is not a valid url component`,
        },
        config,
        {},
        c.req.method,
      )
    }
    return serveStaticFile(c, pathname, config)
  }

  app.on(['GET', 'HEAD'], '/', async (c) => {
    const builds = await scanBuilds(config.targetDir)
    if (!builds.some((build) => build.path === '/')) {
      const html = await generateHomepage(config.targetDir, builds)
      return htmlResponse(html, '/', config, c.req.method)
    }
    return serveStaticFile(c, '/', config)
  })

  app.on(['GET', 'HEAD'], '/__builds/', async (c) => {
    const html = await generateHomepage(config.targetDir)
    return htmlResponse(html, '/__builds/', config, c.req.method)
  })

  app.on(['GET', 'HEAD'], '*', handleStaticOrBadUrl)

  app.notFound((c) => {
    const pathname = decodeRawPathname(c.req.url) ?? c.req.path
    return jsonErrorResponse(
      404,
      pathname,
      {
        message: `Route ${c.req.method}:${pathname} not found`,
        error: 'Not Found',
        statusCode: 404,
      },
      config,
      {},
      c.req.method,
    )
  })

  app.onError((err, c) => {
    console.error(err)
    return jsonErrorResponse(
      500,
      '/',
      {
        statusCode: 500,
        error: 'Internal Server Error',
        message: 'Internal Server Error',
      },
      config,
      {},
      c.req.method,
    )
  })

  return app
}

export default createApp({
  hostname: 'localhost',
  port: 8080,
  targetDir: resolve('.'),
  enableCORS: false,
  enableWasmMultithreading: true,
})
