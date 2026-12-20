import type { BuildInfo } from '../scanner.ts'
import type { BuildsPayload, SortKey } from './types.ts'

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
  // Explicit UTC so SSR and client render the same wall time regardless
  // of the viewer's timezone.
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())} ${pad2(date.getUTCHours())}:${pad2(date.getUTCMinutes())}`
}

export function rowIdForPath(path: string): string {
  // Deterministic dual 32-bit FNV-1a: SSR and client compute the same id
  // and distinct paths no longer collide (the previous 31-multiplier hash
  // mapped '/Aa/' and '/BB/' to the same id).
  let h1 = 0x811c9dc5
  let h2 = 0x9e3779b9
  for (let i = 0; i < path.length; i += 1) {
    const code = path.charCodeAt(i)
    h1 = Math.imul(h1 ^ code, 0x01000193)
    h2 = Math.imul(h2 ^ code, 0x85ebca6b)
  }
  return `build-row-${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}`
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

export const SPLIT_STORAGE_KEY = 'unity-serve.split'
export const SPLIT_MIN_PCT = 25
export const SPLIT_MAX_PCT = 75
export const SPLIT_DEFAULT_PCT = 55

// Geometry shared by the pre-paint boot path (src/ui/boot.ts) and the
// client splitter. These mirror src/ui/styles/layout.css.
export const SPLITTER_PX = 6
export const MIN_BUILDS_PANE_PX = 220
export const MIN_INSPECTOR_PANE_PX = 260
export const NARROW_VIEWPORT_MAX_PX = 768

/** Clamps a requested split percentage to the allowed range. */
export function clampSplitPct(pct: number): number {
  if (!Number.isFinite(pct)) return SPLIT_DEFAULT_PCT
  return Math.min(SPLIT_MAX_PCT, Math.max(SPLIT_MIN_PCT, pct))
}

/**
 * Effective split percentage after clamping the request so both panes keep
 * their minimum pixel widths inside the workspace. The result always
 * matches what the browser renders, so aria-valuenow can mirror it.
 */
export function effectiveSplitPct(
  requestedPct: number,
  workspaceWidthPx: number,
  splitterPx = SPLITTER_PX,
  minStartPx = MIN_BUILDS_PANE_PX,
  minEndPx = MIN_INSPECTOR_PANE_PX,
): number {
  const pct = clampSplitPct(requestedPct)
  if (workspaceWidthPx <= 0) return pct
  const available = workspaceWidthPx - splitterPx
  const hiPx = Math.max(0, available - minEndPx)
  const loPx = Math.min(minStartPx, hiPx)
  const requestedPx = (pct / 100) * workspaceWidthPx
  const clampedPx = Math.min(hiPx, Math.max(loPx, requestedPx))
  return (clampedPx / workspaceWidthPx) * 100
}

/**
 * Next selected list index for a keyboard key, or null when the key is not
 * a list navigation key. `currentIndex` is -1 when nothing is selected.
 */
export function nextSelectionIndex(
  count: number,
  currentIndex: number,
  key: string,
  pageSize: number,
): number | null {
  if (count <= 0) return null
  switch (key) {
    case 'ArrowDown':
      return Math.min(count - 1, currentIndex + 1)
    case 'ArrowUp':
      return currentIndex <= 0 ? 0 : currentIndex - 1
    case 'Home':
      return 0
    case 'End':
      return count - 1
    case 'PageDown':
      return Math.min(count - 1, currentIndex + Math.max(1, pageSize))
    case 'PageUp':
      return Math.max(0, currentIndex - Math.max(1, pageSize))
    default:
      return null
  }
}

export interface BuildsStateSlice {
  builds: BuildInfo[]
  selectedPath: string | null
}

export interface ReconciledBuilds extends BuildsStateSlice {
  targetDir: string
  hasRootBuild: boolean
}

/**
 * Applies a BuildsPayload (SSE event or refresh) deterministically: keeps
 * the selection while its build still exists, otherwise selects the first
 * build, and adopts the payload's targetDir/hasRootBuild so root-build
 * transitions cannot leave stale UI state.
 */
export function applyBuildsPayload(
  current: BuildsStateSlice,
  payload: BuildsPayload,
): ReconciledBuilds {
  const builds = payload.builds
  const selectedPath =
    current.selectedPath &&
    builds.some((build) => build.path === current.selectedPath)
      ? current.selectedPath
      : (builds[0]?.path ?? null)
  return {
    builds,
    selectedPath,
    targetDir: payload.targetDir,
    hasRootBuild: payload.hasRootBuild,
  }
}
