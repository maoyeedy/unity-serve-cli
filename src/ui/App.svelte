<script lang="ts">
  import { tick, untrack } from 'svelte'
  import type { BuildInfo } from '../scanner.ts'
  import BuildsPane from './BuildsPane.svelte'
  import Icon from './Icon.svelte'
  import InspectorPane from './InspectorPane.svelte'
  import Splitter from './kit/Splitter.svelte'
  import StatusMessage, { type Status } from './kit/StatusMessage.svelte'
  import {
    acquireRefreshGate,
    applyBuildsPayload,
    buildTotals,
    clampSplitPct,
    DEFAULT_SORT,
    effectiveSplitPct,
    filterAndSortBuilds,
    MIN_BUILDS_PANE_PX,
    MIN_INSPECTOR_PANE_PX,
    presentFreshness,
    releaseRefreshGate,
    shownBuild,
    toggleSort,
    REFRESH_BUSY_TITLE,
    REFRESH_IDLE_TITLE,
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
    SortState,
  } from './types.ts'

  const DOT_TONES = {
    'is-connecting': '',
    'is-watching': 'is-ok',
    'is-updated': 'is-ok',
    'is-refreshing': '',
    'is-stale': 'is-warn',
    'is-reconnecting': 'is-warn',
  } as const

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
  let sort = $state<SortState>(DEFAULT_SORT)
  let status = $state<Status | null>(null)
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
  // The width the two panes and the splitter share; 0 until measured.
  let rowWidth = $state(0)
  let workspaceEl = $state<HTMLElement | null>(null)

  // Size in px of the builds pane for a requested percentage.
  const paneWidth = (pct: number): number =>
    Math.round((effectiveSplitPct(pct, rowWidth) / 100) * rowWidth)

  const visible = $derived(
    filterAndSortBuilds(builds, query, sort.key, sort.dir),
  )
  // selectedPath is what the user chose; a filter or a rebuild that hides it
  // shows another build for as long as it lasts.
  const selected = $derived(shownBuild(visible, selectedPath))
  const totals = $derived(buildTotals(builds, visible.length, query))
  const freshness = $derived(
    presentFreshness({
      connection,
      refreshing: refreshGate.busy,
      buildsFailed,
      serverFailed,
      updated,
    }),
  )

  // A list that starts empty takes its first build as the choice.
  $effect(() => {
    if (selectedPath === null && visible[0]) selectedPath = visible[0].path
  })

  function focusListEl(): void {
    const list = document.getElementById('build-list')
    const target = list?.hasAttribute('hidden')
      ? document.getElementById('build-empty')
      : list?.querySelector<HTMLElement>('.k-list')
    target?.focus({ preventScroll: true })
  }

  function launchBuild(path: string): void {
    window.open(path, '_blank', 'noopener,noreferrer')
  }

  async function copyText(text: string): Promise<boolean> {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text)
        return true
      }
    } catch {
      // Fall back to execCommand below
    }

    // The fallback takes the focus to select the text; hand it back.
    const focused = document.activeElement
    const area = document.createElement('textarea')
    area.value = text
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
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true })
    return copied
  }

  let copyTimer: ReturnType<typeof setTimeout> | null = null

  function handleCopy(): void {
    if (!selected) return
    const url = new URL(selected.path, window.location.origin).href
    void copyText(url).then((ok) => {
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

  function selectBuild(path: string): void {
    selectedPath = path
    // A click lands on the name link; the keyboard stays with the list.
    focusListEl()
  }

  function handleClearFilter(): void {
    query = ''
    void tick().then(focusListEl)
  }

  function handleSort(key: SortKey): void {
    sort = toggleSort(sort, key)
  }

  function applyBuilds(data: BuildsPayload): void {
    const reconciled = applyBuildsPayload({ builds, selectedPath }, data)
    builds = reconciled.builds
    // selectedPath stays: a build that a rebuild drops for a moment is still
    // the chosen one when it comes back.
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
    // What the page showed before: a live event may bring the news first.
    const before = JSON.stringify([targetDir, builds, server])
    status = null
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

      if (!buildsFailed && !serverFailed) {
        const same = before === JSON.stringify([targetDir, builds, server])
        status = {
          text: same ? 'Refreshed, no changes' : 'Refreshed',
          kind: 'ok',
          timeout: 3000,
        }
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

  // Only what the user chose is kept: a narrow window clamps the pane
  // without overwriting the request.
  function handleSplit(_px: number, by: 'user' | 'fit', asked: number): void {
    if (by !== 'user' || rowWidth <= 0) return
    requestedSplitPct = clampSplitPct((asked / rowWidth) * 100)
    saveSplit(requestedSplitPct)
  }

  // Adopt the requested split recorded by the pre-paint boot script and
  // measure the workspace.
  $effect(() => {
    const element = workspaceEl
    if (!element) return
    untrack(() => {
      const raw = document.documentElement.dataset.requestedSplit ?? ''
      const bootPct = Number.parseFloat(raw)
      if (Number.isFinite(bootPct)) requestedSplitPct = clampSplitPct(bootPct)
    })
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      rowWidth = entry?.contentRect.width ?? 0
    })
    observer.observe(element)
    return () => observer.disconnect()
  })

  // The property lives on the root element so the pre-paint boot script and
  // this code share one source of truth.
  $effect(() => {
    if (rowWidth <= 0) return
    const pct = effectiveSplitPct(requestedSplitPct, rowWidth)
    document.documentElement.style.setProperty(
      '--split-pct',
      `${Math.round(pct * 100) / 100}%`,
    )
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
</script>


<div class="k-app">
  <header class="k-appbar">
    <Icon name="terminal-window" />
    <h1 class="k-title">lanyard</h1>
    <span class="k-meta k-wide">{server.version}</span>
    <span class="k-sep" aria-hidden="true"></span>
    <button id="refresh-btn" type="button" class="k-btn is-ghost" title={refreshGate.busy ? REFRESH_BUSY_TITLE : REFRESH_IDLE_TITLE} aria-disabled={refreshGate.busy ? 'true' : undefined} aria-busy={refreshGate.busy ? 'true' : undefined} onclick={() => void refreshAll()}><Icon name="arrows-clockwise" tone={refreshGate.busy ? 'is-busy' : ''} />Refresh</button>
    <span class="k-spacer"></span>
    <span id="appbar-totals" class="k-readout k-wide u-total" title="Builds on disk and total size">{totals}</span>
  </header>
  <main class="k-workspace" bind:this={workspaceEl}>
    <BuildsPane builds={visible} totalCount={builds.length} selectedPath={selected?.path ?? null} {query} {sort} {totals} {targetDir} version={server.version} refreshing={refreshGate.busy} onquery={(value) => (query = value)} onsort={handleSort} onleave={focusListEl} onselect={selectBuild} onlaunch={launchBuild} onclearfilter={handleClearFilter} onrefresh={() => void refreshAll()} oncopytext={copyText} />
    <!-- min and max are the percentage range; rest keeps the inspector usable
         without changing what was asked for. -->
    <Splitter
      label="Resize panes"
      side="left"
      value={rowWidth > 0 ? paneWidth(requestedSplitPct) : 0}
      min={rowWidth > 0 ? (rowWidth * SPLIT_MIN_PCT) / 100 : MIN_BUILDS_PANE_PX}
      max={rowWidth > 0 ? (rowWidth * SPLIT_MAX_PCT) / 100 : Infinity}
      rest={MIN_INSPECTOR_PANE_PX}
      initial={(rowWidth * SPLIT_DEFAULT_PCT) / 100}
      onchange={handleSplit}
    />
    {@html seed.bootTag}
    <InspectorPane {selected} {server} {openSections} {copyFeedback} oncopy={handleCopy} ontoggle={handleSectionToggle} />
  </main>
  <footer class="k-statusbar">
    <span id="status-target" class="u-target" title={targetDir}>{targetDir}</span>
    <StatusMessage message={status} onclear={() => (status = null)} />
    <span id="status-url">{server.localUrl}</span>
    <span>Live via server events</span>
    <span id="freshness-indicator" class="u-freshness {freshness.stateClass}" aria-live="polite" title={freshness.reason}><span class={['k-dot', DOT_TONES[freshness.stateClass]]} aria-hidden="true"></span><span id="freshness-text"><span id="freshness-label">{freshness.label}</span></span></span>
  </footer>
</div>
