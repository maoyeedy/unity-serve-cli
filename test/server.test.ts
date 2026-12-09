import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  distCliEntry,
  makeBuild,
  rawGet,
  runToExit,
  type StartedServer,
  startServer,
} from './helpers.ts'

let outer: string
let root: string
let srv: StartedServer

beforeAll(async () => {
  outer = await mkdtemp(join(tmpdir(), 'unity-serve-'))
  root = join(outer, 'site')
  await makeBuild(join(root, 'b1'), 'a.wasm.br')
  for (const name of [
    'a.wasm',
    'a.wasm.gz',
    'a.framework.js',
    'a.framework.js.br',
    'a.framework.js.gz',
    'a.data',
    'a.data.br',
    'a.data.gz',
    'a.bundle',
    'a.unityweb',
    'a.symbols.json.gz',
    'a.symbols.json.br',
    'a.json',
    'A.WASM.BR',
    'a.txt',
  ]) {
    await writeFile(join(root, 'b1', 'Build', name), 'x')
  }
  srv = await startServer(root)
})

afterAll(async () => {
  srv?.stop()
  await rm(outer, { recursive: true, force: true })
})

describe('unity-serve HTTP server', () => {
  test('Unity content type and Content-Encoding per file suffix', async () => {
    const cases: ReadonlyArray<readonly [string, string, string | null]> = [
      ['a.wasm', 'application/wasm', null],
      ['a.wasm.br', 'application/wasm', 'br'],
      ['a.wasm.gz', 'application/wasm', 'gzip'],
      ['a.framework.js', 'application/javascript', null],
      ['a.framework.js.br', 'application/javascript', 'br'],
      ['a.framework.js.gz', 'application/javascript', 'gzip'],
      ['a.data', 'application/octet-stream', null],
      ['a.data.br', 'application/octet-stream', 'br'],
      ['a.data.gz', 'application/octet-stream', 'gzip'],
      ['a.bundle', 'application/octet-stream', null],
      ['a.unityweb', 'application/octet-stream', null],
      ['a.symbols.json.gz', 'application/octet-stream', 'gzip'],
      ['a.symbols.json.br', 'application/octet-stream', 'br'],
      ['a.json', 'application/json', null],
      ['A.WASM.BR', 'application/wasm', 'br'],
    ]

    for (const [file, type, encoding] of cases) {
      const res = await fetch(`${srv.base}/b1/Build/${file}`)
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toMatch(
        new RegExp(`^${type.replace('/', '\\/')}`),
      )
      expect(res.headers.get('content-encoding')).toBe(encoding)
    }
  })

  test('percent-encoded suffix is classified like the decoded one', async () => {
    const res = await fetch(`${srv.base}/b1/Build/a%2Ewasm.br`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toMatch(/^application\/wasm/)
    expect(res.headers.get('content-encoding')).toBe('br')
  })

  test('404 for a missing compressed file has no Content-Encoding and keeps its JSON type', async () => {
    const res = await fetch(`${srv.base}/b1/Build/missing.wasm.br`)
    expect(res.status).toBe(404)
    expect(res.headers.get('content-encoding')).toBeNull()
    expect(res.headers.get('content-type')).toMatch(/^application\/json/)
  })

  test('range, conditional, and Cache-Control: no-cache revalidation keep Unity headers', async () => {
    const path = '/b1/Build/a.wasm.br'
    const first = await rawGet(srv.port, path)
    const ranged = await rawGet(srv.port, path, { Range: 'bytes=0-0' })
    expect(ranged.status).toBe(206)
    expect(ranged.headers['content-encoding']).toBe('br')
    expect(String(ranged.headers['content-type'])).toMatch(/^application\/wasm/)

    const etag = String(first.headers.etag)
    const notModified = await rawGet(srv.port, path, {
      'If-None-Match': etag,
    })
    expect(notModified.status).toBe(304)
    expect(notModified.headers['content-encoding']).toBe('br')
    expect(String(notModified.headers['content-type'])).toMatch(
      /^application\/wasm/,
    )

    const revalidated = await rawGet(srv.port, path, {
      'Cache-Control': 'no-cache',
      'If-None-Match': etag,
    })
    expect(revalidated.status).toBe(304)
    expect(revalidated.headers['content-encoding']).toBe('br')
  })

  test('path traversal returns 403 and malformed percent-encoding returns 400', async () => {
    const encodedTraversal = await rawGet(srv.port, '/..%2f..%2fetc/passwd')
    expect(encodedTraversal.status).toBe(403)

    const badUrl = await rawGet(srv.port, '/%ZZ')
    expect(badUrl.status).toBe(400)
  })

  test('isolation headers on HTML and scripts only', async () => {
    const expected = {
      'cross-origin-opener-policy': 'same-origin',
      'cross-origin-embedder-policy': 'require-corp',
      'cross-origin-resource-policy': 'cross-origin',
    }
    for (const path of [
      '/b1/',
      '/b1/index.html',
      '/',
      '/__builds/',
      '/b1/Build/a.framework.js',
      '/b1/Build/a.framework.js.gz',
      '/b1/Build/a.framework.js.br',
    ]) {
      const res = await fetch(srv.base + path)
      for (const [header, value] of Object.entries(expected)) {
        expect(res.headers.get(header)).toBe(value)
      }
    }
    for (const path of [
      '/b1/Build/a.wasm.br',
      '/b1/Build/a.data',
      '/b1/Build/missing.wasm',
    ]) {
      const res = await fetch(srv.base + path)
      expect(res.headers.get('cross-origin-embedder-policy')).toBeNull()
    }
  })

  test('CORS is off by default', async () => {
    const res = await fetch(`${srv.base}/b1/Build/a.wasm`)
    expect(res.headers.get('access-control-allow-origin')).toBeNull()
  })

  test('ENABLE_CORS=true adds Access-Control-Allow-Origin', async () => {
    const s = await startServer(root, { ENABLE_CORS: 'true' })
    try {
      for (const path of ['/b1/Build/a.wasm', '/', '/b1/Build/missing.wasm']) {
        const res = await fetch(s.base + path)
        expect(res.headers.get('access-control-allow-origin')).toBe('*')
      }
    } finally {
      s.stop()
    }
  })

  test('ENABLE_WASM_MULTITHREADING=false omits isolation headers', async () => {
    const s = await startServer(root, {
      ENABLE_WASM_MULTITHREADING: 'false',
    })
    try {
      for (const path of ['/', '/b1/', '/b1/Build/a.framework.js']) {
        const res = await fetch(s.base + path)
        for (const header of [
          'cross-origin-opener-policy',
          'cross-origin-embedder-policy',
          'cross-origin-resource-policy',
        ]) {
          expect(res.headers.get(header)).toBeNull()
        }
      }
    } finally {
      s.stop()
    }
  })

  test('builds added after startup appear on / and /__builds/', async () => {
    expect(await (await fetch(`${srv.base}/`)).text()).not.toMatch(
      /build-name">late</,
    )
    await makeBuild(join(root, 'late'), 'z.wasm')
    for (const path of ['/', '/__builds/']) {
      expect(await (await fetch(srv.base + path)).text()).toMatch(
        /build-name">late</,
      )
    }
  })

  test('a target directory that is itself a build serves it at / and lists it at /__builds/', async () => {
    const single = join(outer, 'single')
    await makeBuild(single, 'a.wasm')
    await makeBuild(join(single, 'nested'), 'n.wasm')
    const s = await startServer(single)
    try {
      expect(await (await fetch(`${s.base}/`)).text()).toMatch(/BUILD-INDEX/)
      const list = await fetch(`${s.base}/__builds/`)
      expect(list.status).toBe(200)
      const html = await list.text()
      expect(html).toMatch(/build-name">nested</)
      expect(html).toMatch(/href="\/nested\/"/)
    } finally {
      s.stop()
    }
  })

  test('server moves to the next port when the requested one is busy', async () => {
    const blocker = createServer()
    await new Promise<void>((resolve) =>
      blocker.listen(0, '127.0.0.1', () => resolve()),
    )
    const address = blocker.address()
    const busy = typeof address === 'object' && address ? address.port : 0
    let s: StartedServer | undefined
    try {
      s = await startServer(root, { HOST: '127.0.0.1', PORT: String(busy) })
      expect(s.port).toBe(busy + 1)
      expect(s.output()).toMatch(
        new RegExp(`Port ${busy} is in use, trying ${busy + 1}`),
      )
      expect((await fetch(`${s.base}/__builds/`)).status).toBe(200)
    } finally {
      s?.stop()
      blocker.close()
    }
  })

  test('invalid PORT values exit non-zero with a clear message', async () => {
    for (const port of ['abc', '-1', '65536', '']) {
      const { code, output } = await runToExit(root, { PORT: port })
      expect(code).not.toBe(0)
      expect(output).toMatch(/Invalid PORT/)
    }
  })

  test('built Node CLI (dist/cli.js) boots via @hono/node-server when present', async () => {
    if (!existsSync(distCliEntry)) return
    const s = await startServer(
      root,
      {},
      { command: 'node', entry: distCliEntry },
    )
    try {
      const home = await fetch(`${s.base}/__builds/`)
      expect(home.status).toBe(200)
      const wasm = await fetch(`${s.base}/b1/Build/a.wasm.br`)
      expect(wasm.status).toBe(200)
      expect(wasm.headers.get('content-encoding')).toBe('br')
      expect(wasm.headers.get('content-type')).toMatch(/^application\/wasm/)
      const ranged = await rawGet(s.port, '/b1/Build/a.wasm.br', {
        Range: 'bytes=0-0',
      })
      expect(ranged.status).toBe(206)
    } finally {
      s.stop()
    }
  })
})
