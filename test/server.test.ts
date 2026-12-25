import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, truncate, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { createServer } from 'node:net'
import type { NetworkInterfaceInfo } from 'node:os'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  brotliCompressSync,
  brotliDecompressSync,
  gunzipSync,
  gzipSync,
} from 'node:zlib'
import { createApp } from '../src/app.ts'
import type { ServerConfig } from '../src/config.ts'
import {
  distCliEntry,
  makeBuild,
  rawGet,
  runCli,
  type StartedServer,
  startServer,
} from './helpers.ts'

let outer: string
let root: string

const plainPayload = Buffer.from('x')
const brPayload = brotliCompressSync(plainPayload)
const gzPayload = gzipSync(plainPayload)

function makeApp(overrides: Partial<ServerConfig> = {}) {
  return createApp({
    hostname: 'localhost',
    port: 8080,
    targetDir: root,
    enableCORS: false,
    enableWasmMultithreading: true,
    ...overrides,
  })
}

async function decodeBody(
  res: Response,
  encoding: string | null,
): Promise<string> {
  const bytes = Buffer.from(await res.arrayBuffer())
  if (encoding === 'br') return brotliDecompressSync(bytes).toString('utf8')
  if (encoding === 'gzip') return gunzipSync(bytes).toString('utf8')
  return bytes.toString('utf8')
}

beforeAll(async () => {
  outer = await mkdtemp(join(tmpdir(), 'lanyard-'))
  root = join(outer, 'site')
  await makeBuild(join(root, 'b1'), 'a.wasm.br')
  for (const name of [
    'a.wasm',
    'a.wasm.br',
    'a.wasm.gz',
    'a.framework.js',
    'a.framework.js.br',
    'a.framework.js.gz',
    'a.data',
    'a.data.br',
    'a.data.gz',
    'a.mem',
    'a.mem.br',
    'a.mem.gz',
    'a.bundle',
    'a.unityweb',
    'a.symbols.json.gz',
    'a.symbols.json.br',
    'a.json',
    'A.WASM.BR',
    'a.txt',
    'manifest.webmanifest',
  ]) {
    const lower = name.toLowerCase()
    const payload = lower.endsWith('.br')
      ? brPayload
      : lower.endsWith('.gz')
        ? gzPayload
        : plainPayload
    await writeFile(join(root, 'b1', 'Build', name), payload)
  }
})

afterAll(async () => {
  await rm(outer, { recursive: true, force: true })
})

describe('lanyard HTTP app (in-process)', () => {
  test('Unity content type, Content-Encoding, and default CORS off per file suffix', async () => {
    const app = makeApp()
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
      ['a.mem', 'application/octet-stream', null],
      ['a.mem.br', 'application/octet-stream', 'br'],
      ['a.mem.gz', 'application/octet-stream', 'gzip'],
      ['a.bundle', 'application/octet-stream', null],
      ['manifest.webmanifest', 'application/manifest\\+json', null],
      ['a.unityweb', 'application/octet-stream', null],
      ['a.symbols.json.gz', 'application/octet-stream', 'gzip'],
      ['a.symbols.json.br', 'application/octet-stream', 'br'],
      ['a.json', 'application/json', null],
      ['A.WASM.BR', 'application/wasm', 'br'],
    ]

    for (const [file, type, encoding] of cases) {
      const res = await app.request(`/b1/Build/${file}`)
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toMatch(
        new RegExp(`^${type.replace('/', '\\/')}`),
      )
      expect(res.headers.get('content-encoding')).toBe(encoding)
      expect(res.headers.get('access-control-allow-origin')).toBeNull()
      expect(await decodeBody(res, encoding)).toBe('x')
    }
  })

  test('percent-encoded suffix is classified like the decoded one', async () => {
    const res = await makeApp().request('/b1/Build/a%2Ewasm.br')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toMatch(/^application\/wasm/)
    expect(res.headers.get('content-encoding')).toBe('br')
  })

  test('404 for a missing compressed file has no Content-Encoding and keeps its JSON type', async () => {
    const res = await makeApp().request('/b1/Build/missing.wasm.br')
    expect(res.status).toBe(404)
    expect(res.headers.get('content-encoding')).toBeNull()
    expect(res.headers.get('content-type')).toMatch(/^application\/json/)
  })

  test('range, conditional, and Cache-Control: no-cache revalidation keep Unity headers', async () => {
    const app = makeApp()
    const path = '/b1/Build/a.wasm.br'
    const first = await app.request(path)
    const ranged = await app.request(path, {
      headers: { Range: 'bytes=0-0' },
    })
    expect(ranged.status).toBe(206)
    expect(ranged.headers.get('content-encoding')).toBe('br')
    expect(ranged.headers.get('content-type')).toMatch(/^application\/wasm/)

    const etag = first.headers.get('etag') ?? ''
    const notModified = await app.request(path, {
      headers: { 'If-None-Match': etag },
    })
    expect(notModified.status).toBe(304)
    expect(notModified.headers.get('content-encoding')).toBe('br')
    expect(notModified.headers.get('content-type')).toMatch(
      /^application\/wasm/,
    )

    const revalidated = await app.request(path, {
      headers: {
        'Cache-Control': 'no-cache',
        'If-None-Match': etag,
      },
    })
    expect(revalidated.status).toBe(304)
    expect(revalidated.headers.get('content-encoding')).toBe('br')

    const lastModified = first.headers.get('last-modified') ?? ''
    const revalidatedByDate = await app.request(path, {
      headers: {
        'Cache-Control': 'no-cache',
        'If-Modified-Since': lastModified,
      },
    })
    expect(revalidatedByDate.status).toBe(304)
    expect(revalidatedByDate.headers.get('content-encoding')).toBe('br')
    expect(revalidatedByDate.headers.get('content-type')).toMatch(
      /^application\/wasm/,
    )
  })

  test('unsatisfiable Range returns 416 with Content-Range', async () => {
    const res = await makeApp().request('/b1/Build/a.wasm', {
      headers: { Range: 'bytes=9999-' },
    })
    expect(res.status).toBe(416)
    expect(res.headers.get('content-range')).toBe('bytes */1')
    expect(res.headers.get('content-type')).toMatch(/^application\/json/)
    expect(res.headers.get('content-encoding')).toBeNull()
  })

  test('HEAD returns empty body with Unity headers on / and compressed assets', async () => {
    const app = makeApp()
    const home = await app.request('/', { method: 'HEAD' })
    expect(home.status).toBe(200)
    expect(home.headers.get('content-type')).toMatch(/^text\/html/)
    expect(home.headers.get('cross-origin-embedder-policy')).toBe(
      'require-corp',
    )
    expect(await home.text()).toBe('')

    const wasm = await app.request('/b1/Build/a.wasm.br', { method: 'HEAD' })
    expect(wasm.status).toBe(200)
    expect(wasm.headers.get('content-type')).toMatch(/^application\/wasm/)
    expect(wasm.headers.get('content-encoding')).toBe('br')
    expect(await wasm.text()).toBe('')
  })

  test('path traversal returns 403 and malformed percent-encoding returns 400', async () => {
    const app = makeApp()
    const encodedTraversal = await app.request('/..%2f..%2fetc/passwd')
    expect(encodedTraversal.status).toBe(403)

    const badUrl = await app.request('/%ZZ')
    expect(badUrl.status).toBe(400)
  })

  test('isolation headers on HTML and scripts only', async () => {
    const app = makeApp()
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
      const res = await app.request(path)
      for (const [header, value] of Object.entries(expected)) {
        expect(res.headers.get(header)).toBe(value)
      }
    }
    for (const path of [
      '/b1/Build/a.wasm.br',
      '/b1/Build/a.data',
      '/b1/Build/a.mem',
      '/b1/Build/a.mem.br',
      '/b1/Build/missing.wasm',
    ]) {
      const res = await app.request(path)
      expect(res.headers.get('cross-origin-embedder-policy')).toBeNull()
    }
  })

  test('CORS enabled adds Access-Control-Allow-Origin and handles OPTIONS preflight', async () => {
    const app = makeApp({ enableCORS: true })
    for (const path of ['/b1/Build/a.wasm', '/', '/b1/Build/missing.wasm']) {
      const res = await app.request(path)
      expect(res.headers.get('access-control-allow-origin')).toBe('*')
    }
    const preflight = await app.request('/b1/Build/a.wasm', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://example.com',
        'Access-Control-Request-Method': 'GET',
      },
    })
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get('access-control-allow-origin')).toBe('*')
  })

  test('multithreading disabled omits isolation headers', async () => {
    const app = makeApp({ enableWasmMultithreading: false })
    for (const path of ['/', '/b1/', '/b1/Build/a.framework.js']) {
      const res = await app.request(path)
      for (const header of [
        'cross-origin-opener-policy',
        'cross-origin-embedder-policy',
        'cross-origin-resource-policy',
      ]) {
        expect(res.headers.get(header)).toBeNull()
      }
    }
  })

  test('/__builds redirects to /__builds/ and keeps the query', async () => {
    const app = makeApp()
    for (const [path, location] of [
      ['/__builds', '/__builds/'],
      ['/__builds?q=a%20b&sort=size', '/__builds/?q=a%20b&sort=size'],
    ] as const) {
      const res = await app.request(path)
      expect([path, res.status, res.headers.get('location')]).toEqual([
        path,
        301,
        location,
      ])
    }
  })

  test('builds added after app creation appear on / and /__builds/', async () => {
    const app = makeApp()
    // [^"]* tolerates the scoped-style hash classes Svelte adds to elements.
    expect(await (await app.request('/')).text()).not.toMatch(
      /build-name[^"]*">late</,
    )
    await makeBuild(join(root, 'late'), 'z.wasm')
    for (const path of ['/', '/__builds/']) {
      expect(await (await app.request(path)).text()).toMatch(
        /build-name[^"]*">late</,
      )
    }
  })

  test('a target directory that is itself a build serves it at / and lists it at /__builds/', async () => {
    const single = join(outer, 'single')
    await makeBuild(single, 'a.wasm')
    await makeBuild(join(single, 'nested'), 'n.wasm')
    const app = makeApp({ targetDir: single })
    expect(await (await app.request('/')).text()).toMatch(/BUILD-INDEX/)
    const list = await app.request('/__builds/')
    expect(list.status).toBe(200)
    const html = await list.text()
    expect(html).toMatch(/build-name[^"]*">nested</)
    expect(html).toMatch(/href="\/nested\/"/)
  })
})

describe('service workers', () => {
  test('a worker load gets a self-removing worker at any path, and other requests get the file', async () => {
    const dir = join(outer, 'pwa')
    await makeBuild(join(dir, 'game'))
    const real = 'self.addEventListener("fetch", () => {})'
    await writeFile(join(dir, 'game', 'ServiceWorker.js'), real)
    const cases = [
      [dir, '/game/ServiceWorker.js'],
      [dir, '/ServiceWorker.js'],
      [dir, '/game/missing/sw.js'],
      [dir, '/'],
      [join(dir, 'game'), '/ServiceWorker.js'],
    ] as const
    for (const [targetDir, path] of cases) {
      const res = await makeApp({ targetDir }).request(path, {
        headers: { 'Service-Worker': 'script' },
      })
      expect([path, res.status]).toEqual([path, 200])
      expect(res.headers.get('content-type')).toMatch(/javascript/)
      expect(res.headers.get('cache-control')).toBe('no-store')
      const body = await res.text()
      expect(body).toContain('self.registration.unregister()')
      expect(body).toContain("startsWith('UnityCache')")
    }

    const plain = await makeApp({ targetDir: dir }).request(
      '/game/ServiceWorker.js',
    )
    expect(await plain.text()).toBe(real)
  })

  test('a worker load under a foreign Host name is still refused', async () => {
    const res = await makeApp().request('/ServiceWorker.js', {
      headers: { 'Service-Worker': 'script', Host: 'example.com' },
    })
    expect(res.status).toBe(403)
  })
})

describe('device lines', () => {
  const own: NetworkInterfaceInfo = {
    address: '192.168.1.5',
    netmask: '255.255.255.0',
    family: 'IPv4',
    mac: '00:00:00:00:00:00',
    internal: false,
    cidr: '192.168.1.5/24',
  }

  test('each other device is reported once, on its first request, and this PC never', async () => {
    const seen: string[] = []
    const app = createApp(
      {
        hostname: '0.0.0.0',
        port: 8658,
        targetDir: root,
        enableCORS: false,
        enableWasmMultithreading: true,
      },
      {
        onDevice: (address) => seen.push(address),
        interfaces: () => [own],
      },
    )
    const cases: ReadonlyArray<readonly [peer: string, path: string]> = [
      ['127.0.0.1', '/'],
      ['::1', '/'],
      ['::ffff:127.0.0.1', '/'],
      ['192.168.1.5', '/'],
      ['::ffff:192.168.1.5', '/'],
      ['192.168.1.57', '/missing'],
      ['192.168.1.57', '/'],
      ['::ffff:192.168.1.57', '/b1/'],
      ['192.168.1.58', '/'],
    ]
    for (const [address, path] of cases) {
      await app.request(path, {}, { requestIP: () => ({ address }) })
    }
    // A worker load is answered early and still counts, on either runtime.
    await app.request(
      '/sw.js',
      { headers: { 'Service-Worker': 'script' } },
      { incoming: { socket: { remoteAddress: '192.168.1.59' } } },
    )
    expect(seen).toEqual(['192.168.1.57', '192.168.1.58', '192.168.1.59'])
  })
})

describe('lanyard CLI and runtime lifecycle', () => {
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
      expect(s.stdout()).toContain(
        `Port ${busy} is in use, trying ${busy + 1}...`,
      )
      expect((await fetch(`${s.base}/__builds/`)).status).toBe(200)
    } finally {
      s?.stop()
      blocker.close()
    }
  })

  for (const [other, host] of [
    ['0.0.0.0', 'localhost'],
    ['0.0.0.0', '127.0.0.1'],
    ['::', 'localhost'],
  ] as const) {
    test(`a server on ${other} makes the port busy for --host ${host}`, async () => {
      const blocker = createServer()
      await new Promise<void>((resolve) =>
        blocker.listen(0, other, () => resolve()),
      )
      const address = blocker.address()
      const busy = typeof address === 'object' && address ? address.port : 0
      let s: StartedServer | undefined
      try {
        s = await startServer(root, { HOST: host, PORT: String(busy) })
        expect(s.port).toBe(busy + 1)
      } finally {
        s?.stop()
        blocker.close()
      }
    })
  }

  test('PORT=0 binds an ephemeral port on Bun', async () => {
    const s = await startServer(root, { PORT: '0' })
    try {
      expect(s.port).toBeGreaterThan(0)
      expect((await fetch(`${s.base}/__builds/`)).status).toBe(200)
    } finally {
      s.stop()
    }
  })

  test('invalid PORT values exit non-zero with a clear message', async () => {
    for (const port of ['abc', '-1', '65536', '']) {
      const { code, stdout, stderr } = await runCli([root], { PORT: port })
      expect(code).toBe(1)
      expect(stdout).toBe('')
      expect(stderr).toContain(`Invalid value for PORT: '${port}'`)
    }
  })

  test('unassignable HOST fails immediately under Bun instead of scanning to 65535', async () => {
    const { code, stdout, stderr } = await runCli([root], {
      HOST: '203.0.113.1',
      PORT: '59123',
    })
    expect(code).toBe(1)
    expect(stdout).toBe('')
    expect(stderr).toContain('Cannot listen on 203.0.113.1:59123')
  })

  test.skipIf(!existsSync(distCliEntry) && !process.env.CI)(
    'built Node CLI (dist/cli.js) boots via @hono/node-server and supports PORT=0',
    async () => {
      const s = await startServer(
        root,
        { PORT: '0' },
        { command: 'node', entry: distCliEntry },
      )
      try {
        expect(s.port).toBeGreaterThan(0)
        const home = await fetch(`${s.base}/__builds/`)
        expect(home.status).toBe(200)
        const wasm = await fetch(`${s.base}/b1/Build/a.wasm.br`)
        expect(wasm.status).toBe(200)
        expect(wasm.headers.get('content-encoding')).toBe('br')
        expect(wasm.headers.get('content-type')).toMatch(/^application\/wasm/)
        expect(await wasm.text()).toBe('x')
        const ranged = await rawGet(s.port, '/b1/Build/a.wasm.br', {
          Range: 'bytes=0-0',
        })
        expect(ranged.status).toBe(206)
      } finally {
        s.stop()
      }
    },
  )

  test.skipIf(!existsSync(distCliEntry) && !process.env.CI)(
    'built Node CLI closes the connection when a file is cut short during its download',
    async () => {
      const dir = await mkdtemp(join(tmpdir(), 'unity-short-'))
      const file = join(dir, 'big.data')
      // Far more than the socket buffers hold, so most of it is still unread.
      const size = 64 * 1024 * 1024
      await writeFile(file, Buffer.alloc(size))
      const s = await startServer(
        dir,
        {},
        { command: 'node', entry: distCliEntry },
      )
      try {
        const outcome = await new Promise<string>((resolve, reject) => {
          const req = request(
            { host: 'localhost', port: s.port, path: '/big.data' },
            (res) => {
              let received = 0
              const timer = setTimeout(() => {
                resolve('stalled')
                req.destroy()
              }, 5000)
              res.once('data', () => {
                res.pause()
                truncate(file, 1024).then(() => res.resume(), reject)
              })
              res.on('data', (chunk: Buffer) => {
                received += chunk.length
              })
              res.on('error', () => {})
              res.on('close', () => {
                clearTimeout(timer)
                resolve(received < size ? 'closed short' : 'complete')
              })
            },
          )
          req.on('error', reject)
          req.end()
        })
        expect(outcome).toBe('closed short')
      } finally {
        s.stop()
        await rm(dir, { recursive: true, force: true })
      }
    },
    20000,
  )
})
