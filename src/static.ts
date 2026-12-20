import { createReadStream } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import type { Context } from 'hono'
import { getRuntimeKey } from 'hono/adapter'
import { HTTPException } from 'hono/http-exception'
import type { ServerConfig } from './config.ts'
import { mimeFor } from './headers.ts'

export type RangeResult = { start: number; end: number } | -1 | null

export function parseRange(header: string, size: number): RangeResult {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  const startStr = match?.[1] ?? ''
  const endStr = match?.[2] ?? ''
  if (!match || (startStr === '' && endStr === '')) {
    return null
  }

  let start: number
  let end: number
  if (startStr === '') {
    start = Math.max(size - Number(endStr), 0)
    end = size - 1
  } else {
    start = Number(startStr)
    end = endStr === '' ? size - 1 : Math.min(Number(endStr), size - 1)
  }

  return start > end || start >= size ? -1 : { start, end }
}

/**
 * Evaluates conditional request headers. Per Unity 7000.0 guidance,
 * Cache-Control: no-cache is ignored when If-None-Match or If-Modified-Since
 * is present so Unity Loader's manual revalidation receives 304.
 */
export function isFresh(
  reqHeaders: Headers,
  etag: string,
  mtimeMs: number,
): boolean {
  const ifNoneMatch = reqHeaders.get('if-none-match')
  const ifModifiedSince = reqHeaders.get('if-modified-since')
  if (!ifNoneMatch && !ifModifiedSince) {
    return false
  }

  if (ifNoneMatch) {
    if (ifNoneMatch.trim() === '*') return true
    const weak = (tag: string) => tag.trim().replace(/^W\//, '')
    return ifNoneMatch.split(',').some((tag) => weak(tag) === weak(etag))
  }

  if (!ifModifiedSince) return false
  const since = Date.parse(ifModifiedSince)
  return !Number.isNaN(since) && Math.floor(mtimeMs / 1000) * 1000 <= since
}

const NOT_FOUND_CODES = new Set(['ENOENT', 'ENOTDIR', 'EISDIR', 'ENAMETOOLONG'])

export async function serveStaticFile(
  c: Context,
  pathname: string,
  config: ServerConfig,
): Promise<Response> {
  const method = c.req.method
  if (pathname.includes('\0')) {
    throw new HTTPException(400, { message: 'Bad Request' })
  }

  const rootDir = resolve(config.targetDir)
  let file = resolve(join(rootDir, pathname))
  if (file !== rootDir && !file.startsWith(rootDir + sep)) {
    throw new HTTPException(403, { message: 'Forbidden' })
  }

  try {
    // Containment is decided on real paths so a symlink inside the root
    // cannot point outside it, while a symlinked target root itself and
    // symlinks staying inside stay allowed. realpath and stat are
    // independent and run concurrently.
    const [rootReal, fileReal, initialStats] = await Promise.all([
      realpath(rootDir),
      realpath(file),
      stat(file),
    ])
    if (fileReal !== rootReal && !fileReal.startsWith(rootReal + sep)) {
      throw new HTTPException(403, { message: 'Forbidden' })
    }

    let stats = initialStats
    if (stats.isDirectory()) {
      if (!pathname.endsWith('/')) {
        // Canonicalize directory URLs to a trailing slash, keeping the query
        // string. The Location stays same-origin and the response carries no
        // body or Unity headers. Leading slashes are collapsed so a request
        // path like //host/ cannot produce a scheme-relative Location.
        const url = new URL(c.req.url)
        const canonicalPath = url.pathname.replace(/^\/+/, '/')
        return new Response(null, {
          status: 301,
          headers: { location: `${canonicalPath}/${url.search}` },
        })
      }
      file = join(file, 'index.html')
      // The index file can itself be a symlink; re-check containment on
      // its real path before serving it.
      const [indexReal, indexStats] = await Promise.all([
        realpath(file),
        stat(file),
      ])
      if (indexReal !== rootReal && !indexReal.startsWith(rootReal + sep)) {
        throw new HTTPException(403, { message: 'Forbidden' })
      }
      if (indexStats.isDirectory()) {
        // index.html resolved to a directory, directly or through a
        // symlink; there is no file to serve.
        throw new HTTPException(404, {
          message: `Route ${method}:${pathname} not found`,
        })
      }
      stats = indexStats
    }

    const mtimeMs = stats.mtime.getTime()
    const etag = `W/"${stats.size.toString(16)}-${mtimeMs.toString(16)}"`
    const headers = new Headers({
      'accept-ranges': 'bytes',
      'cache-control': 'public, max-age=0, immutable',
      'last-modified': stats.mtime.toUTCString(),
      etag,
      'content-type': mimeFor(file),
    })

    if (isFresh(c.req.raw.headers, etag, mtimeMs)) {
      return new Response(null, { status: 304, headers })
    }

    let status = 200
    let range = { start: 0, end: stats.size - 1 }
    const ifRange = c.req.header('if-range')
    const rangeAllowed =
      !ifRange ||
      ifRange === etag ||
      Date.parse(ifRange) === Math.floor(mtimeMs / 1000) * 1000
    const rangeHeader = c.req.header('range')

    if (rangeHeader && rangeAllowed) {
      const parsed = parseRange(rangeHeader, stats.size)
      if (parsed === -1) {
        c.header('content-range', `bytes */${stats.size}`)
        return c.json(
          {
            statusCode: 416,
            error: 'Range Not Satisfiable',
            message: 'Range Not Satisfiable',
          },
          416,
        )
      }
      if (parsed) {
        status = 206
        range = parsed
        headers.set(
          'content-range',
          `bytes ${range.start}-${range.end}/${stats.size}`,
        )
      }
    }

    const length = stats.size === 0 ? 0 : range.end - range.start + 1
    headers.set('content-length', String(length))

    if (method === 'HEAD' || length === 0) {
      return new Response(null, { status, headers })
    }

    if (getRuntimeKey() === 'bun') {
      const slice = Bun.file(file).slice(range.start, range.end + 1)
      return new Response(slice, { status, headers })
    }

    const nodeStream = createReadStream(file, {
      start: range.start,
      end: range.end,
    })
    const webStream = Readable.toWeb(
      nodeStream,
    ) as unknown as ReadableStream<Uint8Array>
    return new Response(webStream, { status, headers })
  } catch (err) {
    if (err instanceof HTTPException) throw err
    const code = (err as NodeJS.ErrnoException | undefined)?.code
    if (code && NOT_FOUND_CODES.has(code)) {
      throw new HTTPException(404, {
        message: `Route ${method}:${pathname} not found`,
      })
    }
    throw err
  }
}
