import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { connect, createServer } from 'node:net'
import { hostname, tmpdir } from 'node:os'
import { basename, dirname, join, parse, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../src/app.ts'
import type { ServerConfig } from '../src/config.ts'
import { scanBuilds } from '../src/scanner.ts'
import { isPortTaken, listenLoopbacks, startServer } from '../src/server.ts'
import { type BuildWatcher, createBuildWatcher } from '../src/watcher.ts'

let outer: string
let root: string

async function put(path: string, content = 'x'): Promise<void> {
  const file = join(root, ...path.split('/'))
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, content)
}

function config(overrides: Partial<ServerConfig> = {}): ServerConfig {
  return {
    hostname: 'localhost',
    port: 8080,
    targetDir: root,
    enableCORS: false,
    enableWasmMultithreading: true,
    ...overrides,
  }
}

beforeAll(async () => {
  outer = await mkdtemp(join(tmpdir(), 'unity-rules-'))
  root = join(outer, 'site')
  for (const path of [
    'game/index.html',
    'game/Build/a.wasm',
    'game/TemplateData/style.css',
    'game/StreamingAssets/s.txt',
    'game/Temp/t.txt',
    'game/Obj/o.txt',
    'game/.env',
    '.env',
    '.git/config',
    '.well-known/w.txt',
    'Library/l.txt',
    'Temp/t.txt',
    'Obj/o.txt',
    'sub/node_modules/n.txt',
    'plain/Temp',
  ]) {
    await put(path)
  }
})

afterAll(async () => {
  await rm(outer, { recursive: true, force: true })
})

describe('build discovery', () => {
  test('a custom template with index.html and a Build loader is a build', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'unity-custom-'))
    try {
      for (const name of ['custom', 'noindex']) {
        await mkdir(join(dir, name, 'Build'), { recursive: true })
        await writeFile(join(dir, name, 'Build', 'a.loader.js'), 'x')
        await writeFile(join(dir, name, 'Build', 'a.wasm'), 'x')
      }
      await writeFile(join(dir, 'custom', 'index.html'), 'CUSTOM')
      expect((await scanBuilds(dir)).map((b) => b.path)).toEqual(['/custom/'])

      const app = createApp(config({ targetDir: join(dir, 'custom') }))
      expect(await (await app.request('/')).text()).toBe('CUSTOM')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('threads are reported when a worker file or the loader proves them', async () => {
    const threadedLoader = 'e("Your browser does not support multithreading.")'
    const table: ReadonlyArray<
      readonly [file: string, content: string, threaded: boolean]
    > = [
      ['a.worker.js', 'x', true],
      ['a.worker.js.br', 'x', true],
      ['a.worker.js.gz', 'x', true],
      ['a.worker.js.unityweb', 'x', true],
      ['a.loader.js', threadedLoader, true],
      ['a.loader.js', 'var mainScriptUrlOrBlob', true],
      ['a.loader.js', 'plain loader', false],
      ['a.mem', 'x', false],
      ['a.mem.br', 'x', false],
    ]
    for (const [file, content, threaded] of table) {
      const dir = await mkdtemp(join(tmpdir(), 'unity-threads-'))
      try {
        await mkdir(join(dir, 'TemplateData'))
        await mkdir(join(dir, 'Build'))
        await writeFile(join(dir, 'Build', 'a.wasm'), 'x')
        await writeFile(join(dir, 'Build', file), content)
        const [build] = await scanBuilds(dir, {
          enableWasmMultithreading: false,
        })
        expect([file, build?.multithreaded]).toEqual([file, threaded])
        expect(build?.warnings.map((w) => w.code)).toEqual(
          threaded ? ['mt-disabled'] : [],
        )
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  })
})

test('live updates resume after the served folder is deleted and recreated', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'unity-rewatch-'))
  const served = join(dir, 'served')
  await mkdir(served)
  const watcher = createBuildWatcher(served, 20, undefined, undefined, 50)
  let calls = 0
  watcher.subscribe(() => {
    calls += 1
  })
  const notified = async (change: () => Promise<unknown>) => {
    await Bun.sleep(300)
    const before = calls
    await change()
    const deadline = Date.now() + 3000
    while (calls === before && Date.now() < deadline) await Bun.sleep(20)
    return calls > before
  }
  try {
    await rm(served, { recursive: true, force: true })
    await Bun.sleep(300)
    expect(await notified(() => mkdir(served))).toBe(true)
    expect(await notified(() => writeFile(join(served, 'a.txt'), 'x'))).toBe(
      true,
    )
    // Replaced between two looks at the folder.
    await rm(served, { recursive: true, force: true })
    await mkdir(served)
    expect(await notified(() => writeFile(join(served, 'b.txt'), 'x'))).toBe(
      true,
    )
  } finally {
    watcher.close()
    await rm(dir, { recursive: true, force: true })
  }
}, 20000)

test('files of a served drive root are not forbidden', async () => {
  const file = fileURLToPath(new URL('../package.json', import.meta.url))
  const drive = parse(file).root
  const app = createApp(config({ targetDir: drive }))
  const missing = await app.request('/lanyard-missing-file.txt')
  expect(missing.status).toBe(404)
  const segments = relative(drive, file).split(sep)
  // The checkout may sit below a folder that is hidden from a served drive.
  const hidden = segments.some(
    (name) =>
      name.startsWith('.') ||
      ['node_modules', 'Library', 'Temp', 'Obj'].includes(name),
  )
  const res = await app.request(`/${segments.join('/')}`)
  expect(res.status).toBe(hidden ? 404 : 200)
})

test('ignored folder names above the served folder hide nothing', async () => {
  await put('Temp/Library/served/a.txt')
  const served = join(root, 'Temp', 'Library', 'served')
  const app = createApp(config({ targetDir: served }))
  expect((await app.request('/a.txt')).status).toBe(200)
})

describe('port choice', () => {
  async function holdLoopback(
    host = '127.0.0.1',
  ): Promise<{ port: number; close(): void } | null> {
    const holder = createServer()
    const listening = await new Promise<boolean>((resolve) => {
      holder.once('error', () => resolve(false))
      holder.listen(0, host, () => resolve(true))
    })
    if (!listening) return null
    const address = holder.address()
    const port = typeof address === 'object' && address ? address.port : 0
    return { port, close: () => holder.close() }
  }

  test('a port held on either loopback address is busy for wildcard and localhost binds', async () => {
    for (const held of ['127.0.0.1', '::1']) {
      // A PC without IPv6 has nothing to hold on ::1.
      const holder = await holdLoopback(held)
      if (!holder) continue
      try {
        for (const host of ['localhost', '0.0.0.0', '::']) {
          expect([held, host, await isPortTaken(host, holder.port)]).toEqual([
            held,
            host,
            true,
          ])
        }
      } finally {
        holder.close()
      }
    }
    expect(await isPortTaken('localhost', 0)).toBe(false)
  })

  test('the default host answers on 127.0.0.1 and ::1', async () => {
    const running = await startServer(
      createApp(config()),
      config({ port: 0 }),
      { stdout: { write: () => true } },
    )
    const ipv6 = await new Promise<boolean>((resolve) => {
      const probe = createServer()
      probe.once('error', () => resolve(false))
      probe.listen(0, '::1', () => probe.close(() => resolve(true)))
    })
    try {
      for (const host of ['127.0.0.1', ...(ipv6 ? ['[::1]'] : [])]) {
        const res = await fetch(`http://${host}:${running.port}/__api/server`)
        expect([host, res.status]).toEqual([host, 200])
      }
    } finally {
      await running.close()
    }
  })

  test('localhost listens on the loopback addresses that exist, on one port', async () => {
    const table: ReadonlyArray<
      readonly [
        missing: readonly string[],
        busy: readonly string[],
        open: readonly string[],
      ]
    > = [
      [[], [], ['127.0.0.1:5000', '::1:5000']],
      [['::1'], [], ['127.0.0.1:5000']],
      [['127.0.0.1'], [], ['::1:5000']],
      [[], ['::1'], []],
      [['127.0.0.1', '::1'], [], []],
    ]
    for (const [missing, busy, open] of table) {
      const listening = new Set<string>()
      const bound = listenLoopbacks(
        5000,
        async (address, port) => {
          // Bun reports a missing address as a busy port.
          if (missing.includes(address) || busy.includes(address)) {
            throw new Error('EADDRINUSE')
          }
          listening.add(`${address}:${port}`)
          return {
            port,
            close: async () => {
              listening.delete(`${address}:${port}`)
            },
          }
        },
        async (address) => {
          if (missing.includes(address)) throw new Error('EADDRNOTAVAIL')
        },
      )
      const server = await bound.catch(() => null)
      expect([missing, busy, [...listening]]).toEqual([
        missing,
        busy,
        [...open],
      ])
      expect(server === null).toBe(open.length === 0)
      await server?.close()
      expect(listening.size).toBe(0)
    }
  })

  test('the default host moves past a port held on 127.0.0.1', async () => {
    const holder = await holdLoopback()
    if (!holder) throw new Error('cannot listen on 127.0.0.1')
    const running = await startServer(
      createApp(config()),
      config({ port: holder.port }),
      { stdout: { write: () => true } },
    )
    try {
      expect(running.port).not.toBe(holder.port)
    } finally {
      await running.close()
      holder.close()
    }
  })
})

test('a malformed Host header is a 400 on a real socket', async () => {
  const app = createApp(config())
  const server = Bun.serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 })
  try {
    const reply = await new Promise<string>((resolve, reject) => {
      let text = ''
      const socket = connect(server.port ?? 0, '127.0.0.1', () => {
        socket.write('GET / HTTP/1.1\r\nHost: a b\r\nConnection: close\r\n\r\n')
      })
      socket.on('data', (chunk) => {
        text += chunk.toString()
      })
      socket.on('end', () => resolve(text))
      socket.on('error', reject)
    })
    expect(reply.split('\r\n')[0]).toContain(' 400 ')
  } finally {
    await server.stop(true)
  }
})

test('HEAD on the event stream subscribes nothing', async () => {
  let subscribers = 0
  const watcher: BuildWatcher = {
    subscribe: () => {
      subscribers += 1
      return () => {
        subscribers -= 1
      }
    },
    close: () => {},
  }
  const app = createApp(config(), { watcher })
  const res = await app.request('/__api/events', { method: 'HEAD' })
  await Bun.sleep(50)
  expect(res.status).toBe(200)
  expect(res.headers.get('content-type')).toMatch(/^text\/event-stream/)
  expect(subscribers).toBe(0)
})

test('a loopback server answers only localhost and loopback Host names', async () => {
  const foreign = ['evil.example', '192.168.1.5', 'localhost.evil.example']
  const table: ReadonlyArray<
    readonly [bind: string, host: string, status: number]
  > = [
    ...['localhost', '127.0.0.1', '::1'].flatMap((bind) =>
      [...foreign, hostname() + '.example'].map(
        (host) => [bind, host, 403] as const,
      ),
    ),
    ...['localhost', 'LocalHost:8080', '127.0.0.1:8080', '[::1]:8080'].map(
      (host) => ['localhost', host, 200] as const,
    ),
    ...['0.0.0.0', '::', '192.168.1.5'].flatMap((bind) =>
      [...foreign, hostname(), 'localhost'].map(
        (host) => [bind, host, 200] as const,
      ),
    ),
  ]
  for (const [bind, host, status] of table) {
    const app = createApp(config({ hostname: bind }))
    for (const path of ['/', '/__api/server', '/game/index.html']) {
      const res = await app.request(path, { headers: { host } })
      expect([bind, host, path, res.status]).toEqual([bind, host, path, status])
    }
  }
})

test('dot entries, and ignored folders outside a build, are not served', async () => {
  const table: ReadonlyArray<readonly [path: string, status: number]> = [
    ['/.env', 404],
    ['/.git/config', 404],
    ['/.git', 404],
    ['/.well-known/w.txt', 404],
    ['/game/.env', 404],
    ['/%2Eenv', 404],
    ['/Library/l.txt', 404],
    ['/Library/', 404],
    ['/Temp/t.txt', 404],
    ['/Obj/o.txt', 404],
    ['/sub/node_modules/n.txt', 404],
    ['/game/index.html', 200],
    ['/game/Build/a.wasm', 200],
    ['/game/TemplateData/style.css', 200],
    ['/game/StreamingAssets/s.txt', 200],
    ['/game/Temp/t.txt', 200],
    ['/game/Obj/o.txt', 200],
    ['/plain/Temp', 200],
  ]
  const app = createApp(config())
  for (const [path, status] of table) {
    const res = await app.request(path)
    expect([path, res.status]).toEqual([path, status])
  }
  if (process.platform === 'win32') {
    // Short names and streams are other spellings of the same hidden files.
    const spellings = ['/.env::$DATA', '/Library::$INDEX_ALLOCATION/l.txt']
    if (existsSync(join(root, 'GIT~1'))) spellings.push('/GIT~1/config')
    if (existsSync(join(root, 'ENV~1'))) spellings.push('/ENV~1')
    for (const path of spellings) {
      const res = await app.request(path)
      expect([path, res.status]).toEqual([path, 404])
    }
  }
})

test('only this PC receives the absolute path of the served folder', async () => {
  const app = createApp(config({ hostname: '0.0.0.0' }))
  const peers: ReadonlyArray<readonly [address: string, local: boolean]> = [
    ['127.0.0.1', true],
    ['::1', true],
    ['::ffff:127.0.0.1', true],
    ['192.168.1.20', false],
    ['::ffff:192.168.1.20', false],
    ['fe80::1', false],
  ]
  const escaped = JSON.stringify(outer).slice(1, -1)
  for (const [address, local] of peers) {
    // The connection objects @hono/node-server and Bun.serve pass as env.
    const environments = [
      { incoming: { socket: { remoteAddress: address } } },
      { requestIP: () => ({ address }) },
    ]
    for (const env of environments) {
      for (const path of ['/__api/server', '/__api/builds', '/__builds/']) {
        const text = await (await app.request(path, {}, env)).text()
        const full = text.includes(escaped) || text.includes(outer)
        expect([address, path, full]).toEqual([address, path, local])
        expect(text).toContain(basename(root))
      }
      const res = await app.request('/__api/events', {}, env)
      const reader = res.body?.getReader()
      const frame = new TextDecoder().decode((await reader?.read())?.value)
      await reader?.cancel()
      expect([address, frame.includes(escaped)]).toEqual([address, local])
    }
  }
})
