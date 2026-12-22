<script lang="ts">
  import type { BuildInfo } from '../scanner.ts'
  import {
    EMPTY_STATE_COPY,
    formatBytes,
    nextSelectionIndex,
    rowIdForPath,
    structuralFocusTarget,
  } from './format.ts'

  interface Props {
    builds: readonly BuildInfo[]
    totalCount: number
    selectedPath: string | null
    onselect: (path: string, focusList: boolean) => void
    onlaunch: (path: string) => void
    onclearfilter: () => void
  }

  let {
    builds,
    totalCount,
    selectedPath,
    onselect,
    onlaunch,
    onclearfilter,
  }: Props = $props()

  let listEl = $state<HTMLDivElement | null>(null)
  let emptyEl = $state<HTMLDivElement | null>(null)

  const activeId = $derived(
    selectedPath !== null && builds.some((build) => build.path === selectedPath)
      ? rowIdForPath(selectedPath)
      : null,
  )

  // Never leave focus on a hidden structural state or drop it to body when
  // the visible list or focused empty content changes structurally.
  let lastCount = $state(-1)
  $effect(() => {
    const count = builds.length
    if (count === lastCount) return
    const focusInList = listEl?.contains(document.activeElement) ?? false
    const focusInEmpty = emptyEl?.contains(document.activeElement) ?? false
    const target = structuralFocusTarget(count, focusInList, focusInEmpty)
    lastCount = count
    if (target === 'empty') emptyEl?.focus({ preventScroll: true })
    else if (target === 'list') listEl?.focus({ preventScroll: true })
  })

  function handleRowClick(event: MouseEvent, path: string): void {
    const target = event.target
    if (target instanceof HTMLElement) {
      const anchor = target.closest('a.build-link')
      if (anchor && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        event.preventDefault()
      }
    }
    onselect(path, true)
  }

  function handleListKeydown(event: KeyboardEvent): void {
    if (builds.length === 0) return

    if (event.key === 'Enter' && selectedPath) {
      event.preventDefault()
      onlaunch(selectedPath)
      return
    }

    const currentIndex = builds.findIndex(
      (build) => build.path === selectedPath,
    )
    const rowEl = listEl?.querySelector<HTMLElement>('.build-row')
    const rowHeight = rowEl?.getBoundingClientRect().height || 28
    const pageSize = Math.max(
      1,
      Math.floor((listEl?.clientHeight ?? 0) / rowHeight),
    )
    const nextIndex = nextSelectionIndex(
      builds.length,
      currentIndex,
      event.key,
      pageSize,
    )
    if (nextIndex === null) return
    event.preventDefault()
    const next = builds[nextIndex]
    if (next) onselect(next.path, false)
  }
</script>

<section class="builds-pane" aria-label="Builds">
  <div class="pane-titlebar">Builds</div>
  <div class="pane-columns" aria-hidden="true"><span>Name</span><span>Compression</span><span class="col-size">Size</span></div>
  <div id="build-list" class="build-list" role="listbox" tabindex="0" aria-label="Unity WebGL builds" hidden={builds.length === 0} aria-activedescendant={activeId} bind:this={listEl} onkeydown={handleListKeydown}>{#each builds as build (build.path)}<!-- svelte-ignore a11y_interactive_supports_focus --><!-- svelte-ignore a11y_click_events_have_key_events --><div id={rowIdForPath(build.path)} class={{ 'build-row': true, 'is-selected': build.path === selectedPath }} role="option" aria-selected={build.path === selectedPath} data-path={build.path} onclick={(event) => handleRowClick(event, build.path)} ondblclick={() => onlaunch(build.path)}><a class="build-link" href={build.path} target="_blank" rel="noopener noreferrer" tabindex="-1" title="{build.name} ({build.path})"><span class="build-name">{build.name}</span></a><span class="build-compression">{build.compressionType}</span><span class="build-size">{formatBytes(build.size)}</span></div>{/each}</div>
  <div id="build-empty" class="empty-state" tabindex="-1" hidden={builds.length > 0} bind:this={emptyEl}>{#if builds.length === 0}{#if totalCount === 0}<p>{EMPTY_STATE_COPY.noBuilds}</p><p>{EMPTY_STATE_COPY.noBuildsGuidance}</p>{:else}<p>{EMPTY_STATE_COPY.noMatches}</p><button type="button" class="btn control" data-action="clear-filter" onclick={onclearfilter}>{EMPTY_STATE_COPY.clearFilter}</button>{/if}{/if}</div>
</section>

<style>
  .builds-pane {
    display: flex;
    flex-direction: column;
    flex: 0 0 var(--split-pct, 55%);
    min-width: 220px;
    min-height: 0;
    background: var(--bg-pane);
    /* One track definition shared by the column header and every row. */
    --list-tracks: minmax(0, 1fr) 120px 84px;
  }

  .pane-titlebar {
    display: flex;
    align-items: center;
    min-height: 24px;
    padding: 2px 8px;
    background: var(--bg-titlebar);
    border-bottom: 1px solid var(--border-titlebar);
    color: var(--text-default);
    font-size: 12px;
    font-weight: 600;
    line-height: 20px;
    flex-shrink: 0;
  }

  .pane-columns {
    display: grid;
    grid-template-columns: var(--list-tracks);
    align-items: center;
    gap: 8px;
    min-height: 24px;
    padding: 2px 8px;
    background: var(--bg-toolbar);
    border-bottom: 1px solid var(--border-toolbar);
    color: var(--text-label);
    font-weight: 400;
    font-size: 12px;
    line-height: 18px;
    flex-shrink: 0;
  }

  .pane-columns .col-size {
    text-align: right;
  }

  .build-list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
    padding: 2px 0;
    outline-offset: -2px;
  }

  #build-empty {
    flex: 1;
    min-height: 0;
  }

  /* Author display rules must not defeat the hidden attribute. */
  #build-list[hidden],
  #build-empty[hidden] {
    display: none !important;
  }

  .build-row {
    display: grid;
    grid-template-columns: var(--list-tracks);
    align-items: center;
    gap: 8px;
    height: 24px;
    min-height: 24px;
    padding: 2px 8px;
    cursor: pointer;
    color: var(--text-default);
  }

  .build-row:not(.is-selected):nth-child(even) {
    background: var(--bg-alt-row);
  }

  .build-row:not(.is-selected):nth-child(odd):hover {
    background: var(--row-hover);
  }

  .build-row:not(.is-selected):nth-child(even):hover {
    background: var(--row-hover-alt);
  }

  .build-row.is-selected {
    background: var(--sel-unfocused);
    color: var(--sel-unfocused-text);
  }

  .builds-pane:focus-within .build-row.is-selected {
    background: var(--sel-focused);
    color: var(--sel-focused-text);
  }

  .build-link {
    color: inherit;
    text-decoration: none;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    display: block;
  }

  .build-name {
    font-weight: 400;
  }

  .build-row.is-selected .build-name {
    text-decoration: underline;
    text-decoration-thickness: 1px;
    text-underline-offset: 2px;
  }

  .build-compression,
  .build-size {
    color: inherit;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .build-size {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  @media (max-width: 768px) {
    .builds-pane {
      flex: none;
      width: 100%;
      min-width: 0;
      border-bottom: 1px solid var(--border-window);
      --list-tracks: minmax(0, 1fr) 92px 72px;
    }

    .build-list {
      max-height: 42vh;
    }

    .pane-columns,
    .build-row {
      gap: 6px;
    }
  }
</style>
