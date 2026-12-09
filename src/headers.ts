import { extname } from 'node:path'
import type { ServerConfig } from './config.ts'

const COMPRESSION_HEADERS: ReadonlyArray<readonly [string, 'br' | 'gzip']> = [
  ['.br', 'br'],
  ['.gz', 'gzip'],
]

const MIME_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html',
  '.htm': 'text/html',
  '.css': 'text/css',
  '.txt': 'text/plain',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.json': 'application/json',
  '.map': 'application/json',
  '.xml': 'application/xml',
  '.csv': 'text/csv',
  '.md': 'text/markdown',
  '.wasm': 'application/wasm',
  '.pdf': 'application/pdf',
  '.zip': 'application/zip',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/vnd.microsoft.icon',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
}

export type HeaderConfig = Pick<
  ServerConfig,
  'enableCORS' | 'enableWasmMultithreading'
>

export function mimeFor(file: string): string {
  const type =
    MIME_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream'
  return /^text\/|javascript/.test(type) ? `${type}; charset=utf-8` : type
}

export function unityContentType(lowerPath: string): string | null {
  if (/\.symbols\.json\.(gz|br)$/.test(lowerPath)) {
    return 'application/octet-stream'
  }
  if (/\.wasm(\.(gz|br))?$/.test(lowerPath)) return 'application/wasm'
  if (/\.js(\.(gz|br))?$/.test(lowerPath)) return 'application/javascript'
  if (/\.(json|symbols\.json)$/.test(lowerPath)) return 'application/json'
  if (
    /\.(data|bundle)(\.(gz|br))?$/.test(lowerPath) ||
    lowerPath.endsWith('.unityweb')
  ) {
    return 'application/octet-stream'
  }
  return null
}

export function unityContentEncoding(lowerPath: string): 'br' | 'gzip' | null {
  for (const [suffix, encoding] of COMPRESSION_HEADERS) {
    if (lowerPath.endsWith(suffix)) return encoding
  }
  return null
}

/**
 * Applies CORS, Unity content type/encoding, and COOP/COEP/CORP isolation
 * headers. Unity type/encoding overrides apply only to 200, 206, and 304
 * responses; errors keep their JSON content type without Content-Encoding.
 */
export function applyUnityHeaders(
  headers: Headers,
  status: number,
  pathname: string,
  config: HeaderConfig,
): void {
  if (config.enableCORS) {
    headers.set('access-control-allow-origin', '*')
  }

  if (status === 200 || status === 206 || status === 304) {
    const lowerPath = pathname.toLowerCase()
    const encoding = unityContentEncoding(lowerPath)
    if (encoding) {
      headers.set('content-encoding', encoding)
    }
    const unityType = unityContentType(lowerPath)
    if (unityType) {
      headers.set('content-type', unityType)
    }
  }

  // Isolation headers belong on HTML documents and scripts so pthread workers
  // can start under require-corp. Checked after the Unity content type so
  // precompressed .js.gz/.js.br files match.
  const contentType = (headers.get('content-type') ?? '').toLowerCase()
  if (
    config.enableWasmMultithreading &&
    /text\/html|javascript/.test(contentType)
  ) {
    headers.set('cross-origin-opener-policy', 'same-origin')
    headers.set('cross-origin-embedder-policy', 'require-corp')
    headers.set('cross-origin-resource-policy', 'cross-origin')
  }
}

export function jsonErrorResponse(
  status: number,
  pathname: string,
  payload: unknown,
  config: HeaderConfig,
  extraHeaders: Record<string, string> = {},
  method = 'GET',
): Response {
  const body = JSON.stringify(payload)
  const headers = new Headers(extraHeaders)
  headers.set('content-type', 'application/json; charset=utf-8')
  headers.set('content-length', String(Buffer.byteLength(body)))
  applyUnityHeaders(headers, status, pathname, config)
  return new Response(method === 'HEAD' ? null : body, { status, headers })
}
