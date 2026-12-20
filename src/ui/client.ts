import type { BuildInfo } from '../scanner.ts'
import {
  acquireRefreshGate,
  applyBuildsPayload,
  clampSplitPct,
  effectiveSplitPct,
  EMPTY_STATE_COPY,
  encodingSummary,
  filterAndSortBuilds,
  foldoutKeyAction,
  formatBytes,
  formatModifiedAt,
  FRESHNESS_STATE_CLASSES,
  nextSelectionIndex,
  presentFreshness,
  releaseRefreshGate,
  REFRESH_BUSY_TITLE,
  REFRESH_IDLE_TITLE,
  type RefreshGate,
  rowIdForPath,
  structuralFocusTarget,
  SPLIT_DEFAULT_PCT,
  SPLIT_MAX_PCT,
  SPLIT_MIN_PCT,
  SPLIT_STORAGE_KEY,
} from './format.ts'
import type {
  BuildsPayload,
  ConnectionStatus,
  InitialUiState,
  ServerInfoPayload,
  SortKey,
} from './types.ts'

interface CopyFeedback {
  text: string
  state: 'ok' | 'error'
  until: number
}

interface AppState {
  builds: BuildInfo[]
  server: ServerInfoPayload
  targetDir: string
  hasRootBuild: boolean
  selectedPath: string | null
  query: string
  sortBy: SortKey
  connection: ConnectionStatus
  buildsVersion: number
  buildsFailed: boolean
  serverFailed: boolean
  updated: boolean
  refreshGate: RefreshGate
  openSections: Set<string>
  lastRenderedListSignature: string
  lastRenderedQuery: string
  lastRenderedSort: SortKey
  lastRenderedInspectorKey: string
  copyTimer: number | null
  copyFeedback: CopyFeedback | null
  requestedSplitPct: number
}

function saveSplit(pct: number): void {
  try {
    window.localStorage.setItem(SPLIT_STORAGE_KEY, String(Math.round(pct)))
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function createFieldRow(
  label: string,
  valueText: string,
  valueClass?: string,
): HTMLElement {
  const row = el('div', 'field-row')
  row.append(el('span', 'field-label', label))
  const value = el(
    'span',
    valueClass ? `field-value ${valueClass}` : 'field-value',
    valueText,
  )
  row.append(value)
  return row
}

function launchBuild(path: string): void {
  window.open(path, '_blank', 'noopener,noreferrer')
}

async function copyBuildUrl(path: string): Promise<boolean> {
  const url = new URL(path, window.location.origin).href
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url)
      return true
    }
  } catch {
    // Fall back to execCommand below
  }

  const area = document.createElement('textarea')
  area.value = url
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.opacity = '0'
  document.body.append(area)
  area.select()
  let copied: boolean
  try {
    copied = document.execCommand('copy')
  } catch {
    copied = false
  }
  area.remove()
  return copied
}

function readInitialState(): InitialUiState | null {
  const node = document.getElementById('unity-serve-state')
  if (!node?.textContent) return null
  try {
    return JSON.parse(node.textContent) as InitialUiState
  } catch {
    return null
  }
}

function init(): void {
  const initial = readInitialState()
  if (!initial) return

  const workspaceEl = document.querySelector<HTMLElement>('.workspace')
  const buildsListEl = document.getElementById('build-list')
  const inspectorEl = document.getElementById('inspector-pane')
  const searchInputEl = document.getElementById(
    'search-input',
  ) as HTMLInputElement | null
  const sortSelectEl = document.getElementById(
    'sort-select',
  ) as HTMLSelectElement | null
  const refreshBtnEl = document.getElementById(
    'refresh-btn',
  ) as HTMLButtonElement | null
  const splitterEl = document.getElementById('pane-splitter')
  const countEl = document.getElementById('status-count')
  const urlEl = document.getElementById('status-url')
  const freshnessEl = document.getElementById('freshness-indicator')
  const freshnessLabelEl = document.getElementById('freshness-label')
  const buildEmptyEl = document.getElementById('build-empty')

  if (!buildsListEl || !inspectorEl) return

  const listEl = buildsListEl
  const inspectorPane = inspectorEl

  const state: AppState = {
    builds: initial.builds,
    server: initial.server,
    targetDir: initial.targetDir,
    hasRootBuild: initial.hasRootBuild,
    selectedPath: initial.builds[0]?.path ?? null,
    query: '',
    sortBy: 'name',
    connection:
      typeof EventSource !== 'undefined' ? 'connecting' : 'unsupported',
    buildsVersion: 0,
    buildsFailed: false,
    serverFailed: false,
    updated: false,
    refreshGate: { busy: false },
    openSections: new Set(['info', 'artifacts', 'headers', 'actions']),
    lastRenderedListSignature: '',
    lastRenderedQuery: '',
    lastRenderedSort: 'name',
    lastRenderedInspectorKey: '',
    copyTimer: null,
    copyFeedback: null,
    requestedSplitPct: SPLIT_DEFAULT_PCT,
  }

  /** Derives and applies the freshness label, class, and reason title. */
  function syncFreshness(): void {
    const presentation = presentFreshness({
      connection: state.connection,
      refreshing: state.refreshGate.busy,
      buildsFailed: state.buildsFailed,
      serverFailed: state.serverFailed,
      updated: state.updated,
    })
    if (freshnessEl) {
      for (const cls of FRESHNESS_STATE_CLASSES) {
        freshnessEl.classList.remove(cls)
      }
      freshnessEl.classList.add(presentation.stateClass)
      freshnessEl.title = presentation.reason
    }
    if (freshnessLabelEl) {
      freshnessLabelEl.textContent = presentation.label
    }
  }

  /**
   * Busy Refresh semantics: the focused button stays in place with
   * aria-disabled/aria-busy and an explanatory title; idle restores the
   * normal title and removes the busy attributes.
   */
  function setRefreshBusy(busy: boolean): void {
    if (!refreshBtnEl) return
    if (busy) {
      refreshBtnEl.setAttribute('aria-disabled', 'true')
      refreshBtnEl.setAttribute('aria-busy', 'true')
      refreshBtnEl.title = REFRESH_BUSY_TITLE
    } else {
      refreshBtnEl.removeAttribute('aria-disabled')
      refreshBtnEl.removeAttribute('aria-busy')
      refreshBtnEl.title = REFRESH_IDLE_TITLE
    }
  }

  function updateStatusBar(visibleCount: number): void {
    if (countEl) {
      const total = state.builds.length
      if (state.query.trim()) {
        countEl.textContent = `${visibleCount} of ${total} builds`
      } else {
        countEl.textContent = `${total} ${total === 1 ? 'build' : 'builds'}`
      }
    }
    if (urlEl) {
      urlEl.textContent = state.server.localUrl
    }
  }

  function updateStatusTarget(): void {
    const targetEl = document.getElementById('status-target')
    if (targetEl) {
      targetEl.textContent = state.targetDir
      targetEl.title = state.targetDir
    }
  }

  function buildRowElement(build: BuildInfo, selected: boolean): HTMLElement {
    const row = el('div', selected ? 'build-row is-selected' : 'build-row')
    row.id = rowIdForPath(build.path)
    row.setAttribute('role', 'option')
    row.setAttribute('aria-selected', selected ? 'true' : 'false')
    row.dataset.path = build.path

    const link = el('a', 'build-link')
    link.href = build.path
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    link.tabIndex = -1
    link.title = `${build.name} (${build.path})`
    link.append(el('span', 'build-name', build.name))

    const comp = el('span', 'build-compression', build.compressionType)
    const size = el('span', 'build-size', formatBytes(build.size))
    row.append(link, comp, size)
    return row
  }

  /** Fills the #build-empty sibling for the current empty state. */
  function renderBuildEmpty(): void {
    if (!buildEmptyEl) return
    buildEmptyEl.replaceChildren()
    if (state.builds.length === 0) {
      buildEmptyEl.append(
        el('p', undefined, EMPTY_STATE_COPY.noBuilds),
        el('p', undefined, EMPTY_STATE_COPY.noBuildsGuidance),
      )
    } else {
      buildEmptyEl.append(el('p', undefined, EMPTY_STATE_COPY.noMatches))
      const clearBtn = el('button', 'btn control', EMPTY_STATE_COPY.clearFilter)
      clearBtn.type = 'button'
      clearBtn.dataset.action = 'clear-filter'
      buildEmptyEl.append(clearBtn)
    }
  }

  function renderBuildList(visible: readonly BuildInfo[]): void {
    const signature = JSON.stringify({
      hasAny: state.builds.length > 0,
      query: state.query.trim(),
      rows: visible.map((b) => [b.path, b.name, b.compressionType, b.size]),
    })
    let focusTarget: 'list' | 'empty' | null = null

    if (signature !== state.lastRenderedListSignature) {
      const focusInList = listEl.contains(document.activeElement)
      const focusInEmpty =
        buildEmptyEl?.contains(document.activeElement) ?? false
      focusTarget = structuralFocusTarget(
        visible.length,
        focusInList,
        focusInEmpty,
      )
      state.lastRenderedListSignature = signature

      // Preserve list scroll across SSE/refresh updates, but not across
      // intentional filter/sort changes; explicit selection scrollIntoView
      // runs after render and is never defeated.
      const intentionalListChange =
        state.query !== state.lastRenderedQuery ||
        state.sortBy !== state.lastRenderedSort
      const scrollTop = listEl.scrollTop

      if (visible.length === 0) {
        // The listbox contains options only; explanatory text and the Clear
        // Filter control live in the #build-empty sibling, toggled hidden.
        listEl.replaceChildren()
        listEl.hidden = true
        listEl.removeAttribute('aria-activedescendant')
        if (buildEmptyEl) {
          renderBuildEmpty()
          buildEmptyEl.hidden = false
        }
      } else {
        if (buildEmptyEl) buildEmptyEl.hidden = true
        listEl.hidden = false
        const existingByPath = new Map<string, HTMLElement>()
        for (const child of Array.from(listEl.children)) {
          if (child instanceof HTMLElement && child.dataset.path) {
            existingByPath.set(child.dataset.path, child)
          }
        }

        const nextNodes: HTMLElement[] = []
        for (const build of visible) {
          const isSelected = build.path === state.selectedPath
          const existing = existingByPath.get(build.path)
          if (existing) {
            const linkEl =
              existing.querySelector<HTMLAnchorElement>('a.build-link')
            const nameEl = existing.querySelector('.build-name')
            const compEl = existing.querySelector('.build-compression')
            const sizeEl = existing.querySelector('.build-size')
            if (linkEl) linkEl.title = `${build.name} (${build.path})`
            if (nameEl) nameEl.textContent = build.name
            if (compEl) compEl.textContent = build.compressionType
            if (sizeEl) sizeEl.textContent = formatBytes(build.size)
            nextNodes.push(existing)
          } else {
            nextNodes.push(buildRowElement(build, isSelected))
          }
        }
        listEl.replaceChildren(...nextNodes)
      }

      if (!intentionalListChange) listEl.scrollTop = scrollTop
      state.lastRenderedQuery = state.query
      state.lastRenderedSort = state.sortBy
    }

    let activeId: string | null = null
    for (const child of Array.from(listEl.children)) {
      if (!(child instanceof HTMLElement) || !child.dataset.path) continue
      const selected = child.dataset.path === state.selectedPath
      child.classList.toggle('is-selected', selected)
      child.setAttribute('aria-selected', selected ? 'true' : 'false')
      if (selected) activeId = child.id
    }

    if (activeId) {
      listEl.setAttribute('aria-activedescendant', activeId)
    } else {
      listEl.removeAttribute('aria-activedescendant')
    }

    // Never leave focus on a hidden structural state or drop it to body.
    if (focusTarget === 'empty') {
      buildEmptyEl?.focus({ preventScroll: true })
    } else if (focusTarget === 'list') {
      listEl.focus({ preventScroll: true })
    }
  }

  function createSection(
    id: string,
    title: string,
    bodyContent: HTMLElement,
  ): HTMLDetailsElement {
    const details = el('details', 'inspector-section')
    details.dataset.section = id
    details.open = state.openSections.has(id)

    const summary = el('summary')
    const arrow = el('span', 'foldout-arrow')
    arrow.setAttribute('aria-hidden', 'true')
    arrow.innerHTML =
      '<svg viewBox="0 0 8 8" width="8" height="8"><polygon points="2,1 7,4 2,7" fill="currentColor"/></svg>'
    summary.append(arrow)
    summary.append(document.createTextNode(title))
    details.append(summary)

    const body = el('div', 'section-body')
    if (id === 'artifacts') {
      body.tabIndex = 0
      body.setAttribute('role', 'region')
      body.setAttribute('aria-label', 'Artifacts')
    }
    body.append(bodyContent)
    details.append(body)
    return details
  }

  /** Registers each section toggle listener exactly once. */
  function bindSectionToggles(): void {
    for (const section of Array.from(
      inspectorPane.querySelectorAll<HTMLDetailsElement>('.inspector-section'),
    )) {
      const id = section.dataset.section
      if (!id || section.dataset.toggleBound === 'true') continue
      section.dataset.toggleBound = 'true'
      section.addEventListener('toggle', () => {
        if (section.open) state.openSections.add(id)
        else state.openSections.delete(id)
      })
    }
  }

  function captureInspectorFocus(): string | null {
    const active = document.activeElement
    if (!active || !inspectorPane.contains(active)) return null
    const action = active.closest('[data-action]')?.getAttribute('data-action')
    if (action) return `action:${action}`
    const region = active.closest<HTMLElement>('.section-body[role="region"]')
    const regionId =
      region?.closest<HTMLElement>('.inspector-section')?.dataset.section
    if (regionId) return `region:${regionId}`
    const section = active.closest<HTMLElement>('.inspector-section')
    const id = section?.dataset.section
    if (id) return `section:${id}`
    return null
  }

  function restoreInspectorFocus(key: string | null): void {
    if (!key) return
    const sep = key.indexOf(':')
    const kind = key.slice(0, sep)
    const id = key.slice(sep + 1)
    let target: Element | null = null
    if (kind === 'action') {
      target = inspectorPane.querySelector(`[data-action="${id}"]`)
    } else if (kind === 'region') {
      target = inspectorPane.querySelector(
        `.inspector-section[data-section="${id}"] .section-body[role="region"]`,
      )
    } else if (kind === 'section') {
      target = inspectorPane.querySelector(
        `.inspector-section[data-section="${id}"] summary`,
      )
    }
    if (target instanceof HTMLElement) target.focus({ preventScroll: true })
  }

  function showCopyFeedback(
    text: string,
    feedbackState: 'ok' | 'error' | null,
  ): void {
    const feedback = document.getElementById('copy-feedback')
    if (!feedback) return
    feedback.textContent = text
    if (feedbackState) {
      feedback.dataset.state = feedbackState
    } else {
      delete feedback.dataset.state
    }
  }

  function renderInspector(selected: BuildInfo | null): void {
    const key = selected
      ? JSON.stringify({
          build: selected,
          cors: state.server.enableCORS,
          mt: state.server.enableWasmMultithreading,
        })
      : 'none'
    if (key === state.lastRenderedInspectorKey) return
    state.lastRenderedInspectorKey = key

    if (!selected) {
      const header = el('div', 'inspector-header')
      const titleGroup = el('div', 'inspector-title-group')
      titleGroup.append(el('h2', 'inspector-title', 'Inspector'))
      header.append(titleGroup)
      const empty = el('div', 'empty-state')
      empty.append(
        el(
          'p',
          undefined,
          'Select a build to inspect its artifacts and headers.',
        ),
      )
      inspectorPane.replaceChildren(header, empty)
      return
    }

    const fragment = document.createDocumentFragment()

    const header = el('div', 'inspector-header')
    const titleGroup = el('div', 'inspector-title-group')
    titleGroup.append(el('h2', 'inspector-title', selected.name))
    header.append(titleGroup)
    fragment.append(header)

    if (selected.warnings.length > 0) {
      const helpboxes = el('div', 'helpbox-list')
      for (const warning of selected.warnings) {
        const box = el('div', 'helpbox')
        box.setAttribute('role', 'note')
        const icon = el(
          'span',
          `helpbox-icon is-${warning.severity}`,
          warning.severity === 'warning' ? '!' : 'i',
        )
        icon.setAttribute('aria-hidden', 'true')
        box.append(icon, el('span', undefined, warning.message))
        helpboxes.append(box)
      }
      fragment.append(helpboxes)
    }

    const infoBody = el('div')
    infoBody.append(createFieldRow('Name', selected.name))
    infoBody.append(createFieldRow('Path', selected.path))
    infoBody.append(createFieldRow('Compression', selected.compressionType))
    infoBody.append(
      createFieldRow('Total Size', formatBytes(selected.size), 'tabular'),
    )
    infoBody.append(
      createFieldRow(
        'Modified',
        formatModifiedAt(selected.modifiedAt),
        'tabular',
      ),
    )
    infoBody.append(
      createFieldRow(
        'Multithreaded',
        selected.multithreaded ? 'Yes (.mem detected)' : 'No',
      ),
    )
    fragment.append(createSection('info', 'Build Info', infoBody))

    const artifactsBody = el('div')
    if (selected.artifacts.length === 0) {
      artifactsBody.append(el('p', undefined, 'No build artifacts found.'))
    } else {
      const table = el('table', 'artifact-table')
      const thead = el('thead')
      const headRow = el('tr')
      headRow.append(
        el('th', undefined, 'File'),
        el('th', undefined, 'Type'),
        el('th', undefined, 'Encoding'),
        el('th', 'num', 'Size'),
      )
      thead.append(headRow)
      table.append(thead)

      const tbody = el('tbody')
      for (const artifact of selected.artifacts) {
        const tr = el('tr')
        tr.append(
          el('td', undefined, artifact.name),
          el('td', undefined, artifact.kind),
          el('td', undefined, artifact.encoding ?? 'none'),
          el('td', 'num', formatBytes(artifact.size)),
        )
        tbody.append(tr)
      }
      table.append(tbody)
      artifactsBody.append(table)
    }
    fragment.append(createSection('artifacts', 'Artifacts', artifactsBody))

    const headersBody = el('div')
    headersBody.append(
      createFieldRow(
        'COOP / COEP / CORP',
        state.server.enableWasmMultithreading
          ? 'Enabled (same-origin / require-corp)'
          : 'Disabled (--no-mt)',
      ),
    )
    headersBody.append(
      createFieldRow(
        'CORS',
        state.server.enableCORS ? 'Enabled (*)' : 'Disabled',
      ),
    )
    headersBody.append(
      createFieldRow('Cache-Control', 'public, max-age=0, immutable'),
    )
    headersBody.append(
      createFieldRow('Content-Encoding', encodingSummary(selected)),
    )
    fragment.append(createSection('headers', 'Server Headers', headersBody))

    const actionsBody = el('div', 'action-bar')
    const launchLink = el('a', 'btn control btn-primary', 'Launch Build')
    launchLink.href = selected.path
    launchLink.target = '_blank'
    launchLink.rel = 'noopener noreferrer'
    launchLink.dataset.action = 'launch'

    const copyBtn = el('button', 'btn control', 'Copy URL')
    copyBtn.type = 'button'
    copyBtn.dataset.action = 'copy-url'

    const feedback = el('span', 'action-feedback')
    feedback.id = 'copy-feedback'
    feedback.setAttribute('aria-live', 'polite')
    if (state.copyFeedback && state.copyFeedback.until > Date.now()) {
      feedback.textContent = state.copyFeedback.text
      feedback.dataset.state = state.copyFeedback.state
    }

    actionsBody.append(launchLink, copyBtn, feedback)
    fragment.append(createSection('actions', 'Actions', actionsBody))

    // Preserve inspector scroll and keyboard focus across re-renders.
    const scrollTop = inspectorPane.scrollTop
    const regionScrollLeft =
      inspectorPane.querySelector<HTMLElement>('.section-body[role="region"]')
        ?.scrollLeft ?? 0
    const focusKey = captureInspectorFocus()
    inspectorPane.replaceChildren(fragment)
    inspectorPane.scrollTop = scrollTop
    const nextRegion = inspectorPane.querySelector<HTMLElement>(
      '.section-body[role="region"]',
    )
    if (nextRegion) nextRegion.scrollLeft = regionScrollLeft
    restoreInspectorFocus(focusKey)
    bindSectionToggles()
  }

  function render(): void {
    const visible = filterAndSortBuilds(state.builds, state.query, state.sortBy)
    if (
      state.selectedPath &&
      !visible.some((build) => build.path === state.selectedPath)
    ) {
      state.selectedPath = visible[0]?.path ?? null
    } else if (!state.selectedPath && visible[0]) {
      state.selectedPath = visible[0].path
    }

    renderBuildList(visible)
    const selected =
      visible.find((build) => build.path === state.selectedPath) ?? null
    renderInspector(selected)
    updateStatusBar(visible.length)
  }

  function selectBuild(path: string, focusList = false): void {
    state.selectedPath = path
    render()
    if (focusList) {
      listEl.focus({ preventScroll: true })
    }
    const row = Array.from(listEl.children).find(
      (child): child is HTMLElement =>
        child instanceof HTMLElement && child.dataset.path === path,
    )
    row?.scrollIntoView({ block: 'nearest' })
  }

  function applyBuilds(data: BuildsPayload): void {
    const reconciled = applyBuildsPayload(state, data)
    state.builds = reconciled.builds
    state.selectedPath = reconciled.selectedPath
    state.targetDir = reconciled.targetDir
    state.hasRootBuild = reconciled.hasRootBuild
    // Every applied payload (SSE or Refresh) advances the builds version so
    // a Refresh captured before it can detect and skip stale data, and a
    // successful payload clears the builds target failure.
    state.buildsVersion += 1
    state.buildsFailed = false
    state.updated = true
    updateStatusTarget()
  }

  async function refreshAll(): Promise<void> {
    // One request pair in flight; repeated activation is ignored.
    if (!acquireRefreshGate(state.refreshGate)) return
    setRefreshBusy(true)
    syncFreshness()
    // SSE wins during Refresh: capture the version before fetching so a
    // payload from an older version than an SSE update is not applied.
    const versionAtCapture = state.buildsVersion
    try {
      const [buildsResult, serverResult] = await Promise.allSettled([
        fetch('/__api/builds', { cache: 'no-store' }),
        fetch('/__api/server', { cache: 'no-store' }),
      ])

      if (buildsResult.status === 'fulfilled' && buildsResult.value.ok) {
        try {
          const payload = (await buildsResult.value.json()) as BuildsPayload
          state.buildsFailed = false
          if (state.buildsVersion === versionAtCapture) {
            applyBuilds(payload)
          }
          // Otherwise an SSE payload advanced the version during the
          // fetch; the older Refresh payload is deliberately not applied.
        } catch {
          state.buildsFailed = true
        }
      } else {
        state.buildsFailed = true
      }

      // Server config has no SSE channel and applies normally.
      if (serverResult.status === 'fulfilled' && serverResult.value.ok) {
        try {
          state.server = (await serverResult.value.json()) as ServerInfoPayload
          state.serverFailed = false
          state.updated = true
        } catch {
          state.serverFailed = true
        }
      } else {
        state.serverFailed = true
      }

      render()
    } finally {
      releaseRefreshGate(state.refreshGate)
      setRefreshBusy(false)
      syncFreshness()
    }
  }

  buildEmptyEl?.addEventListener('click', (event) => {
    const target = event.target
    if (!(target instanceof HTMLElement)) return
    if (!target.closest('[data-action="clear-filter"]')) return
    state.query = ''
    if (searchInputEl) searchInputEl.value = ''
    render()
    listEl.focus({ preventScroll: true })
  })

  listEl.addEventListener('click', (event) => {
    const target = event.target
    if (!(target instanceof HTMLElement)) return

    const row = target.closest<HTMLElement>('.build-row')
    if (!row?.dataset.path) return

    const anchor = target.closest('a.build-link')
    if (anchor && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault()
    }
    selectBuild(row.dataset.path, true)
  })

  listEl.addEventListener('dblclick', (event) => {
    const target = event.target
    if (!(target instanceof HTMLElement)) return
    const row = target.closest<HTMLElement>('.build-row')
    if (!row?.dataset.path) return
    launchBuild(row.dataset.path)
  })

  listEl.addEventListener('keydown', (event) => {
    const visible = filterAndSortBuilds(state.builds, state.query, state.sortBy)
    if (visible.length === 0) return

    if (event.key === 'Enter' && state.selectedPath) {
      event.preventDefault()
      launchBuild(state.selectedPath)
      return
    }

    const currentIndex = visible.findIndex(
      (build) => build.path === state.selectedPath,
    )
    const rowEl = listEl.querySelector<HTMLElement>('.build-row')
    const rowHeight = rowEl?.getBoundingClientRect().height || 28
    const pageSize = Math.max(1, Math.floor(listEl.clientHeight / rowHeight))
    const nextIndex = nextSelectionIndex(
      visible.length,
      currentIndex,
      event.key,
      pageSize,
    )
    if (nextIndex === null) return
    event.preventDefault()
    const next = visible[nextIndex]
    if (next) selectBuild(next.path)
  })

  inspectorPane.addEventListener('keydown', (event) => {
    const target = event.target
    if (!(target instanceof HTMLElement)) return
    const summary = target.closest('summary')
    if (!summary) return
    const details = summary.parentElement
    if (!(details instanceof HTMLDetailsElement)) return
    // ArrowRight opens a closed section and ArrowLeft closes an open one;
    // every other key (including native Enter/Space) is left untouched.
    const nextOpen = foldoutKeyAction(event.key, details.open)
    if (nextOpen === null) return
    event.preventDefault()
    details.open = nextOpen
  })

  inspectorPane.addEventListener('click', (event) => {
    const target = event.target
    if (!(target instanceof HTMLElement)) return
    const copyBtn = target.closest('[data-action="copy-url"]')
    if (!copyBtn || !state.selectedPath) return
    const path = state.selectedPath
    void copyBuildUrl(path).then((ok) => {
      const text = ok ? 'Copied URL' : 'Copy failed'
      const feedbackState = ok ? 'ok' : 'error'
      state.copyFeedback = {
        text,
        state: feedbackState,
        until: Date.now() + 2000,
      }
      showCopyFeedback(text, feedbackState)
      if (state.copyTimer !== null) window.clearTimeout(state.copyTimer)
      state.copyTimer = window.setTimeout(() => {
        state.copyFeedback = null
        state.copyTimer = null
        showCopyFeedback('', null)
      }, 2000)
    })
  })

  searchInputEl?.addEventListener('input', () => {
    state.query = searchInputEl.value
    render()
  })

  searchInputEl?.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (searchInputEl.value) {
        event.preventDefault()
        searchInputEl.value = ''
        state.query = ''
        render()
      } else {
        const focusTarget =
          listEl.hidden && buildEmptyEl ? buildEmptyEl : listEl
        focusTarget.focus({ preventScroll: true })
      }
    }
  })

  sortSelectEl?.addEventListener('change', () => {
    const val = sortSelectEl.value
    if (val === 'name' || val === 'modified' || val === 'size') {
      state.sortBy = val
      render()
    }
  })

  refreshBtnEl?.addEventListener('click', () => {
    void refreshAll()
  })

  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
      if (searchInputEl) {
        event.preventDefault()
        searchInputEl.focus()
        searchInputEl.select()
      }
    }
  })

  if (splitterEl && workspaceEl) {
    const splitter = splitterEl
    const workspace = workspaceEl
    /**
     * Applies a requested split clamped to the available pixels so both
     * panes keep their minimum widths, then mirrors the effective rendered
     * split into aria-valuenow. The property lives on the root element so
     * the pre-paint boot script and this code share one source of truth.
     */
    function applySplit(requestedPct: number, persist: boolean): void {
      state.requestedSplitPct = clampSplitPct(requestedPct)
      const narrow = splitter.offsetParent === null
      const width = workspace.getBoundingClientRect().width
      const raw = narrow
        ? state.requestedSplitPct
        : effectiveSplitPct(state.requestedSplitPct, width)
      // Round to hundredths so the CSS value stays tidy and aria-valuenow
      // still mirrors the effective rendered split.
      const effective = Math.round(raw * 100) / 100
      document.documentElement.style.setProperty('--split-pct', `${effective}%`)
      splitter.setAttribute('aria-valuenow', String(Math.round(effective)))
      if (persist) saveSplit(state.requestedSplitPct)
    }

    // Adopt the originally requested split recorded by the pre-paint boot
    // script (not the already-clamped effective value), then clamp it to
    // the available pixels and sync aria-valuenow.
    const requestedAttr = document.documentElement.dataset.requestedSplit ?? ''
    const bootPct = Number.parseFloat(requestedAttr)
    applySplit(Number.isFinite(bootPct) ? bootPct : SPLIT_DEFAULT_PCT, false)

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(() => {
        applySplit(state.requestedSplitPct, false)
      })
      observer.observe(workspace)
    }

    let dragging = false
    splitter.addEventListener('pointerdown', (event) => {
      dragging = true
      splitter.classList.add('is-dragging')
      splitter.setPointerCapture(event.pointerId)
    })
    splitter.addEventListener('pointermove', (event) => {
      if (!dragging) return
      const rect = workspace.getBoundingClientRect()
      if (rect.width <= 0) return
      applySplit(((event.clientX - rect.left) / rect.width) * 100, false)
    })
    const stopDrag = () => {
      if (!dragging) return
      dragging = false
      splitter.classList.remove('is-dragging')
      saveSplit(state.requestedSplitPct)
    }
    splitter.addEventListener('pointerup', stopDrag)
    splitter.addEventListener('pointercancel', stopDrag)
    splitter.addEventListener('keydown', (event) => {
      const current = state.requestedSplitPct
      let next: number
      if (event.key === 'ArrowLeft') next = current - 2
      else if (event.key === 'ArrowRight') next = current + 2
      else if (event.key === 'Home') next = SPLIT_MIN_PCT
      else if (event.key === 'End') next = SPLIT_MAX_PCT
      else return
      event.preventDefault()
      applySplit(next, true)
    })
    splitter.addEventListener('dblclick', () => {
      applySplit(SPLIT_DEFAULT_PCT, true)
    })
  }

  // Bind toggle listeners on the SSR-rendered sections exactly once;
  // client-rendered sections are bound after each inspector render.
  bindSectionToggles()

  if (typeof EventSource !== 'undefined') {
    const source = new EventSource('/__api/events')
    source.addEventListener('open', () => {
      state.connection = 'open'
      syncFreshness()
    })
    source.addEventListener('builds', (event) => {
      if (!(event instanceof MessageEvent) || typeof event.data !== 'string') {
        return
      }
      try {
        applyBuilds(JSON.parse(event.data) as BuildsPayload)
        render()
        syncFreshness()
      } catch {
        // Ignore malformed SSE payload
      }
    })
    source.addEventListener('error', () => {
      state.connection =
        source.readyState === EventSource.CLOSED ? 'unavailable' : 'closed'
      syncFreshness()
    })
  }

  // Align the live region with the SSR Connecting state (or mark live
  // updates unavailable when the browser cannot keep the channel).
  syncFreshness()

  // Initial sync so client signature matches SSR DOM without rebuilding focus.
  const initialVisible = filterAndSortBuilds(
    state.builds,
    state.query,
    state.sortBy,
  )
  state.lastRenderedListSignature = JSON.stringify({
    hasAny: state.builds.length > 0,
    query: state.query.trim(),
    rows: initialVisible.map((b) => [
      b.path,
      b.name,
      b.compressionType,
      b.size,
    ]),
  })
  state.lastRenderedQuery = state.query
  state.lastRenderedSort = state.sortBy
  const initialSelected =
    initialVisible.find((build) => build.path === state.selectedPath) ?? null
  state.lastRenderedInspectorKey = initialSelected
    ? JSON.stringify({
        build: initialSelected,
        cors: state.server.enableCORS,
        mt: state.server.enableWasmMultithreading,
      })
    : 'none'
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init, { once: true })
} else {
  init()
}
