import {
  clampSplitPct,
  effectiveSplitPct,
  LEGACY_SPLIT_STORAGE_KEY,
  NARROW_VIEWPORT_MAX_PX,
  SPLIT_DEFAULT_PCT,
  SPLIT_MAX_PCT,
  SPLIT_MIN_PCT,
  SPLIT_STORAGE_KEY,
} from './format.ts'

export interface BootSplit {
  /** The originally requested (saved) split percentage. */
  requested: number
  /** The pixel-clamped split percentage actually rendered. */
  effective: number
}

/** Parses the saved split request; invalid or missing values fall back. */
export function parseSavedSplit(raw: string | null): number {
  if (!raw) return SPLIT_DEFAULT_PCT
  const parsed = Number.parseFloat(raw)
  return Number.isFinite(parsed) ? clampSplitPct(parsed) : SPLIT_DEFAULT_PCT
}

/**
 * Pure pre-paint split decision shared by both boot embeddings. At narrow
 * viewports the panes stack and no pixel clamp applies; otherwise the
 * request is clamped so both panes keep their minimum pixel widths.
 */
export function computeBootSplit(
  savedRaw: string | null,
  workspaceWidthPx: number,
  narrow: boolean,
): BootSplit {
  const requested = parseSavedSplit(savedRaw)
  const raw = narrow
    ? requested
    : effectiveSplitPct(requested, workspaceWidthPx)
  return { requested, effective: Math.round(raw * 100) / 100 }
}

/** Reads the saved split, moving one saved under the old key to the new key. */
export function readSavedSplit(
  storage: () => Pick<Storage, 'getItem' | 'setItem'> = () =>
    window.localStorage,
): string | null {
  try {
    const store = storage()
    const saved = store.getItem(SPLIT_STORAGE_KEY)
    if (saved !== null) return saved
    const legacy = store.getItem(LEGACY_SPLIT_STORAGE_KEY)
    if (legacy !== null) store.setItem(SPLIT_STORAGE_KEY, legacy)
    return legacy
  } catch {
    return null
  }
}

/**
 * Workspace width derived from the shared root border token, so the head
 * embedding can estimate it before the workspace element exists.
 */
function estimateWorkspaceWidthPx(): number {
  const root = document.documentElement
  const border = Number.parseFloat(
    getComputedStyle(root).getPropertyValue('--shell-border-width'),
  )
  const chrome = Number.isFinite(border) ? border * 2 : 0
  return root.clientWidth - chrome
}

function isNarrowViewport(): boolean {
  return window.matchMedia(`(max-width: ${NARROW_VIEWPORT_MAX_PX}px)`).matches
}

/**
 * Parser-blocking boot path, embedded in <head> and again right after the
 * splitter. It records the requested split on a root data attribute,
 * applies the pixel-clamped effective split before first paint, and once
 * the splitter exists synchronizes its ARIA values during parsing.
 */
export function applyBootSplit(): void {
  const root = document.documentElement
  const { requested, effective } = computeBootSplit(
    readSavedSplit(),
    estimateWorkspaceWidthPx(),
    isNarrowViewport(),
  )
  root.dataset.requestedSplit = String(requested)
  root.style.setProperty('--split-pct', `${effective}%`)
  const splitter = document.getElementById('pane-splitter')
  if (splitter) {
    splitter.setAttribute('aria-valuemin', String(SPLIT_MIN_PCT))
    splitter.setAttribute('aria-valuemax', String(SPLIT_MAX_PCT))
    splitter.setAttribute('aria-valuenow', String(Math.round(effective)))
  }
}

if (typeof document !== 'undefined') {
  applyBootSplit()
}
