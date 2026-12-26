import { beforeAll, expect, mock, test } from 'bun:test'
import type { WatcherScheduler } from '../src/watcher.ts'

type FsEventCallback = (eventType: string, filename: string | null) => void

let createBuildWatcher: typeof import('../src/watcher.ts').createBuildWatcher
let emitFsEvent!: FsEventCallback
let watchCloseCount = 0
let watchThrows = false
let watchErrors = false

beforeAll(async () => {
  // Replace the fs watcher so events can be emitted deterministically with
  // exact filenames instead of relying on OS delivery timing.
  mock.module('node:fs', () => ({
    statSync: () => ({ dev: 1n, ino: 1n, birthtimeNs: 1n }),
    watch: (_path: string, _options: unknown, callback: FsEventCallback) => {
      if (watchThrows) throw new Error('EPERM')
      emitFsEvent = callback
      let closed = false
      return {
        on: (_event: 'error', listener: () => void) => {
          if (!watchErrors) return
          queueMicrotask(() => {
            if (!closed) listener()
          })
        },
        close: () => {
          closed = true
          watchCloseCount += 1
        },
      }
    },
  }))
  ;({ createBuildWatcher } = await import('../src/watcher.ts'))
})

function createManualScheduler() {
  let nextId = 1
  let scheduleCount = 0
  const pending = new Map<number, () => void>()
  const scheduler: WatcherScheduler = {
    setTimeout(callback: () => void, _ms: number): unknown {
      scheduleCount += 1
      const id = nextId
      nextId += 1
      pending.set(id, callback)
      return id
    },
    clearTimeout(handle: unknown): void {
      pending.delete(handle as number)
    },
  }
  return {
    scheduler,
    get scheduleCount() {
      return scheduleCount
    },
    get pendingCount() {
      return pending.size
    },
    flush(): void {
      const callbacks = [...pending.values()]
      pending.clear()
      for (const callback of callbacks) callback()
    },
  }
}

test('debounce collapses rapid events into one notification with manual scheduling', () => {
  watchCloseCount = 0
  const manual = createManualScheduler()
  const watcher = createBuildWatcher('.', 150, undefined, manual.scheduler)
  let calls = 0
  watcher.subscribe(() => {
    calls += 1
  })
  emitFsEvent('change', 'a.txt')
  expect(manual.scheduleCount).toBe(1)
  expect(calls).toBe(0)
  emitFsEvent('change', 'b.txt')
  expect(manual.scheduleCount).toBe(2)
  // The previous timer was replaced, not queued.
  expect(manual.pendingCount).toBe(1)
  expect(calls).toBe(0)
  manual.flush()
  expect(calls).toBe(1)
  manual.flush()
  expect(calls).toBe(1)
  watcher.close()
  expect(watchCloseCount).toBe(1)
})

test('ignored event paths never schedule a notification', () => {
  watchCloseCount = 0
  const manual = createManualScheduler()
  const watcher = createBuildWatcher('.', 150, undefined, manual.scheduler)
  let calls = 0
  watcher.subscribe(() => {
    calls += 1
  })
  emitFsEvent('change', '.git/index')
  emitFsEvent('change', 'node_modules/pkg.json')
  emitFsEvent('change', 'node_modules\\pkg.json')
  emitFsEvent('change', '.hidden/file.txt')
  expect(manual.scheduleCount).toBe(0)
  emitFsEvent('change', 'src/main.ts')
  expect(manual.scheduleCount).toBe(1)
  // A null filename cannot be classified, so it notifies.
  emitFsEvent('change', null)
  expect(manual.scheduleCount).toBe(2)
  manual.flush()
  expect(calls).toBe(1)
  watcher.close()
})

test('close clears the pending timer and ignores later events', () => {
  watchCloseCount = 0
  const manual = createManualScheduler()
  const watcher = createBuildWatcher('.', 150, undefined, manual.scheduler)
  let calls = 0
  watcher.subscribe(() => {
    calls += 1
  })
  emitFsEvent('change', 'a.txt')
  expect(manual.pendingCount).toBe(1)
  watcher.close()
  expect(manual.pendingCount).toBe(0)
  expect(watchCloseCount).toBe(1)
  manual.flush()
  expect(calls).toBe(0)
  emitFsEvent('change', 'b.txt')
  expect(manual.scheduleCount).toBe(1)
  // close is idempotent
  watcher.close()
  expect(watchCloseCount).toBe(1)
})

test('unsubscribe removes only that listener', () => {
  watchCloseCount = 0
  const manual = createManualScheduler()
  const watcher = createBuildWatcher('.', 150, undefined, manual.scheduler)
  let first = 0
  let second = 0
  const unsubscribeFirst = watcher.subscribe(() => {
    first += 1
  })
  watcher.subscribe(() => {
    second += 1
  })
  unsubscribeFirst()
  emitFsEvent('change', 'a.txt')
  manual.flush()
  expect(first).toBe(0)
  expect(second).toBe(1)
  watcher.close()
})

test('a folder that cannot be watched notifies only when a watch starts', async () => {
  watchThrows = true
  const manual = createManualScheduler()
  const watcher = createBuildWatcher('.', 150, undefined, manual.scheduler, 5)
  try {
    await Bun.sleep(60)
    expect(manual.scheduleCount).toBe(0)
    watchThrows = false
    await Bun.sleep(60)
    expect(manual.scheduleCount).toBe(1)
  } finally {
    watchThrows = false
    watcher.close()
  }
})

test('a watch that keeps failing notifies only once a watch lasts', async () => {
  watchErrors = true
  const manual = createManualScheduler()
  const watcher = createBuildWatcher('.', 150, undefined, manual.scheduler, 5)
  try {
    await Bun.sleep(60)
    expect(manual.scheduleCount).toBe(0)
    watchErrors = false
    await Bun.sleep(60)
    expect(manual.scheduleCount).toBe(1)
  } finally {
    watchErrors = false
    watcher.close()
  }
})
