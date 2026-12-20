import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../src/app.ts'
import type { ServerConfig } from '../src/config.ts'

/**
 * Symlinks need elevated rights on some Windows CI runners. The probe runs
 * at module load so test.skipIf can see the result; the fixtures themselves
 * are created in beforeAll.
 */
function probeSymlinks(): boolean {
  const dir = mkdtempSync(join(tmpdir(), 'unity-serve-symlink-probe-'))
  try {
    mkdirSync(join(dir, 'real'))
    writeFileSync(join(dir, 'real', 'f.txt'), 'x')
    symlinkSync(join(dir, 'real'), join(dir, 'dir-link'), 'dir')
    symlinkSync(join(dir, 'real', 'f.txt'), join(dir, 'file-link'), 'file')
    return true
  } catch {
    return false
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const symlinksSupported = probeSymlinks()

let outer: string
let root: string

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

beforeAll(async () => {
  outer = await mkdtemp(join(tmpdir(), 'unity-serve-static-'))
  root = join(outer, 'site')
  await mkdir(join(root, 'b1', 'Build'), { recursive: true })
  await writeFile(join(root, 'b1', 'index.html'), '<html>B1-INDEX</html>')
  await writeFile(join(root, 'b1', 'Build', 'a.wasm'), 'wasm-bytes')
  await mkdir(join(root, 'jsdir.js'), { recursive: true })
  await writeFile(join(root, 'jsdir.js', 'index.html'), '<html>JS-DIR</html>')
  await writeFile(join(root, 'file.txt'), '0123456789')
  await writeFile(join(root, 'empty.bin'), '')
  await mkdir(join(root, 'realdir'), { recursive: true })
  await writeFile(join(root, 'realdir', 'inner.txt'), 'inner')
  // A directory whose index.html is itself a directory, not a file.
  await mkdir(join(root, 'baddir', 'index.html'), { recursive: true })
  const outside = join(outer, 'outside')
  await mkdir(outside, { recursive: true })
  await writeFile(join(outside, 'secret.txt'), 'secret')
  await writeFile(join(outside, 'secret.html'), 'outside-secret')

  if (symlinksSupported) {
    await symlink(outside, join(root, 'escape-dir'), 'dir')
    await symlink(
      join(outside, 'secret.txt'),
      join(root, 'escape.wasm.br'),
      'file',
    )
    await symlink(join(root, 'realdir'), join(root, 'inner-link'), 'dir')
    await symlink(root, join(outer, 'rootlink'), 'dir')
    // A safe directory whose index.html symlinks outside the root.
    await mkdir(join(root, 'safe-dir'), { recursive: true })
    await symlink(
      join(outside, 'secret.html'),
      join(root, 'safe-dir', 'index.html'),
      'file',
    )
    // A safe directory whose index.html symlinks to an internal file.
    await mkdir(join(root, 'inner-dir'), { recursive: true })
    await symlink(
      join(root, 'realdir', 'inner.txt'),
      join(root, 'inner-dir', 'index.html'),
      'file',
    )
    // A safe directory whose index.html symlinks to an internal directory.
    await mkdir(join(root, 'dirlink'), { recursive: true })
    await symlink(
      join(root, 'realdir'),
      join(root, 'dirlink', 'index.html'),
      'dir',
    )
  }
})

afterAll(async () => {
  await rm(outer, { recursive: true, force: true })
})

describe('directory URL canonicalization', () => {
  test('a directory without trailing slash returns a local 301 to the canonical slash URL', async () => {
    const res = await makeApp().request('/b1')
    expect(res.status).toBe(301)
    expect(res.headers.get('location')).toBe('/b1/')
    expect(res.headers.get('content-encoding')).toBeNull()
    expect(res.headers.get('content-type')).toBeNull()
    expect(res.headers.get('cross-origin-opener-policy')).toBeNull()
    expect(res.headers.get('cross-origin-embedder-policy')).toBeNull()
    expect(res.headers.get('cross-origin-resource-policy')).toBeNull()
    expect(await res.text()).toBe('')
  })

  test('Unity headers stay off a redirect for a directory named like a script', async () => {
    const res = await makeApp().request('/jsdir.js')
    expect(res.status).toBe(301)
    expect(res.headers.get('location')).toBe('/jsdir.js/')
    expect(res.headers.get('content-encoding')).toBeNull()
    expect(res.headers.get('content-type')).toBeNull()
    expect(res.headers.get('cross-origin-embedder-policy')).toBeNull()
  })

  test('the query string survives directory canonicalization', async () => {
    const res = await makeApp().request('/b1?foo=bar&baz=1')
    expect(res.status).toBe(301)
    expect(res.headers.get('location')).toBe('/b1/?foo=bar&baz=1')
  })

  test('request paths with leading double slashes redirect to same-origin Locations', async () => {
    const cases = [
      { path: '//b1', location: '/b1/' },
      { path: '///b1', location: '/b1/' },
      { path: '//b1?foo=bar', location: '/b1/?foo=bar' },
    ]
    for (const c of cases) {
      const res = await makeApp().request(c.path)
      expect(res.status).toBe(301)
      expect(res.headers.get('location')).toBe(c.location)
    }
  })

  test('a directory with trailing slash serves index.html with 200', async () => {
    const res = await makeApp().request('/b1/')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toMatch(/^text\/html/)
    expect(res.headers.get('cross-origin-embedder-policy')).toBe('require-corp')
    expect(await res.text()).toBe('<html>B1-INDEX</html>')
  })

  test('an index.html that is a directory returns 404 JSON without Unity headers', async () => {
    const res = await makeApp().request('/baddir/')
    expect(res.status).toBe(404)
    expect(res.headers.get('content-encoding')).toBeNull()
    expect(res.headers.get('content-type')).toMatch(/^application\/json/)
    expect(res.headers.get('cross-origin-embedder-policy')).toBeNull()
    expect((await res.json()).statusCode).toBe(404)
  })
})

describe('symlink containment', () => {
  test.skipIf(!symlinksSupported)(
    'a file symlink escaping the target root returns 403 JSON without Unity headers',
    async () => {
      const res = await makeApp().request('/escape.wasm.br')
      expect(res.status).toBe(403)
      expect(res.headers.get('content-encoding')).toBeNull()
      expect(res.headers.get('content-type')).toMatch(/^application\/json/)
      expect(res.headers.get('cross-origin-embedder-policy')).toBeNull()
      expect((await res.json()).statusCode).toBe(403)
    },
  )

  test.skipIf(!symlinksSupported)(
    'a directory symlink escaping the target root returns 403 with and without trailing slash',
    async () => {
      for (const path of [
        '/escape-dir',
        '/escape-dir/',
        '/escape-dir/secret.txt',
      ]) {
        const res = await makeApp().request(path)
        expect(res.status).toBe(403)
      }
    },
  )

  test.skipIf(!symlinksSupported)(
    'a symlinked target root is allowed',
    async () => {
      const app = makeApp({ targetDir: join(outer, 'rootlink') })
      const res = await app.request('/file.txt')
      expect(res.status).toBe(200)
      expect(await res.text()).toBe('0123456789')
    },
  )

  test.skipIf(!symlinksSupported)(
    'a symlink staying inside the target root is allowed',
    async () => {
      const res = await makeApp().request('/inner-link/inner.txt')
      expect(res.status).toBe(200)
      expect(await res.text()).toBe('inner')
    },
  )

  test.skipIf(!symlinksSupported)(
    'an index.html symlink escaping the root returns 403 for the slash URL',
    async () => {
      const res = await makeApp().request('/safe-dir/')
      expect(res.status).toBe(403)
      expect(res.headers.get('content-encoding')).toBeNull()
      expect(res.headers.get('content-type')).toMatch(/^application\/json/)
      expect(res.headers.get('cross-origin-embedder-policy')).toBeNull()
      expect((await res.json()).statusCode).toBe(403)
    },
  )

  test.skipIf(!symlinksSupported)(
    'an index.html symlink staying inside the root is allowed',
    async () => {
      const res = await makeApp().request('/inner-dir/')
      expect(res.status).toBe(200)
      expect(await res.text()).toBe('inner')
    },
  )

  test.skipIf(!symlinksSupported)(
    'an index.html symlink to an internal directory returns 404',
    async () => {
      const res = await makeApp().request('/dirlink/')
      expect(res.status).toBe(404)
      expect(res.headers.get('content-encoding')).toBeNull()
      expect(res.headers.get('content-type')).toMatch(/^application\/json/)
      expect((await res.json()).statusCode).toBe(404)
    },
  )
})

describe('range and conditional request pinning', () => {
  test('multi-range and malformed Range headers fall back to a full 200', async () => {
    for (const range of [
      'bytes=0-1,3-4',
      'bytes=abc',
      'items=0-1',
      'bytes=',
      'bytes=-',
    ]) {
      const res = await makeApp().request('/file.txt', {
        headers: { range },
      })
      expect(res.status).toBe(200)
      expect(res.headers.get('content-range')).toBeNull()
      expect(res.headers.get('content-length')).toBe('10')
      expect(await res.text()).toBe('0123456789')
    }
  })

  test('suffix ranges are satisfied from the end of the file', async () => {
    const cases: ReadonlyArray<{
      range: string
      status: number
      contentRange: string
      length?: string
      body?: string
    }> = [
      {
        range: 'bytes=-2',
        status: 206,
        contentRange: 'bytes 8-9/10',
        length: '2',
        body: '89',
      },
      {
        range: 'bytes=-20',
        status: 206,
        contentRange: 'bytes 0-9/10',
        length: '10',
        body: '0123456789',
      },
      { range: 'bytes=-0', status: 416, contentRange: 'bytes */10' },
    ]
    for (const c of cases) {
      const res = await makeApp().request('/file.txt', {
        headers: { range: c.range },
      })
      expect(res.status).toBe(c.status)
      expect(res.headers.get('content-range')).toBe(c.contentRange)
      if (c.length !== undefined && c.body !== undefined) {
        expect(res.headers.get('content-length')).toBe(c.length)
        expect(await res.text()).toBe(c.body)
      }
    }
  })

  test('empty file serves 200 with content-length 0 and rejects ranges with 416', async () => {
    const ok = await makeApp().request('/empty.bin')
    expect(ok.status).toBe(200)
    expect(ok.headers.get('content-length')).toBe('0')
    expect(await ok.text()).toBe('')

    for (const range of ['bytes=0-', 'bytes=0-0', 'bytes=-1']) {
      const res = await makeApp().request('/empty.bin', {
        headers: { range },
      })
      expect(res.status).toBe(416)
      expect(res.headers.get('content-range')).toBe('bytes */0')
    }
  })

  test('HEAD returns GET headers with content-length and an empty body', async () => {
    const plain = await makeApp().request('/file.txt', { method: 'HEAD' })
    expect(plain.status).toBe(200)
    expect(plain.headers.get('content-length')).toBe('10')
    expect(await plain.text()).toBe('')

    const ranged = await makeApp().request('/file.txt', {
      method: 'HEAD',
      headers: { range: 'bytes=0-4' },
    })
    expect(ranged.status).toBe(206)
    expect(ranged.headers.get('content-range')).toBe('bytes 0-4/10')
    expect(ranged.headers.get('content-length')).toBe('5')
    expect(await ranged.text()).toBe('')
  })

  test('if-none-match returns 304 with no body or content-length, ahead of Range', async () => {
    const app = makeApp()
    const first = await app.request('/file.txt')
    const etag = first.headers.get('etag')
    expect(etag).not.toBeNull()
    const res = await app.request('/file.txt', {
      headers: { 'if-none-match': etag ?? '', range: 'bytes=0-4' },
    })
    expect(res.status).toBe(304)
    expect(res.headers.get('etag')).toBe(etag)
    expect(res.headers.get('content-length')).toBeNull()
    expect(res.headers.get('content-range')).toBeNull()
    expect(await res.text()).toBe('')
  })

  test('single ranges return 206 with content-range and ranged content-length', async () => {
    const cases: ReadonlyArray<{
      range: string
      status: number
      contentRange: string
      length?: string
      body?: string
    }> = [
      {
        range: 'bytes=0-4',
        status: 206,
        contentRange: 'bytes 0-4/10',
        length: '5',
        body: '01234',
      },
      {
        range: 'bytes=5-',
        status: 206,
        contentRange: 'bytes 5-9/10',
        length: '5',
        body: '56789',
      },
      {
        range: 'bytes=0-99',
        status: 206,
        contentRange: 'bytes 0-9/10',
        length: '10',
        body: '0123456789',
      },
      { range: 'bytes=10-', status: 416, contentRange: 'bytes */10' },
    ]
    for (const c of cases) {
      const res = await makeApp().request('/file.txt', {
        headers: { range: c.range },
      })
      expect(res.status).toBe(c.status)
      expect(res.headers.get('content-range')).toBe(c.contentRange)
      if (c.length !== undefined && c.body !== undefined) {
        expect(res.headers.get('content-length')).toBe(c.length)
        expect(await res.text()).toBe(c.body)
      }
    }
  })
})
