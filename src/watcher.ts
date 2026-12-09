import { type FSWatcher, watch } from 'node:fs'
import { DEFAULT_IGNORED_DIRS } from './scanner.ts'

export type WatcherListener = () => void

export interface BuildWatcher {
  subscribe(listener: WatcherListener): () => void
  close(): void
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
): BuildWatcher {
  const listeners = new Set<WatcherListener>()
  let timer: ReturnType<typeof setTimeout> | null = null
  let closed = false

  const notify = () => {
    if (closed) return
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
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

  let fsWatcher: FSWatcher | null = null
  try {
    fsWatcher = watch(targetDir, { recursive: true }, onFsEvent)
  } catch {
    try {
      fsWatcher = watch(targetDir, { recursive: false }, onFsEvent)
    } catch {
      fsWatcher = null
    }
  }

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
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      fsWatcher?.close()
      fsWatcher = null
      listeners.clear()
    },
  }
}
