import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import type { Context } from 'hono'
import type { ServerConfig } from './config.ts'
import { applyUnityHeaders, jsonErrorResponse, mimeFor } from './headers.ts'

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
    return jsonErrorResponse(
      400,
      pathname,
      { statusCode: 400, error: 'Bad Request', message: 'Bad Request' },
      config,
      {},
      method,
    )
  }

  const rootDir = resolve(config.targetDir)
  let file = resolve(join(rootDir, pathname))
  if (file !== rootDir && !file.startsWith(rootDir + sep)) {
    return jsonErrorResponse(
      403,
      pathname,
      { statusCode: 403, error: 'Forbidden', message: 'Forbidden' },
      config,
      {},
      method,
    )
  }

  try {
    let stats = await stat(file)
    if (stats.isDirectory()) {
      file = join(file, 'index.html')
      stats = await stat(file)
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
      applyUnityHeaders(headers, 304, pathname, config)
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
        return jsonErrorResponse(
          416,
          pathname,
          {
            statusCode: 416,
            error: 'Range Not Satisfiable',
            message: 'Range Not Satisfiable',
          },
          config,
          { 'content-range': `bytes */${stats.size}` },
          method,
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
    applyUnityHeaders(headers, status, pathname, config)

    if (method === 'HEAD' || length === 0) {
      return new Response(null, { status, headers })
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
    const code = (err as NodeJS.ErrnoException | undefined)?.code
    if (code && NOT_FOUND_CODES.has(code)) {
      return jsonErrorResponse(
        404,
        pathname,
        {
          message: `Route ${method}:${pathname} not found`,
          error: 'Not Found',
          statusCode: 404,
        },
        config,
        {},
        method,
      )
    }
    throw err
  }
}
