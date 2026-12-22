<script lang="ts">
  import BuildsPane from './BuildsPane.svelte'
  import InspectorPane from './InspectorPane.svelte'
  import {
    presentFreshness,
    REFRESH_IDLE_TITLE,
    SPLIT_DEFAULT_PCT,
    SPLIT_MAX_PCT,
    SPLIT_MIN_PCT,
  } from './format.ts'
  import type { SsrAppProps } from './types.ts'

  let {
    builds,
    selectedPath,
    server,
    targetDir,
    bootTag,
  }: SsrAppProps = $props()

  const selected = $derived(
    builds.find((build) => build.path === selectedPath) ?? null,
  )
  const countLabel = $derived(
    `${builds.length} ${builds.length === 1 ? 'build' : 'builds'}`,
  )
  // SSR and the client share the pure derivation so the initial paint and
  // the first client sync always agree: Connecting with is-connecting.
  const initialFreshness = presentFreshness({
    connection: 'connecting',
    refreshing: false,
    buildsFailed: false,
    serverFailed: false,
    updated: false,
  })
</script>

<div class="app-shell">
  <header class="window-tabs"><div class="window-tab is-active"><h1 class="window-tab-title">Build Browser</h1></div></header>
  <header class="toolbar">
    <div class="toolbar-group"><button id="refresh-btn" type="button" class="btn control" title={REFRESH_IDLE_TITLE}>Refresh</button></div>
    <div class="toolbar-controls"><select id="sort-select" class="select control" aria-label="Sort builds"><option value="name" selected>Sort: Name</option><option value="modified">Sort: Modified</option><option value="size">Sort: Size</option></select><input id="search-input" type="search" class="input control" placeholder="Filter builds (Ctrl+F)" aria-label="Filter builds" /></div>
  </header>
  <main class="workspace">
    <BuildsPane {builds} {selectedPath} />
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div id="pane-splitter" class="splitter" role="separator" aria-orientation="vertical" aria-label="Resize panes" aria-valuemin={SPLIT_MIN_PCT} aria-valuemax={SPLIT_MAX_PCT} aria-valuenow={SPLIT_DEFAULT_PCT} tabindex="0"></div>
    {@html bootTag}
    <InspectorPane {selected} {server} />
  </main>
  <footer class="status-bar">
    <div class="status-left"><span id="status-target" class="status-target" title={targetDir}>{targetDir}</span><span id="status-count" class="tabular">{countLabel}</span></div>
    <div class="status-right"><span id="status-url" class="status-url">{server.localUrl}</span><span class="status-cadence">Live via server events</span><span id="freshness-indicator" class="freshness {initialFreshness.stateClass}" aria-live="polite" title={initialFreshness.reason}><span class="freshness-mark" aria-hidden="true"></span><span id="freshness-text"><span id="freshness-label">{initialFreshness.label}</span></span></span></div>
  </footer>
</div>
