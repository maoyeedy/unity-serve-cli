import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { type ChildProcess, spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getRuntimeKey } from 'hono/adapter'
import { createApp } from '../src/app.ts'
import type { ServerConfig } from '../src/config.ts'
import { createShutdownHandler, startServer } from '../src/server.ts'
import type { BuildWatcher, WatcherListener } from '../src/watcher.ts'
import { cliEnv, makeBuild, srcCliEntry, stripAnsi } from './helpers.ts'

let root: string

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'unity-hardening-'))
  await makeBuild(join(root, 'b1'), 'a.wasm')
})

afterAll(async () => {
  await rm(root, { recursive: true, force: true })
})

function makeConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
  return {
    hostname: '127.0.0.1',
    port: 8080,
    targetDir: root,
    enableCORS: false,
    enableWasmMultithreading: true,
    ...overrides,
  }
}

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
      for (const listener of listeners) listener()
    },
    listenerCount: () => listeners.size,
    isClosed: () => closed,
  }
}

function frameId(frame: string): string | undefined {
  const match = /^id:\s*(.*)$/m.exec(frame)
  return match?.[1]?.trim()
}

/** Continuously drains an SSE response body into parseable frames. */
function captureSse(res: Response) {
  if (!res.body) throw new Error('Expected a response body for SSE')
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let readError: unknown
  let finished = false
  const done = (async () => {
    try {
      while (true) {
        const { done: closed, value } = await reader.read()
        if (closed || !value) break
        buffer += decoder.decode(value, { stream: true })
      }
    } catch (err) {
      readError = err
    } finally {
      finished = true
    }
  })()
  const frames = () =>
    buffer.split(/\r?\n\r?\n/).filter((chunk) => chunk.trim().length > 0)
  return {
    frames,
    ids: () => frames().map(frameId),
    reset: () => {
      buffer = ''
    },
    waitFor: async (pred: () => boolean, ms: number) => {
      const deadline = Date.now() + ms
      while (Date.now() < deadline) {
        if (pred()) return
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
    },
    cancel: () => reader.cancel(),
    done,
    error: () => readError,
    finished: () => finished,
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe('bound port reporting', () => {
  test('the fallback port is reported from the moment the socket listens, before the startup scan finishes', async () => {
    const blocker = createServer()
    await new Promise<void>((resolve) =>
      blocker.listen(0, '127.0.0.1', () => resolve()),
    )
    const address = blocker.address()
    const busy = typeof address === 'object' && address ? address.port : 0
    const config = makeConfig({ port: busy })
    const fake = createFakeWatcher()

    // Mirror the CLI wiring: the app reads the port through getPort and the
    // CLI updates it from the onListening callback.
    let boundPort = config.port
    const app = createApp(config, {
      watcher: fake.watcher,
      getPort: () => boundPort,
    })
    let returned = false
    let listeningPort = -1
    let listeningBeforeReturn = false
    const pending = startServer(app, config, {
      stdout: { write: () => {} },
      color: false,
      onListening: (port) => {
        listeningPort = port
        boundPort = port
        listeningBeforeReturn = !returned
      },
    }).then((running) => {
      returned = true
      return running
    })

    const deadline = Date.now() + 5000
    while (listeningPort === -1 && Date.now() < deadline) {
      await sleep(5)
    }
    try {
      expect(listeningPort).toBe(busy + 1)
      // The startup summary scan runs after listening starts, so the
      // callback fires while startServer is still pending.
      expect(listeningBeforeReturn).toBe(true)
      // The API reports the actual bound port, not the configured busy one.
      const res = await app.request('/__api/server')
      const body = (await res.json()) as { port: number; localUrl: string }
      expect(body.port).toBe(busy + 1)
      expect(body.localUrl).toBe(`http://127.0.0.1:${busy + 1}/`)
    } finally {
      const running = await pending
      await running.close()
      blocker.close()
    }
  })

  test('an ephemeral port is reported from the moment the socket listens', async () => {
    const config = makeConfig({ port: 0 })
    const fake = createFakeWatcher()
    let boundPort = config.port
    const app = createApp(config, {
      watcher: fake.watcher,
      getPort: () => boundPort,
    })
    let listeningPort = -1
    const pending = startServer(app, config, {
      stdout: { write: () => {} },
      color: false,
      onListening: (port) => {
        listeningPort = port
        boundPort = port
      },
    })
    const deadline = Date.now() + 5000
    while (listeningPort === -1 && Date.now() < deadline) {
      await sleep(5)
    }
    try {
      expect(listeningPort).toBeGreaterThan(0)
      const res = await app.request('/__api/server')
      const body = (await res.json()) as { port: number }
      expect(body.port).toBe(listeningPort)
    } finally {
      const running = await pending
      await running.close()
    }
  })
})

describe('SSE watcher bursts', () => {
  test('a synchronous burst coalesces into one frame with sequential ids and clean teardown', async () => {
    const fake = createFakeWatcher()
    const app = createApp(makeConfig(), { watcher: fake.watcher })
    const res = await app.request('/__api/events')
    expect(res.status).toBe(200)
    const sse = captureSse(res)
    try {
      await sse.waitFor(() => sse.frames().length >= 1, 3000)
      expect(sse.frames().length).toBe(1)
      expect(sse.ids()).toEqual(['0'])
      expect(fake.listenerCount()).toBe(1)

      // Three watcher events in one synchronous burst coalesce into a
      // single update frame carrying the next sequential id.
      sse.reset()
      fake.emit()
      fake.emit()
      fake.emit()
      await sse.waitFor(() => sse.frames().length >= 1, 3000)
      // No trailing frame may follow the coalesced one.
      await sleep(300)
      expect(sse.frames().length).toBe(1)
      expect(sse.ids()).toEqual(['1'])
    } finally {
      await sse.cancel()
    }
    await sse.done
    await sleep(50)
    // The unsubscribe/release teardown ran on abort.
    expect(fake.listenerCount()).toBe(0)

    // No extra frame is emitted after the stream is closed.
    sse.reset()
    fake.emit()
    await sleep(200)
    expect(sse.frames().length).toBe(0)
  })
})

describe('SSE heartbeats', () => {
  test('keepalive comments hold the stream open without emitting builds frames', async () => {
    const fake = createFakeWatcher()
    const app = createApp(makeConfig(), {
      watcher: fake.watcher,
      sseHeartbeatMs: 20,
    })
    const res = await app.request('/__api/events')
    expect(res.status).toBe(200)
    const sse = captureSse(res)
    try {
      // The initial builds frame arrives with the first sequential id.
      await sse.waitFor(() => sse.ids().includes('0'), 3000)
      expect(sse.ids()).toContain('0')

      // Keepalive comments arrive while the stream stays open.
      await sse.waitFor(
        () => sse.frames().some((frame) => frame.startsWith(': keepalive')),
        3000,
      )
      const frames = sse.frames()
      const buildsFrames = frames.filter((frame) =>
        frame.includes('event: builds'),
      )
      // Heartbeats are comment frames: no new builds event and no new id.
      expect(buildsFrames.length).toBe(1)
      expect(buildsFrames[0]).toContain('id: 0')
      expect(
        frames.filter((frame) => frame.startsWith(': keepalive')).length,
      ).toBeGreaterThan(0)
      expect(sse.error()).toBeUndefined()
      expect(sse.finished()).toBe(false)
    } finally {
      await sse.cancel()
    }
    await sse.done
    await sleep(50)
    // The unsubscribe/release teardown ran on abort.
    expect(fake.listenerCount()).toBe(0)

    // No frame, not even a heartbeat, is emitted after the stream closed.
    sse.reset()
    fake.emit()
    await sleep(200)
    expect(sse.frames().length).toBe(0)
  })
})

describe('Bun socket idle lifetime', () => {
  test.skipIf(getRuntimeKey() !== 'bun')(
    'an SSE stream stays open past the old 10 second socket idle timeout',
    async () => {
      const config = makeConfig({ port: 0 })
      const fake = createFakeWatcher()
      const app = createApp(config, { watcher: fake.watcher })
      const running = await startServer(app, config, {
        stdout: { write: () => {} },
        color: false,
      })
      const sse = captureSse(
        await fetch(`http://127.0.0.1:${running.port}/__api/events`),
      )
      try {
        // The initial builds frame arrives right away.
        await sse.waitFor(() => sse.ids().includes('0'), 5000)
        expect(sse.ids()).toContain('0')

        // Cross the old failure point: Bun used to warn and drop the
        // connection after 10 idle seconds with no response bytes.
        await sleep(10500)

        // The stream is still open and heartbeats kept it alive.
        expect(sse.error()).toBeUndefined()
        expect(sse.finished()).toBe(false)
        const keepalives = sse
          .frames()
          .filter((frame) => frame.startsWith(': keepalive'))
        expect(keepalives.length).toBeGreaterThanOrEqual(2)
      } finally {
        try {
          await sse.cancel()
        } catch {
          // The socket may already be gone.
        }
        await sse.done
        try {
          await running.close()
        } catch {
          // Tolerate an abrupt close during cleanup.
        }
      }
    },
    20000,
  )
})

describe('CLI shutdown handler', () => {
  function recorder() {
    const exits: number[] = []
    const out = { stdout: '', stderr: '' }
    return {
      exits,
      out,
      options: {
        watcher: { close: () => {} },
        running: { close: () => Promise.resolve() },
        stdout: {
          write: (chunk: string) => {
            out.stdout += chunk
          },
        },
        stderr: {
          write: (chunk: string) => {
            out.stderr += chunk
          },
        },
        exit: (code: number) => {
          exits.push(code)
        },
      },
    }
  }

  test('the first signal closes watcher and server, then exits cleanly', async () => {
    const rec = recorder()
    let watcherClosed = false
    let serverClosed = false
    const handler = createShutdownHandler({
      ...rec.options,
      watcher: {
        close: () => {
          watcherClosed = true
        },
      },
      running: {
        close: () => {
          serverClosed = true
          return Promise.resolve()
        },
      },
    })
    handler()
    await sleep(20)
    expect(watcherClosed).toBe(true)
    expect(serverClosed).toBe(true)
    expect(rec.out.stdout).toContain('Server stopped.')
    expect(rec.out.stderr).toBe('')
    expect(rec.exits).toEqual([0])
  })

  test('a second signal forces the exit before the server close settles', async () => {
    const rec = recorder()
    const handler = createShutdownHandler({
      ...rec.options,
      running: { close: () => new Promise<void>(() => {}) },
      timeoutMs: 30,
    })
    handler()
    handler()
    expect(rec.exits).toEqual([1])
    expect(rec.out.stdout).not.toContain('Server stopped.')
    expect(rec.out.stderr).toContain('forced exit')
    // The pending shutdown timer was cancelled by the forced exit.
    await sleep(60)
    expect(rec.exits).toEqual([1])
  })

  test('a close rejection is handled and exits non-zero', async () => {
    const rec = recorder()
    const handler = createShutdownHandler({
      ...rec.options,
      running: { close: () => Promise.reject(new Error('boom')) },
    })
    handler()
    await sleep(20)
    expect(rec.exits).toEqual([1])
    expect(rec.out.stderr).toContain('shutdown failed: boom')
  })

  test('a shutdown that never settles is forced out by the timer', async () => {
    const rec = recorder()
    const handler = createShutdownHandler({
      ...rec.options,
      running: { close: () => new Promise<void>(() => {}) },
      timeoutMs: 30,
    })
    handler()
    expect(rec.exits).toEqual([])
    await sleep(100)
    expect(rec.exits).toEqual([1])
    expect(rec.out.stderr).toContain('shutdown timed out')
  })
})

function waitForExit(
  child: ChildProcess,
  timeoutMs: number,
): Promise<{ code: number | null; timedOut: boolean }> {
  return new Promise((resolve) => {
    const timer = setTimeout(
      () => resolve({ code: null, timedOut: true }),
      timeoutMs,
    )
    child.on('exit', (code) => {
      clearTimeout(timer)
      resolve({ code, timedOut: false })
    })
  })
}

describe('CLI lifecycle (child process)', () => {
  test.skipIf(process.platform === 'win32')(
    'SIGTERM shuts the CLI child process down gracefully',
    async () => {
      // Windows delivers child.kill signals as hard kills, so the graceful
      // path can only be observed on POSIX, such as CI on ubuntu.
      const child = spawn(process.execPath, [srcCliEntry, root], {
        env: cliEnv({ PORT: '0' }),
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let stdout = ''
      child.stdout.on('data', (chunk: Buffer) => {
        stdout += chunk.toString()
      })
      try {
        const deadline = Date.now() + 8000
        let port = 0
        while (Date.now() < deadline && port === 0) {
          const match = /Local:\s+(http:\/\/\S+)/.exec(stripAnsi(stdout))
          if (match?.[1]) port = Number(new URL(match[1]).port)
          else await sleep(20)
        }
        expect(port).toBeGreaterThan(0)
        child.kill('SIGTERM')
        const { code, timedOut } = await waitForExit(child, 8000)
        expect(timedOut).toBe(false)
        expect(code).toBe(0)
        expect(stripAnsi(stdout)).toContain('Server stopped.')
      } finally {
        child.kill('SIGKILL')
      }
    },
    15000,
  )
})
