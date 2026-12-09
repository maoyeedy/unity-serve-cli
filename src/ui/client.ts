import type { BuildInfo } from '../scanner.ts'
import {
  encodingSummary,
  filterAndSortBuilds,
  formatBytes,
  formatModifiedAt,
  rowIdForPath,
} from './format.ts'
import type {
  BuildsPayload,
  FreshnessState,
  InitialUiState,
  ServerInfoPayload,
  SortKey,
} from './types.ts'

const SPLIT_STORAGE_KEY = 'unity-serve.split'
const MIN_SPLIT_PCT = 25
const MAX_SPLIT_PCT = 75

interface AppState {
  builds: BuildInfo[]
  server: ServerInfoPayload
  selectedPath: string | null
  query: string
  sortBy: SortKey
  freshness: FreshnessState
  openSections: Set<string>
  lastRenderedListSignature: string
  lastRenderedInspectorKey: string
  copyTimer: number | null
}

function clampSplit(pct: number): number {
  return Math.min(MAX_SPLIT_PCT, Math.max(MIN_SPLIT_PCT, pct))
}

function readSavedSplit(): number {
  try {
    const raw = window.localStorage.getItem(SPLIT_STORAGE_KEY)
    if (!raw) return 55
    const parsed = Number(raw)
    return Number.isFinite(parsed) ? clampSplit(parsed) : 55
  } catch {
    return 55
  }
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
  let copied = false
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
  const freshnessTextEl = document.getElementById('freshness-text')

  if (!buildsListEl || !inspectorEl) return

  const listEl = buildsListEl
  const inspectorPane = inspectorEl

  const state: AppState = {
    builds: initial.builds,
    server: initial.server,
    selectedPath: initial.builds[0]?.path ?? null,
    query: '',
    sortBy: 'name',
    freshness: 'watching',
    openSections: new Set(['info', 'artifacts', 'headers', 'actions']),
    lastRenderedListSignature: '',
    lastRenderedInspectorKey: '',
    copyTimer: null,
  }

  if (workspaceEl) {
    workspaceEl.style.setProperty('--split-pct', `${readSavedSplit()}%`)
  }

  function updateFreshness(next: FreshnessState, labelOverride?: string): void {
    state.freshness = next
    if (!freshnessEl || !freshnessTextEl) return
    freshnessEl.classList.remove('is-watching', 'is-updated', 'is-reconnecting')
    freshnessEl.classList.add(`is-${next}`)
    if (labelOverride) {
      freshnessTextEl.textContent = labelOverride
      return
    }
    if (next === 'watching') freshnessTextEl.textContent = 'Watching'
    else if (next === 'updated') freshnessTextEl.textContent = 'Up to date'
    else freshnessTextEl.textContent = 'Reconnecting'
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

  function renderBuildList(visible: readonly BuildInfo[]): void {
    const signature = JSON.stringify({
      hasAny: state.builds.length > 0,
      query: state.query.trim(),
      rows: visible.map((b) => [b.path, b.name, b.compressionType, b.size]),
    })

    if (signature !== state.lastRenderedListSignature) {
      state.lastRenderedListSignature = signature

      if (visible.length === 0) {
        const empty = el('div', 'empty-state')
        if (state.builds.length === 0) {
          empty.append(
            el(
              'p',
              undefined,
              'No Unity WebGL builds found in this directory.',
            ),
          )
          empty.append(
            el(
              'p',
              undefined,
              'Build into a subfolder here, or serve a Unity build directory directly.',
            ),
          )
        } else {
          empty.append(
            el('p', undefined, 'No builds match the current filter.'),
          )
          const clearBtn = el('button', 'btn control', 'Clear Filter')
          clearBtn.type = 'button'
          clearBtn.dataset.action = 'clear-filter'
          empty.append(clearBtn)
        }
        listEl.replaceChildren(empty)
        listEl.removeAttribute('aria-activedescendant')
      } else {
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
  }

  function createSection(
    id: string,
    title: string,
    bodyContent: HTMLElement,
  ): HTMLDetailsElement {
    const details = el('details', 'inspector-section')
    details.dataset.section = id
    details.open = state.openSections.has(id)
    details.addEventListener('toggle', () => {
      if (details.open) state.openSections.add(id)
      else state.openSections.delete(id)
    })

    const summary = el('summary')
    const arrow = el('span', 'foldout-arrow')
    arrow.setAttribute('aria-hidden', 'true')
    arrow.innerHTML =
      '<svg viewBox="0 0 8 8" width="8" height="8"><polygon points="2,1 7,4 2,7" fill="currentColor"/></svg>'
    summary.append(arrow)
    summary.append(document.createTextNode(title))
    details.append(summary)

    const body = el('div', 'section-body')
    body.append(bodyContent)
    details.append(body)
    return details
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
      const empty = el('div', 'empty-state')
      empty.append(
        el(
          'p',
          undefined,
          'Select a build to inspect its artifacts and headers.',
        ),
      )
      inspectorPane.replaceChildren(empty)
      return
    }

    const fragment = document.createDocumentFragment()

    const header = el('div', 'inspector-header')
    const titleGroup = el('div', 'inspector-title-group')
    titleGroup.append(el('h2', 'inspector-title', selected.name))
    titleGroup.append(el('p', 'inspector-subtitle', selected.path))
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
    infoBody.append(createFieldRow('Path', selected.path, 'mono'))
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
          el('td', 'mono', artifact.name),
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
      createFieldRow('Cache-Control', 'public, max-age=0, immutable', 'mono'),
    )
    headersBody.append(
      createFieldRow('Content-Encoding', encodingSummary(selected), 'mono'),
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

    actionsBody.append(launchLink, copyBtn, feedback)
    fragment.append(createSection('actions', 'Actions', actionsBody))

    inspectorPane.replaceChildren(fragment)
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

  async function refreshAll(): Promise<void> {
    updateFreshness('updated', 'Refreshing...')
    try {
      const [buildsRes, serverRes] = await Promise.all([
        fetch('/__api/builds', { cache: 'no-store' }),
        fetch('/__api/server', { cache: 'no-store' }),
      ])
      if (buildsRes.ok) {
        const data = (await buildsRes.json()) as BuildsPayload
        state.builds = data.builds
      }
      if (serverRes.ok) {
        state.server = (await serverRes.json()) as ServerInfoPayload
      }
      render()
      updateFreshness('updated', 'Up to date')
    } catch {
      updateFreshness('reconnecting')
    }
  }

  listEl.addEventListener('click', (event) => {
    const target = event.target
    if (!(target instanceof HTMLElement)) return

    const clearBtn = target.closest('[data-action="clear-filter"]')
    if (clearBtn) {
      state.query = ''
      if (searchInputEl) searchInputEl.value = ''
      render()
      listEl.focus({ preventScroll: true })
      return
    }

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

    const currentIndex = visible.findIndex(
      (build) => build.path === state.selectedPath,
    )

    if (event.key === 'ArrowDown') {
      event.preventDefault()
      const next = visible[Math.min(visible.length - 1, currentIndex + 1)]
      if (next) selectBuild(next.path)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      const prev =
        visible[currentIndex <= 0 ? 0 : Math.max(0, currentIndex - 1)]
      if (prev) selectBuild(prev.path)
    } else if (event.key === 'Home') {
      event.preventDefault()
      const first = visible[0]
      if (first) selectBuild(first.path)
    } else if (event.key === 'End') {
      event.preventDefault()
      const last = visible[visible.length - 1]
      if (last) selectBuild(last.path)
    } else if (event.key === 'Enter' && state.selectedPath) {
      event.preventDefault()
      launchBuild(state.selectedPath)
    }
  })

  inspectorPane.addEventListener('click', (event) => {
    const target = event.target
    if (!(target instanceof HTMLElement)) return
    const copyBtn = target.closest('[data-action="copy-url"]')
    if (!copyBtn || !state.selectedPath) return
    const path = state.selectedPath
    void copyBuildUrl(path).then((ok) => {
      const feedback = document.getElementById('copy-feedback')
      if (!feedback) return
      feedback.textContent = ok ? 'Copied URL' : 'Copy failed'
      if (state.copyTimer !== null) window.clearTimeout(state.copyTimer)
      state.copyTimer = window.setTimeout(() => {
        const current = document.getElementById('copy-feedback')
        if (current) current.textContent = ''
        state.copyTimer = null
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
        listEl.focus({ preventScroll: true })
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
    let dragging = false
    splitterEl.addEventListener('pointerdown', (event) => {
      dragging = true
      splitterEl.classList.add('is-dragging')
      splitterEl.setPointerCapture(event.pointerId)
    })
    splitterEl.addEventListener('pointermove', (event) => {
      if (!dragging) return
      const rect = workspaceEl.getBoundingClientRect()
      if (rect.width <= 0) return
      const pct = clampSplit(((event.clientX - rect.left) / rect.width) * 100)
      workspaceEl.style.setProperty('--split-pct', `${pct.toFixed(1)}%`)
      splitterEl.setAttribute('aria-valuenow', String(Math.round(pct)))
    })
    const stopDrag = () => {
      if (!dragging) return
      dragging = false
      splitterEl.classList.remove('is-dragging')
      const raw = workspaceEl.style.getPropertyValue('--split-pct')
      const pct = Number.parseFloat(raw)
      if (Number.isFinite(pct)) saveSplit(pct)
    }
    splitterEl.addEventListener('pointerup', stopDrag)
    splitterEl.addEventListener('pointercancel', stopDrag)
    splitterEl.addEventListener('keydown', (event) => {
      const current =
        Number.parseFloat(
          workspaceEl.style.getPropertyValue('--split-pct') || '55',
        ) || 55
      let next = current
      if (event.key === 'ArrowLeft') next = clampSplit(current - 2)
      else if (event.key === 'ArrowRight') next = clampSplit(current + 2)
      else if (event.key === 'Home') next = MIN_SPLIT_PCT
      else if (event.key === 'End') next = MAX_SPLIT_PCT
      else return
      event.preventDefault()
      workspaceEl.style.setProperty('--split-pct', `${next}%`)
      splitterEl.setAttribute('aria-valuenow', String(Math.round(next)))
      saveSplit(next)
    })
    splitterEl.addEventListener('dblclick', () => {
      workspaceEl.style.setProperty('--split-pct', '55%')
      splitterEl.setAttribute('aria-valuenow', '55')
      saveSplit(55)
    })
  }

  for (const section of Array.from(
    inspectorPane.querySelectorAll<HTMLDetailsElement>('.inspector-section'),
  )) {
    const id = section.dataset.section
    if (!id) continue
    section.addEventListener('toggle', () => {
      if (section.open) state.openSections.add(id)
      else state.openSections.delete(id)
    })
  }

  if (typeof EventSource !== 'undefined') {
    const source = new EventSource('/__api/events')
    source.addEventListener('open', () => {
      updateFreshness('watching')
    })
    source.addEventListener('builds', (event) => {
      if (!(event instanceof MessageEvent) || typeof event.data !== 'string') {
        return
      }
      try {
        const payload = JSON.parse(event.data) as BuildsPayload
        state.builds = payload.builds
        render()
        updateFreshness('updated')
      } catch {
        // Ignore malformed SSE payload
      }
    })
    source.addEventListener('error', () => {
      updateFreshness('reconnecting')
    })
  }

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
