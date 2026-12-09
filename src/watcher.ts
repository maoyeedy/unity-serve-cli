import { type FSWatcher, watch } from 'node:fs'

export type WatcherListener = () => void

export interface BuildWatcher {
  subscribe(listener: WatcherListener): () => void
  close(): void
}

export function createBuildWatcher(
  targetDir: string,
  debounceMs = 150,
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

  let fsWatcher: FSWatcher | null = null
  try {
    fsWatcher = watch(targetDir, { recursive: true }, notify)
  } catch {
    try {
      fsWatcher = watch(targetDir, { recursive: false }, notify)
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
