import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../src/app.ts'
import { CLI_NAME, VERSION } from '../src/config.ts'
import {
  type BuildWatcher,
  createBuildWatcher,
  type WatcherListener,
} from '../src/watcher.ts'
import { makeBuild } from './helpers.ts'

let root: string
let singleRoot: string

function createFakeWatcher() {
  const listeners = new Set<WatcherListener>()
  let closed = false
  const watcher: BuildWatcher = {
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    close() {
      closed = true
      listeners.clear()
    },
  }
  return {
    watcher,
    emit() {
      for (const listener of listeners) {
        listener()
      }
    },
    listenerCount() {
      return listeners.size
    },
    isClosed() {
      return closed
    },
  }
}

interface SseFrame {
  event?: string
  id?: string
  data?: string
}

function parseSseFrames(text: string): SseFrame[] {
  const frames: SseFrame[] = []
  for (const chunk of text.split(/\r?\n\r?\n/)) {
    if (!chunk.trim()) continue
    const frame: SseFrame = {}
    for (const line of chunk.split(/\r?\n/)) {
      if (line.startsWith('event:')) frame.event = line.slice(6).trim()
      else if (line.startsWith('id:')) frame.id = line.slice(3).trim()
      else if (line.startsWith('data:')) frame.data = line.slice(5).trim()
    }
    frames.push(frame)
  }
  return frames
}

async function readUntilFrameCount(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  expectedCount: number,
  state: { buffer: string },
): Promise<SseFrame[]> {
  const decoder = new TextDecoder()
  const deadline = Date.now() + 3000
  while (Date.now() < deadline) {
    const frames = parseSseFrames(state.buffer)
    if (frames.length >= expectedCount) {
      return frames
    }
    const read = await Promise.race([
      reader.read(),
      new Promise<{ done: true; value: undefined }>((resolve) =>
        setTimeout(() => resolve({ done: true, value: undefined }), 1000),
      ),
    ])
    if (read.done || !read.value) break
    state.buffer += decoder.decode(read.value, { stream: true })
  }
  return parseSseFrames(state.buffer)
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'unity-api-'))
  await makeBuild(join(root, 'zeta'), 'z.wasm.br')
  await makeBuild(join(root, 'alpha'), 'a.wasm')
  await writeFile(join(root, 'alpha', 'Build', 'a.mem'), 'heap')

  singleRoot = await mkdtemp(join(tmpdir(), 'unity-api-single-'))
  await makeBuild(singleRoot, 'root.wasm.gz')
})

afterAll(async () => {
  await rm(root, { recursive: true, force: true })
  await rm(singleRoot, { recursive: true, force: true })
})

describe('M3 JSON API and SSE endpoints', () => {
  test('GET /__api/builds returns sorted builds with rich metadata and no-store', async () => {
    const app = createApp({
      hostname: '0.0.0.0',
      port: 8080,
      targetDir: root,
      enableCORS: false,
      enableWasmMultithreading: false,
    })

    const res = await app.request('/__api/builds')
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.get('cross-origin-opener-policy')).toBeNull()
    expect(res.headers.get('cross-origin-embedder-policy')).toBeNull()

    const body = (await res.json()) as {
      targetDir: string
      hasRootBuild: boolean
      builds: Array<{
        name: string
        path: string
        compressionType: string
        multithreaded: boolean
        modifiedAt: string
        artifacts: Array<{ name: string; kind: string }>
        warnings: Array<{ code: string }>
      }>
    }
    expect(body.targetDir).toBe(root)
    expect(body.hasRootBuild).toBe(false)
    expect(body.builds.map((b) => b.name)).toEqual(['alpha', 'zeta'])

    const alpha = body.builds[0]
    expect(alpha?.multithreaded).toBe(true)
    expect(alpha?.artifacts.map((a) => a.kind)).toEqual(['mem', 'wasm'])
    expect(alpha?.warnings.map((w) => w.code)).toEqual(['mt-disabled'])

    const zeta = body.builds[1]
    expect(zeta?.compressionType).toBe('Brotli')
    expect(zeta?.warnings.map((w) => w.code)).toEqual(['brotli-non-localhost'])
  })

  test('GET /__api/builds sets hasRootBuild true when targetDir is a Unity build', async () => {
    const app = createApp({
      hostname: 'localhost',
      port: 8080,
      targetDir: singleRoot,
      enableCORS: false,
      enableWasmMultithreading: true,
    })

    const res = await app.request('/__api/builds')
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      hasRootBuild: boolean
      builds: Array<{ path: string }>
    }
    expect(body.hasRootBuild).toBe(true)
    expect(body.builds.map((b) => b.path)).toEqual(['/'])
  })

  test('GET /__api/server reports runtime server config and dynamic bound port', async () => {
    let dynamicPort = 8080
    const app = createApp(
      {
        hostname: '0.0.0.0',
        port: 8080,
        targetDir: root,
        enableCORS: true,
        enableWasmMultithreading: true,
      },
      { getPort: () => dynamicPort },
    )

    dynamicPort = 9091
    const res = await app.request('/__api/server')
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.get('access-control-allow-origin')).toBe('*')
    expect(res.headers.get('cross-origin-embedder-policy')).toBeNull()

    const body = (await res.json()) as {
      name: string
      version: string
      hostname: string
      port: number
      targetDir: string
      enableCORS: boolean
      enableWasmMultithreading: boolean
      localUrl: string
      lanUrls: string[]
    }
    expect(body.name).toBe(CLI_NAME)
    expect(body.version).toBe(VERSION)
    expect(body.hostname).toBe('0.0.0.0')
    expect(body.port).toBe(9091)
    expect(body.targetDir).toBe(root)
    expect(body.enableCORS).toBe(true)
    expect(body.enableWasmMultithreading).toBe(true)
    expect(body.localUrl).toBe('http://localhost:9091/')
    expect(Array.isArray(body.lanUrls)).toBe(true)
    for (const url of body.lanUrls) {
      expect(url).toMatch(/^http:\/\/[^:]+:9091\/$/)
    }
  })

  test('GET /__api/events streams initial builds, emits updates, and unsubscribes on cancel', async () => {
    const fake = createFakeWatcher()
    const app = createApp(
      {
        hostname: 'localhost',
        port: 8080,
        targetDir: root,
        enableCORS: false,
        enableWasmMultithreading: true,
      },
      { watcher: fake.watcher },
    )

    const res = await app.request('/__api/events')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toMatch(/^text\/event-stream/)
    expect(res.body).not.toBeNull()
    if (!res.body) {
      throw new Error('Expected response body for SSE')
    }

    const reader = res.body.getReader()
    const state = { buffer: '' }
    try {
      const firstFrames = await readUntilFrameCount(reader, 1, state)
      expect(firstFrames.length).toBeGreaterThanOrEqual(1)
      expect(firstFrames[0]?.event).toBe('builds')
      expect(firstFrames[0]?.id).toBe('0')
      const initial = JSON.parse(firstFrames[0]?.data ?? '{}') as {
        builds: Array<{ name: string }>
      }
      expect(initial.builds.map((b) => b.name)).toEqual(['alpha', 'zeta'])
      expect(fake.listenerCount()).toBe(1)

      fake.emit()
      const secondFrames = await readUntilFrameCount(reader, 2, state)
      expect(secondFrames.length).toBeGreaterThanOrEqual(2)
      expect(secondFrames[1]?.event).toBe('builds')
      expect(secondFrames[1]?.id).toBe('1')
    } finally {
      await reader.cancel()
    }

    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(fake.listenerCount()).toBe(0)
    expect(fake.isClosed()).toBe(false)
  })

  test('createBuildWatcher debounces rapid changes and ignores dot and ignored dirs', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'unity-watch-'))
    await mkdir(join(dir, '.git'), { recursive: true })
    await mkdir(join(dir, 'node_modules'), { recursive: true })

    let calls = 0
    const watcher = createBuildWatcher(dir, 50)
    const unsubscribe = watcher.subscribe(() => {
      calls += 1
    })

    try {
      await writeFile(join(dir, '.git', 'index'), 'ignored')
      await writeFile(join(dir, 'node_modules', 'pkg.json'), 'ignored')
      await new Promise((resolve) => setTimeout(resolve, 120))
      expect(calls).toBe(0)

      await writeFile(join(dir, 'a.txt'), '1')
      await writeFile(join(dir, 'b.txt'), '2')
      await new Promise((resolve) => setTimeout(resolve, 180))
      expect(calls).toBe(1)
    } finally {
      unsubscribe()
      watcher.close()
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('HTML pages switch theme tokens via ?theme= and ignore unknown values', async () => {
    const app = createApp({
      hostname: 'localhost',
      port: 8080,
      targetDir: root,
      enableCORS: false,
      enableWasmMultithreading: true,
    })

    const darkHtml = await (await app.request('/')).text()
    expect(darkHtml).toContain('--bg-window: #383838')

    const minimalHtml = await (await app.request('/?theme=minimal')).text()
    expect(minimalHtml).toContain('--bg-window: #f6f6f6')

    const lightHtml = await (
      await app.request('/__builds/?theme=unity-light')
    ).text()
    expect(lightHtml).toContain('--bg-window: #c8c8c8')

    const fallbackHtml = await (await app.request('/?theme=evil')).text()
    expect(fallbackHtml).toContain('--bg-window: #383838')
  })
})
