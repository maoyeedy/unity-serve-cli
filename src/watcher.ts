import { type FSWatcher, statSync, watch } from 'node:fs'
import { DEFAULT_IGNORED_DIRS } from './scanner.ts'

export type WatcherListener = () => void

export interface BuildWatcher {
  subscribe(listener: WatcherListener): () => void
  close(): void
}

/**
 * Debounce timer source. Injectable so tests can schedule manually instead of
 * relying on wall-clock sleeps; defaults to the system timers.
 */
export interface WatcherScheduler {
  setTimeout(callback: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

const systemScheduler: WatcherScheduler = {
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) =>
    clearTimeout(handle as ReturnType<typeof setTimeout>),
}

function isIgnoredEventPath(
  filename: string,
  ignoredDirs: readonly string[],
): boolean {
  const segments = filename.split(/[/\\]/).filter(Boolean)
  return segments.some(
    (segment) => segment.startsWith('.') || ignoredDirs.includes(segment),
  )
}

export function createBuildWatcher(
  targetDir: string,
  debounceMs = 150,
  ignoredDirs: readonly string[] = DEFAULT_IGNORED_DIRS,
  scheduler: WatcherScheduler = systemScheduler,
  rootCheckMs = 1000,
): BuildWatcher {
  const listeners = new Set<WatcherListener>()
  let timer: unknown = null
  let closed = false

  const notify = () => {
    if (closed) return
    if (timer !== null) scheduler.clearTimeout(timer)
    timer = scheduler.setTimeout(() => {
      timer = null
      if (closed) return
      for (const listener of listeners) {
        listener()
      }
    }, debounceMs)
  }

  const onFsEvent = (_eventType: string, filename: string | Buffer | null) => {
    if (
      typeof filename === 'string' &&
      isIgnoredEventPath(filename, ignoredDirs)
    ) {
      return
    }
    notify()
  }

  // Tells a recreated folder from the one being watched.
  const rootIdentity = (): string | null => {
    try {
      const stats = statSync(targetDir, { bigint: true })
      return `${stats.dev}:${stats.ino}:${stats.birthtimeNs}`
    } catch {
      return null
    }
  }

  let fsWatcher: FSWatcher | null = null
  let watched: string | null = null
  // Set by a watch error until a later watch lasts one check, because the
  // next watch can fail the same way.
  let failing = false
  let errored = false
  const arm = () => {
    fsWatcher?.close()
    errored = false
    try {
      fsWatcher = watch(targetDir, { recursive: true }, onFsEvent)
    } catch {
      try {
        fsWatcher = watch(targetDir, { recursive: false }, onFsEvent)
      } catch {
        // The next check tries again.
        fsWatcher = null
        return
      }
    }
    // Windows reports a deleted root as an error; the next check re-arms.
    const armed = fsWatcher
    armed.on?.('error', () => {
      if (armed === fsWatcher) errored = true
    })
  }
  watched = rootIdentity()
  arm()

  // A watch does not survive its root being deleted, so look for that.
  const rootCheck = setInterval(() => {
    const identity = rootIdentity()
    if (identity !== watched) {
      watched = identity
      failing = false
      if (identity === null) {
        fsWatcher?.close()
        fsWatcher = null
      } else {
        arm()
      }
      notify()
    } else if (identity === null) {
      return
    } else if (errored) {
      failing = true
      arm()
    } else if (!fsWatcher) {
      arm()
      // Retrying a watch that still fails is not a change.
      if (fsWatcher && !failing) notify()
    } else if (failing) {
      failing = false
      notify()
    }
  }, rootCheckMs)
  rootCheck.unref()

  return {
    subscribe(listener: WatcherListener): () => void {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    close(): void {
      if (closed) return
      closed = true
      clearInterval(rootCheck)
      if (timer !== null) {
        scheduler.clearTimeout(timer)
        timer = null
      }
      fsWatcher?.close()
      fsWatcher = null
      listeners.clear()
    },
  }
}
