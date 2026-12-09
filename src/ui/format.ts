import type { BuildInfo } from '../scanner.ts'
import type { SortKey } from './types.ts'

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

export function formatModifiedAt(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return 'Unknown'
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

export function rowIdForPath(path: string): string {
  let hash = 0
  for (let i = 0; i < path.length; i += 1) {
    hash = (hash * 31 + path.charCodeAt(i)) | 0
  }
  return `build-row-${Math.abs(hash).toString(36)}`
}

export function encodingSummary(build: BuildInfo): string {
  const encodings = new Set(
    build.artifacts
      .map((artifact) => artifact.encoding)
      .filter((enc): enc is 'br' | 'gzip' => enc !== null),
  )
  if (encodings.size === 0) return 'none'
  return [...encodings].join(', ')
}

export function filterAndSortBuilds(
  builds: readonly BuildInfo[],
  query: string,
  sortBy: SortKey,
): BuildInfo[] {
  const needle = query.trim().toLowerCase()
  const filtered = needle
    ? builds.filter(
        (build) =>
          build.name.toLowerCase().includes(needle) ||
          build.path.toLowerCase().includes(needle) ||
          build.compressionType.toLowerCase().includes(needle),
      )
    : [...builds]

  filtered.sort((a, b) => {
    if (sortBy === 'modified') {
      const diff = Date.parse(b.modifiedAt) - Date.parse(a.modifiedAt)
      if (!Number.isNaN(diff) && diff !== 0) return diff
    } else if (sortBy === 'size') {
      const diff = b.size - a.size
      if (diff !== 0) return diff
    }
    return a.name.localeCompare(b.name)
  })
  return filtered
}
