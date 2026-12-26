import type { BuildInfo } from '../scanner.ts'
import type {
  BuildsPayload,
  FreshnessInput,
  SortDir,
  SortKey,
  SortState,
} from './types.ts'

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  let value = bytes / 1024
  let unit = 0
  // The next unit also when only the rounding reaches 1024.
  while (unit < 2 && Number(value.toFixed(1)) >= 1024) {
    value /= 1024
    unit += 1
  }
  return `${value.toFixed(1)} ${['KB', 'MB', 'GB'][unit]}`
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

export function formatModifiedAt(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return 'Unknown'
  // Local time: a build made at 14:30 on this PC says 14:30.
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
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

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

/**
 * What the page calls a build: its folders below the served one, so that two
 * folders with one name can be told apart. A root build has its own name.
 */
export function buildLabel(build: Pick<BuildInfo, 'name' | 'path'>): string {
  const segments = build.path.split('/').filter(Boolean)
  return segments.length === 0
    ? build.name
    : segments.map(decodeSegment).join('/')
}

/** The column names that fit a narrow window. */
export function compressionShort(compression: string): string {
  if (compression === 'Uncompressed') return 'None'
  if (compression === 'Decompression fallback') return 'Fallback'
  return compression
}

export const DEFAULT_SORT: SortState = { key: 'modified', dir: 'desc' }

/** The direction of the first click on a column. */
export const NATURAL_DIR: Record<SortKey, SortDir> = {
  name: 'asc',
  compression: 'asc',
  modified: 'desc',
  size: 'desc',
}

/** A click on the sorted column turns it round; another one takes over. */
export function toggleSort(current: SortState, key: SortKey): SortState {
  if (current.key !== key) return { key, dir: NATURAL_DIR[key] }
  return { key, dir: current.dir === 'asc' ? 'desc' : 'asc' }
}

function compareLabels(a: BuildInfo, b: BuildInfo): number {
  return (
    buildLabel(a).localeCompare(buildLabel(b)) || a.path.localeCompare(b.path)
  )
}

/** Ascending order of one column, 0 for a tie. */
function compareBy(key: SortKey, a: BuildInfo, b: BuildInfo): number {
  if (key === 'name') return compareLabels(a, b)
  if (key === 'compression') {
    return a.compressionType.localeCompare(b.compressionType)
  }
  if (key === 'size') return a.size - b.size
  return Date.parse(a.modifiedAt) - Date.parse(b.modifiedAt) || 0
}

export function filterAndSortBuilds(
  builds: readonly BuildInfo[],
  query: string,
  key: SortKey,
  dir: SortDir = NATURAL_DIR[key],
): BuildInfo[] {
  const needle = query.trim().toLowerCase()
  const filtered = needle
    ? builds.filter((build) =>
        [buildLabel(build), build.path, build.compressionType].some((text) =>
          text.toLowerCase().includes(needle),
        ),
      )
    : [...builds]

  const sign = dir === 'asc' ? 1 : -1
  // Ties go by name, A first, in either direction.
  return filtered.sort(
    (a, b) => sign * compareBy(key, a, b) || compareLabels(a, b),
  )
}

/**
 * The build the page shows: the chosen one while it is in the list, else the
 * first. The choice itself is kept, so it comes back with its build.
 */
export function shownBuild(
  visible: readonly BuildInfo[],
  chosenPath: string | null,
): BuildInfo | null {
  return (
    visible.find((build) => build.path === chosenPath) ?? visible[0] ?? null
  )
}

/** The order in words, for when the sorted column is too narrow to show. */
export function sortWords({ key, dir }: SortState): string {
  if (key === 'modified')
    return dir === 'desc' ? 'Newest first' : 'Oldest first'
  if (key === 'size') return dir === 'desc' ? 'Largest first' : 'Smallest first'
  return key === 'compression' ? 'By compression' : 'By name'
}

/** The count, with the total size, or how many a filter leaves. */
export function buildTotals(
  builds: readonly BuildInfo[],
  visibleCount: number,
  query: string,
): string {
  const noun = builds.length === 1 ? 'build' : 'builds'
  if (builds.length === 0) return `0 ${noun}`
  if (query.trim()) return `${visibleCount} of ${builds.length} ${noun}`
  const size = builds.reduce((sum, build) => sum + build.size, 0)
  return `${builds.length} ${noun}, ${formatBytes(size)}`
}

/** An example of serving another folder. A prerelease is on the next tag. */
export function exampleCommand(version: string): string {
  const tag = version.includes('-') ? '@next' : ''
  return `npx lanyard-webgl${tag} "path/to/Builds"`
}

export const SPLIT_STORAGE_KEY = 'lanyard.split'
/** The key used while the tool was named unity-serve. */
export const LEGACY_SPLIT_STORAGE_KEY = 'unity-serve.split'
export const SPLIT_MIN_PCT = 25
export const SPLIT_MAX_PCT = 75
export const SPLIT_DEFAULT_PCT = 60

// Geometry shared by the pre-paint boot path (src/ui/boot.ts) and the
// client splitter. They mirror src/ui/local.css and the kit's splitter width.
export const SPLITTER_PX = 8
export const MIN_BUILDS_PANE_PX = 220
export const MIN_INSPECTOR_PANE_PX = 340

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
 * Applies a BuildsPayload (SSE event or refresh) deterministically: returns
 * the build to show, the chosen one while it is listed, and adopts the payload's targetDir/hasRootBuild so root-build
 * transitions cannot leave stale UI state.
 */
export function applyBuildsPayload(
  current: BuildsStateSlice,
  payload: BuildsPayload,
): ReconciledBuilds {
  const builds = payload.builds
  const selectedPath =
    shownBuild(
      filterAndSortBuilds(builds, '', DEFAULT_SORT.key),
      current.selectedPath,
    )?.path ?? null
  return {
    builds,
    selectedPath,
    targetDir: payload.targetDir,
    hasRootBuild: payload.hasRootBuild,
  }
}

/** Empty-state wording shared by SSR and client reconciliation. */
export const EMPTY_STATE_COPY = {
  noBuilds: (folder: string) => `No builds found in "${folder}"`,
  noBuildsGuidance:
    'A build is a folder containing index.html and a Build/ folder. New builds from Unity appear here by themselves.',
  elsewhere:
    'Builds somewhere else? Stop the server, then serve that folder. Put its path in this example:',
  noMatches: (query: string) => `No builds match "${query}"`,
  clearFilter: 'Clear Filter',
} as const

/**
 * Moves structural focus when the visible list or focused empty content
 * changes. Rebuilding focused empty content returns focus to its container.
 */
export function structuralFocusTarget(
  visibleCount: number,
  focusInList: boolean,
  focusInEmpty: boolean,
): 'list' | 'empty' | null {
  if (visibleCount === 0) {
    return focusInList || focusInEmpty ? 'empty' : null
  }
  return focusInEmpty ? 'list' : null
}

/** One Refresh request pair (/__api/builds + /__api/server) in flight. */
export interface RefreshGate {
  busy: boolean
}

/**
 * Acquires the Refresh gate. Returns false when a request pair is already
 * in flight so repeated click or keyboard activation is ignored.
 */
export function acquireRefreshGate(gate: RefreshGate): boolean {
  if (gate.busy) return false
  gate.busy = true
  return true
}

/** Releases the Refresh gate so a later Refresh can run. */
export function releaseRefreshGate(gate: RefreshGate): void {
  gate.busy = false
}

/** Idle Refresh button title, shared by SSR markup and the client. */
export const REFRESH_IDLE_TITLE = 'Refresh builds and server info'
/** Busy Refresh button title explaining why activation is ignored. */
export const REFRESH_BUSY_TITLE = 'Refresh already in progress'

/** Every freshness state class the client toggles on #freshness-indicator. */
export const FRESHNESS_STATE_CLASSES = [
  'is-connecting',
  'is-watching',
  'is-updated',
  'is-refreshing',
  'is-stale',
  'is-reconnecting',
] as const

export interface FreshnessPresentation {
  label: string
  reason: string
  stateClass: (typeof FRESHNESS_STATE_CLASSES)[number]
}

const FRESHNESS_REASONS = {
  connecting: 'Connecting to the live update channel',
  watching: 'Live updates connected via server events',
  updated: 'Build list is up to date',
  refreshing: 'Refreshing builds and server info',
  reconnecting: 'Live update connection lost; reconnecting',
  refreshFailed: 'Refresh failed',
  buildsFailed: 'Build list refresh failed',
  serverFailed: 'Server info refresh failed',
  unavailable: 'Live update channel closed; reload or restart the server',
  unsupported: 'Live updates are unavailable in this browser',
} as const

/**
 * Pure freshness derivation. Priority: closed/unavailable/unsupported connection,
 * then Refresh activity, then per-target failures, then the updated flag, then
 * watching/connecting. A partial failure is never labeled Up to date, and
 * a Refresh failure is never mislabeled as an SSE reconnection.
 */
export function presentFreshness(input: FreshnessInput): FreshnessPresentation {
  if (input.connection === 'closed') {
    return {
      label: 'Reconnecting',
      reason: FRESHNESS_REASONS.reconnecting,
      stateClass: 'is-reconnecting',
    }
  }
  if (
    input.connection === 'unavailable' ||
    input.connection === 'unsupported'
  ) {
    return {
      label: 'Live updates unavailable',
      reason: FRESHNESS_REASONS[input.connection],
      stateClass: 'is-stale',
    }
  }
  if (input.refreshing) {
    return {
      label: 'Refreshing',
      reason: FRESHNESS_REASONS.refreshing,
      stateClass: 'is-refreshing',
    }
  }
  if (input.buildsFailed && input.serverFailed) {
    return {
      label: 'Refresh failed',
      reason: FRESHNESS_REASONS.refreshFailed,
      stateClass: 'is-stale',
    }
  }
  if (input.buildsFailed) {
    return {
      label: 'Builds refresh failed',
      reason: FRESHNESS_REASONS.buildsFailed,
      stateClass: 'is-stale',
    }
  }
  if (input.serverFailed) {
    return {
      label: 'Server refresh failed',
      reason: FRESHNESS_REASONS.serverFailed,
      stateClass: 'is-stale',
    }
  }
  if (input.updated) {
    return {
      label: 'Up to date',
      reason: FRESHNESS_REASONS.updated,
      stateClass: 'is-updated',
    }
  }
  if (input.connection === 'connecting') {
    return {
      label: 'Connecting',
      reason: FRESHNESS_REASONS.connecting,
      stateClass: 'is-connecting',
    }
  }
  return {
    label: 'Watching',
    reason: FRESHNESS_REASONS.watching,
    stateClass: 'is-watching',
  }
}

/**
 * Foldout keyboard action for a summary key: ArrowRight opens a closed
 * details element and ArrowLeft closes an open one. Returns null for every
 * other key so native Enter/Space details behavior is preserved, and the
 * caller only prevents default when a transition is actually handled.
 */
export function foldoutKeyAction(key: string, open: boolean): boolean | null {
  if (key === 'ArrowRight') return open ? null : true
  if (key === 'ArrowLeft') return open ? false : null
  return null
}
