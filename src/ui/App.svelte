<script lang="ts">
  import { tick, untrack } from 'svelte'
  import type { BuildInfo } from '../scanner.ts'
  import BuildsPane from './BuildsPane.svelte'
  import InspectorPane from './InspectorPane.svelte'
  import {
    acquireRefreshGate,
    applyBuildsPayload,
    clampSplitPct,
    effectiveSplitPct,
    filterAndSortBuilds,
    presentFreshness,
    releaseRefreshGate,
    REFRESH_BUSY_TITLE,
    REFRESH_IDLE_TITLE,
    rowIdForPath,
    SPLIT_DEFAULT_PCT,
    SPLIT_MAX_PCT,
    SPLIT_MIN_PCT,
    SPLIT_STORAGE_KEY,
    type RefreshGate,
  } from './format.ts'
  import type {
    AppProps,
    BuildsPayload,
    ConnectionStatus,
    ServerInfoPayload,
    SortKey,
  } from './types.ts'

  let props: AppProps = $props()

  // Props are mount-time constants: the client mounts exactly once with the
  // SSR props and never receives updates, so capture them once to seed the
  // mutable state below.
  // svelte-ignore state_referenced_locally
  const seed = { ...props }

  let builds = $state<BuildInfo[]>([...seed.builds])
  let server = $state<ServerInfoPayload>(seed.server)
  let targetDir = $state(seed.targetDir)
  let hasRootBuild = $state(seed.hasRootBuild)
  let selectedPath = $state<string | null>(seed.selectedPath)
  let query = $state('')
  let sortBy = $state<SortKey>('name')
  // SSR always renders the Connecting presentation (the old render.ts
  // hardcoded it); the live effect below resolves the real channel state on
  // mount, including 'unsupported' when the browser has no EventSource.
  let connection = $state<ConnectionStatus>('connecting')
  let buildsVersion = $state(0)
  let buildsFailed = $state(false)
  let serverFailed = $state(false)
  let updated = $state(false)
  let refreshGate = $state<RefreshGate>({ busy: false })
  let openSections = $state<Record<string, boolean>>({
    info: true,
    artifacts: true,
    headers: true,
    actions: true,
  })
  let copyFeedback = $state<{ text: string; state: 'ok' | 'error' } | null>(
    null,
  )
  let requestedSplitPct = $state(SPLIT_DEFAULT_PCT)
  let splitNow = $state(SPLIT_DEFAULT_PCT)
  let dragging = $state(false)

  let workspaceEl = $state<HTMLElement | null>(null)
  let splitterEl = $state<HTMLElement | null>(null)
  let searchInputEl = $state<HTMLInputElement | null>(null)

  const visible = $derived(filterAndSortBuilds(builds, query, sortBy))
  const selected = $derived(
    visible.find((build) => build.path === selectedPath) ?? null,
  )
  const freshness = $derived(
    presentFreshness({
      connection,
      refreshing: refreshGate.busy,
      buildsFailed,
      serverFailed,
      updated,
    }),
  )
  const countLabel = $derived(
    query.trim()
      ? `${visible.length} of ${builds.length} builds`
      : `${builds.length} ${builds.length === 1 ? 'build' : 'builds'}`,
  )

  // Selection reconcile (the old render()): keep the selection valid
  // against the visible list whenever the list or filter changes.
  $effect(() => {
    if (
      selectedPath !== null &&
      !visible.some((build) => build.path === selectedPath)
    ) {
      selectedPath = visible[0]?.path ?? null
    } else if (selectedPath === null && visible[0]) {
      selectedPath = visible[0].path
    }
  })

  function focusListEl(): void {
    const list = document.getElementById('build-list')
    const empty = document.getElementById('build-empty')
    const target = list?.hasAttribute('hidden') && empty ? empty : list
    target?.focus({ preventScroll: true })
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

  let copyTimer: ReturnType<typeof setTimeout> | null = null

  function handleCopy(): void {
    if (!selectedPath) return
    const path = selectedPath
    void copyBuildUrl(path).then((ok) => {
      copyFeedback = {
        text: ok ? 'Copied URL' : 'Copy failed',
        state: ok ? 'ok' : 'error',
      }
      if (copyTimer !== null) clearTimeout(copyTimer)
      copyTimer = setTimeout(() => {
        copyFeedback = null
        copyTimer = null
      }, 2000)
    })
  }

  function selectBuild(path: string, focusList = false): void {
    selectedPath = path
    if (focusList) {
      void tick().then(focusListEl)
    }
    void tick().then(() => {
      document
        .getElementById(rowIdForPath(path))
        ?.scrollIntoView({ block: 'nearest' })
    })
  }

  function handleClearFilter(): void {
    query = ''
    void tick().then(focusListEl)
  }

  function handleSortChange(event: Event): void {
    const value = (event.currentTarget as HTMLSelectElement).value
    if (value === 'name' || value === 'modified' || value === 'size') {
      sortBy = value
    }
  }

  function handleSearchKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape') return
    if (query) {
      event.preventDefault()
      query = ''
    } else {
      focusListEl()
    }
  }

  function applyBuilds(data: BuildsPayload): void {
    const reconciled = applyBuildsPayload({ builds, selectedPath }, data)
    builds = reconciled.builds
    selectedPath = reconciled.selectedPath
    targetDir = reconciled.targetDir
    hasRootBuild = reconciled.hasRootBuild
    // Every applied payload (SSE or Refresh) advances the builds version so
    // a Refresh captured before it can detect and skip stale data, and a
    // successful payload clears the builds target failure.
    buildsVersion += 1
    buildsFailed = false
    updated = true
  }

  async function refreshAll(): Promise<void> {
    // One request pair in flight; repeated activation is ignored.
    if (!acquireRefreshGate(refreshGate)) return
    // SSE wins during Refresh: capture the version before fetching so a
    // payload from an older version than an SSE update is not applied.
    const versionAtCapture = buildsVersion
    try {
      const [buildsResult, serverResult] = await Promise.allSettled([
        fetch('/__api/builds', { cache: 'no-store' }),
        fetch('/__api/server', { cache: 'no-store' }),
      ])

      if (buildsResult.status === 'fulfilled' && buildsResult.value.ok) {
        try {
          const payload = (await buildsResult.value.json()) as BuildsPayload
          buildsFailed = false
          if (buildsVersion === versionAtCapture) {
            applyBuilds(payload)
          }
          // Otherwise an SSE payload advanced the version during the
          // fetch; the older Refresh payload is deliberately not applied.
        } catch {
          buildsFailed = true
        }
      } else {
        buildsFailed = true
      }

      // Server config has no SSE channel and applies normally.
      if (serverResult.status === 'fulfilled' && serverResult.value.ok) {
        try {
          server = (await serverResult.value.json()) as ServerInfoPayload
          serverFailed = false
          updated = true
        } catch {
          serverFailed = true
        }
      } else {
        serverFailed = true
      }
    } finally {
      releaseRefreshGate(refreshGate)
    }
  }

  function handleSectionToggle(id: string, open: boolean): void {
    openSections[id] = open
  }

  function saveSplit(pct: number): void {
    try {
      window.localStorage.setItem(SPLIT_STORAGE_KEY, String(Math.round(pct)))
    } catch {
      // Ignore storage errors in restricted contexts
    }
  }

  /**
   * Applies a requested split clamped to the available pixels so both panes
   * keep their minimum widths, then mirrors the effective rendered split
   * into aria-valuenow. The property lives on the root element so the
   * pre-paint boot script and this code share one source of truth.
   */
  function applySplit(requestedPct: number, persist: boolean): void {
    if (!splitterEl || !workspaceEl) return
    requestedSplitPct = clampSplitPct(requestedPct)
    const narrow = splitterEl.offsetParent === null
    const width = workspaceEl.getBoundingClientRect().width
    const raw = narrow
      ? requestedSplitPct
      : effectiveSplitPct(requestedSplitPct, width)
    // Round to hundredths so the CSS value stays tidy and aria-valuenow
    // still mirrors the effective rendered split.
    const effective = Math.round(raw * 100) / 100
    document.documentElement.style.setProperty('--split-pct', `${effective}%`)
    splitNow = Math.round(effective)
    if (persist) saveSplit(requestedSplitPct)
  }

  function stopDrag(): void {
    if (!dragging) return
    dragging = false
    saveSplit(requestedSplitPct)
  }

  function handleSplitterKeydown(event: KeyboardEvent): void {
    const current = requestedSplitPct
    let next: number
    if (event.key === 'ArrowLeft') next = current - 2
    else if (event.key === 'ArrowRight') next = current + 2
    else if (event.key === 'Home') next = SPLIT_MIN_PCT
    else if (event.key === 'End') next = SPLIT_MAX_PCT
    else return
    event.preventDefault()
    applySplit(next, true)
  }

  // Adopt the requested split recorded by the pre-paint boot script (not
  // the already-clamped effective value), then keep it clamped to the
  // available pixels on workspace resizes.
  $effect(() => {
    if (!workspaceEl || !splitterEl) return
    untrack(() => {
      const raw = document.documentElement.dataset.requestedSplit ?? ''
      const bootPct = Number.parseFloat(raw)
      applySplit(Number.isFinite(bootPct) ? bootPct : SPLIT_DEFAULT_PCT, false)
    })
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      untrack(() => applySplit(requestedSplitPct, false))
    })
    observer.observe(workspaceEl)
    return () => observer.disconnect()
  })

  // Live updates: SSE builds events reconcile into state; the freshness
  // derivation reacts on its own.
  $effect(() => {
    if (typeof EventSource === 'undefined') {
      connection = 'unsupported'
      return
    }
    const source = new EventSource('/__api/events')
    source.addEventListener('open', () => {
      connection = 'open'
    })
    source.addEventListener('builds', (event) => {
      if (!(event instanceof MessageEvent) || typeof event.data !== 'string') {
        return
      }
      try {
        applyBuilds(JSON.parse(event.data) as BuildsPayload)
      } catch {
        // Ignore malformed SSE payload
      }
    })
    source.addEventListener('error', () => {
      connection =
        source.readyState === EventSource.CLOSED ? 'unavailable' : 'closed'
    })
    return () => source.close()
  })

  // Ctrl/Cmd+F focuses the filter input from anywhere.
  $effect(() => {
    const onKeydown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault()
        searchInputEl?.focus()
        searchInputEl?.select()
      }
    }
    document.addEventListener('keydown', onKeydown)
    return () => document.removeEventListener('keydown', onKeydown)
  })
</script>

<div class="app-shell">
  <header class="window-tabs"><div class="window-tab is-active"><h1 class="window-tab-title">Build Browser</h1></div></header>
  <header class="toolbar">
    <div class="toolbar-group"><button id="refresh-btn" type="button" class="btn control" title={refreshGate.busy ? REFRESH_BUSY_TITLE : REFRESH_IDLE_TITLE} aria-disabled={refreshGate.busy ? 'true' : undefined} aria-busy={refreshGate.busy ? 'true' : undefined} onclick={() => void refreshAll()}>Refresh</button></div>
    <div class="toolbar-controls"><select id="sort-select" class="select control" aria-label="Sort builds" onchange={handleSortChange}><option value="name" selected>Sort: Name</option><option value="modified">Sort: Modified</option><option value="size">Sort: Size</option></select><input id="search-input" type="search" class="input control" placeholder="Filter builds (Ctrl+F)" aria-label="Filter builds" bind:value={query} bind:this={searchInputEl} onkeydown={handleSearchKeydown} /></div>
  </header>
  <main class="workspace" bind:this={workspaceEl}>
    <BuildsPane builds={visible} totalCount={builds.length} {selectedPath} onselect={selectBuild} onlaunch={launchBuild} onclearfilter={handleClearFilter} />
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div id="pane-splitter" class={{ splitter: true, 'is-dragging': dragging }} role="separator" aria-orientation="vertical" aria-label="Resize panes" aria-valuemin={SPLIT_MIN_PCT} aria-valuemax={SPLIT_MAX_PCT} aria-valuenow={splitNow} tabindex="0" bind:this={splitterEl} onpointerdown={(event) => { dragging = true; splitterEl?.setPointerCapture(event.pointerId) }} onpointermove={(event) => { if (!dragging || !workspaceEl) return; const rect = workspaceEl.getBoundingClientRect(); if (rect.width <= 0) return; applySplit(((event.clientX - rect.left) / rect.width) * 100, false) }} onpointerup={stopDrag} onpointercancel={stopDrag} onkeydown={handleSplitterKeydown} ondblclick={() => applySplit(SPLIT_DEFAULT_PCT, true)}></div>
    {@html seed.bootTag}
    <InspectorPane {selected} {server} {openSections} {copyFeedback} oncopy={handleCopy} ontoggle={handleSectionToggle} />
  </main>
  <footer class="status-bar">
    <div class="status-left"><span id="status-target" class="status-target" title={targetDir}>{targetDir}</span><span id="status-count" class="tabular">{countLabel}</span></div>
    <div class="status-right"><span id="status-url" class="status-url">{server.localUrl}</span><span class="status-cadence">Live via server events</span><span id="freshness-indicator" class="freshness {freshness.stateClass}" aria-live="polite" title={freshness.reason}><span class="freshness-mark" aria-hidden="true"></span><span id="freshness-text"><span id="freshness-label">{freshness.label}</span></span></span></div>
  </footer>
</div>

<style>
  .app-shell {
    display: flex;
    flex-direction: column;
    height: 100vh;
    height: 100dvh;
    overflow: hidden;
    border: var(--shell-border-width) solid var(--border-window);
  }

  .window-tabs {
    display: flex;
    align-items: flex-end;
    min-height: 26px;
    padding: 2px 6px 0;
    background: var(--bg-tab);
    border-bottom: 1px solid var(--border-toolbar);
    flex-shrink: 0;
  }

  .window-tab {
    display: flex;
    align-items: center;
    min-height: 24px;
    padding: 2px 10px;
    color: var(--text-muted);
    border: 1px solid transparent;
    border-bottom: 0;
  }

  .window-tab.is-active {
    background: var(--bg-toolbar);
    border-color: var(--border-toolbar);
    color: var(--text-default);
  }

  .window-tab-title {
    margin: 0;
    font-size: 12px;
    font-weight: 600;
    line-height: 20px;
    white-space: nowrap;
  }

  .toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 28px;
    padding: 2px 6px;
    background: var(--bg-toolbar);
    border-bottom: 1px solid var(--border-toolbar);
    flex-shrink: 0;
  }

  .toolbar-group {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .toolbar-controls {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .workspace {
    display: flex;
    flex: 1;
    min-height: 0;
    min-width: 0;
    background: var(--bg-pane);
  }

  .splitter {
    flex: 0 0 6px;
    background: var(--bg-window);
    border: 0;
    cursor: col-resize;
    padding: 0;
    margin: 0;
  }

  .splitter:focus-visible,
  .splitter.is-dragging {
    background: var(--border-input-focus);
  }

  .status-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 26px;
    padding: 3px 10px;
    background: var(--bg-toolbar);
    border-top: 1px solid var(--border-toolbar);
    color: var(--text-muted);
    font-size: 12px;
    line-height: 18px;
    flex-shrink: 0;
  }

  .status-left {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
    flex: 1;
  }

  .status-target {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .status-right {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-shrink: 0;
  }

  .status-url {
    color: var(--text-muted);
    white-space: nowrap;
  }

  .status-cadence {
    color: var(--text-muted);
    white-space: nowrap;
  }

  .freshness {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    white-space: nowrap;
  }

  /* The hidden ::after peer reserves the longest freshness label at real
     font metrics so the status URL never moves between labels. */
  #freshness-text {
    display: inline-grid;
  }

  #freshness-label,
  #freshness-text::after {
    grid-area: 1 / 1;
  }

  #freshness-text::after {
    content: 'Live updates unavailable';
    visibility: hidden;
  }

  .freshness-mark {
    display: inline-block;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--icon-ok);
  }

  /* State classes arrive at runtime from presentFreshness, so the compiler
     cannot verify them; these rules stay global on purpose. */
  :global(.freshness.is-watching .freshness-mark),
  :global(.freshness.is-updated .freshness-mark) {
    border-radius: 50%;
    background: var(--icon-ok);
  }

  :global(.freshness.is-refreshing .freshness-mark),
  :global(.freshness.is-connecting .freshness-mark) {
    border-radius: 0;
    background: var(--icon-gray);
  }

  :global(.freshness.is-stale .freshness-mark),
  :global(.freshness.is-reconnecting .freshness-mark) {
    border-radius: 0;
    background: var(--icon-warning);
  }

  /* Shared primitives used by more than one component live here, global. */
  :global(.control),
  :global(.btn) {
    height: var(--control-height);
    min-height: var(--control-height);
    font-family: inherit;
    font-size: 12px;
    line-height: 18px;
    border-radius: var(--radius-control);
    transition:
      background-color 120ms ease-out,
      border-color 120ms ease-out;
  }

  :global(.btn) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 2px 10px;
    background: var(--bg-btn);
    color: var(--text-btn);
    border: 1px solid var(--border-btn);
    text-decoration: none;
    cursor: pointer;
    white-space: nowrap;
    user-select: none;
  }

  :global(.btn:hover) {
    background: var(--bg-btn-hover);
  }

  :global(.btn:active) {
    background: var(--bg-btn-pressed);
  }

  /* Alpha dims the label, fill, and border without dimming the focus outline. */
  :global(.btn[aria-disabled='true']) {
    background: color-mix(in srgb, var(--bg-btn) 40%, transparent);
    border-color: color-mix(in srgb, var(--border-btn) 40%, transparent);
    color: color-mix(in srgb, var(--text-btn) 40%, transparent);
    cursor: not-allowed;
  }

  :global(.btn[aria-disabled='true']:hover),
  :global(.btn[aria-disabled='true']:active) {
    background: color-mix(in srgb, var(--bg-btn) 40%, transparent);
    border-color: color-mix(in srgb, var(--border-btn) 40%, transparent);
  }

  :global(.btn-primary) {
    font-weight: 600;
  }

  :global(.input),
  :global(.select) {
    padding: 2px 8px;
    border: 1px solid var(--border-input);
    color: var(--text-default);
  }

  :global(.input) {
    width: 210px;
    max-width: 100%;
    background: var(--bg-input);
  }

  :global(.input::placeholder) {
    color: var(--text-muted);
    opacity: 1;
  }

  :global(.select) {
    background: var(--bg-dropdown);
    cursor: pointer;
  }

  :global(.input:hover),
  :global(.select:hover) {
    border-color: var(--border-input-hover);
  }

  :global(:focus-visible) {
    outline: 1px solid var(--border-input-focus);
    outline-offset: 1px;
  }

  :global(.input:focus-visible),
  :global(.select:focus-visible) {
    border-color: var(--border-input-focus);
    outline: 1px solid var(--border-input-focus);
    outline-offset: 0;
  }

  :global(.tabular) {
    font-variant-numeric: tabular-nums;
  }

  /* Semantic status text colors. Unused in current markup, but they consume
     the documented --text-ok/--text-warning/--text-error tokens; dropping
     them would orphan --text-warning, which DESIGN.md pins. The redesign
     may drop rule and token together. */
  :global(.status-ok) {
    color: var(--text-ok);
  }

  :global(.status-warning) {
    color: var(--text-warning);
  }

  :global(.status-error) {
    color: var(--text-error);
  }

  :global(.empty-state) {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    gap: 10px;
    padding: 32px 16px;
    margin: auto;
    max-width: 420px;
    color: var(--text-muted);
    font-size: 12px;
    line-height: 18px;
  }

  :global(::-webkit-scrollbar) {
    width: 10px;
    height: 10px;
  }

  :global(::-webkit-scrollbar-track) {
    background: var(--bg-pane);
  }

  :global(::-webkit-scrollbar-thumb) {
    background: var(--scroll-thumb);
    border: 2px solid var(--bg-pane);
  }

  @media (prefers-reduced-motion: reduce) {
    :global(.control),
    :global(.btn) {
      transition: none;
    }
  }

  @media (max-width: 768px) {
    .app-shell {
      height: auto;
      min-height: 100vh;
      min-height: 100dvh;
      overflow: visible;
    }

    .toolbar {
      flex-direction: column;
      align-items: stretch;
    }

    .toolbar-controls {
      width: 100%;
    }

    .workspace {
      flex-direction: column;
      overflow: visible;
    }

    .splitter {
      display: none;
    }

    .status-bar {
      flex-direction: column;
      align-items: flex-start;
      gap: 4px;
    }

    .status-left,
    .status-right {
      width: 100%;
      flex-wrap: wrap;
      gap: 8px;
    }

    :global(.input) {
      flex: 1;
      width: auto;
      min-width: 120px;
    }

    :global(.control),
    :global(.btn) {
      min-height: 26px;
      height: auto;
    }

    :global(.btn-primary) {
      min-height: 44px;
      padding: 8px 14px;
    }
  }
</style>
