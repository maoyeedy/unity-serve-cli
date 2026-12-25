<script lang="ts">
  import { tick } from 'svelte'
  import type { BuildInfo } from '../scanner.ts'
  import {
    EMPTY_STATE_COPY,
    formatBytes,
    nextSelectionIndex,
    structuralFocusTarget,
  } from './format.ts'
  import Icon from './Icon.svelte'
  import Filter from './kit/Filter.svelte'
  import List from './kit/List.svelte'
  import Select from './kit/Select.svelte'
  import type { SortKey } from './types.ts'

  interface Props {
    builds: readonly BuildInfo[]
    totalCount: number
    selectedPath: string | null
    query: string
    sortBy: SortKey
    onquery: (query: string) => void
    onsort: (sort: string) => void
    onleave: () => void
    onselect: (path: string) => void
    onlaunch: (path: string) => void
    onclearfilter: () => void
  }

  let {
    builds,
    totalCount,
    selectedPath,
    query,
    sortBy,
    onquery,
    onsort,
    onleave,
    onselect,
    onlaunch,
    onclearfilter,
  }: Props = $props()

  const SORT_OPTIONS = [
    { value: 'name', label: 'Sort: Name' },
    { value: 'modified', label: 'Sort: Modified' },
    { value: 'size', label: 'Sort: Size' },
  ]

  let listEl = $state<HTMLDivElement | null>(null)
  let emptyEl = $state<HTMLDivElement | null>(null)

  const nodes = $derived(
    builds.map((build) => ({ id: build.path, name: build.name, build })),
  )

  // Never leave focus on a hidden structural state or drop it to body when
  // the visible list or focused empty content changes structurally.
  // Read the focus before the DOM changes (hiding its element drops it), move
  // it once the new content is shown.
  let lastCount = -1
  $effect.pre(() => {
    const count = builds.length
    if (count === lastCount) return
    lastCount = count
    const focusInList = listEl?.contains(document.activeElement) ?? false
    const focusInEmpty = emptyEl?.contains(document.activeElement) ?? false
    const target = structuralFocusTarget(count, focusInList, focusInEmpty)
    if (target === null) return
    void tick().then(() => {
      if (target === 'empty') emptyEl?.focus({ preventScroll: true })
      else onleave()
    })
  })

  // A plain click selects; with a modifier the link opens as links do.
  function handleLinkClick(event: MouseEvent): void {
    if (!event.ctrlKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault()
    }
  }

  // The keys the list does not use itself.
  function handleListKeydown(event: KeyboardEvent): void {
    if (event.key !== 'PageUp' && event.key !== 'PageDown') return
    const rowEl = listEl?.querySelector<HTMLElement>('.k-row')
    const rowHeight = rowEl?.getBoundingClientRect().height || 25
    const nextIndex = nextSelectionIndex(
      builds.length,
      builds.findIndex((build) => build.path === selectedPath),
      event.key,
      Math.floor((listEl?.clientHeight ?? 0) / rowHeight),
    )
    if (nextIndex === null) return
    event.preventDefault()
    const next = builds[nextIndex]
    if (next) onselect(next.path)
  }
</script>

<section class="k-pane u-pane-left" aria-label="Builds">
  <div class="k-panebar"><h2 class="k-title">Builds</h2></div>
  <div class="k-toolbar u-tools">
    <Filter value={query} onchange={onquery} placeholder="Filter builds (Ctrl+F)" main {onleave} ondown={onleave} />
    <span class="u-sort"><Select label="Sort builds" options={SORT_OPTIONS} value={sortBy} onchange={onsort} /></span>
  </div>
  <div class="k-colhead u-cols" aria-hidden="true"><span class="k-label">Name</span><span class="k-label">Compression</span><span class="k-label u-end">Size</span></div>
  <div id="build-list" class="k-scroll" hidden={builds.length === 0} bind:this={listEl}>
    <List label="Unity WebGL builds" {nodes} selected={selectedPath === null ? [] : [selectedPath]} onselect={(_, cursor) => onselect(cursor)} onactivate={onlaunch} rowClass={() => 'u-cols'} onkeydown={handleListKeydown}>
      {#snippet row({ build })}
        <span class="u-name"><Icon name="cube" /><a class="k-row-name u-link u-cell" href={build.path} target="_blank" rel="noopener noreferrer" tabindex="-1" title="{build.name} ({build.path})" onclick={handleLinkClick} ondblclick={() => onlaunch(build.path)}><span class="build-name">{build.name}</span></a></span>
        <span class="k-note u-cell" title={build.compressionType}>{build.compressionType}</span>
        <span class="k-row-meta">{formatBytes(build.size)}</span>
      {/snippet}
    </List>
  </div>
  <div id="build-empty" class="k-scroll" tabindex="-1" hidden={builds.length > 0} bind:this={emptyEl}>
    {#if builds.length === 0}
      <div class="k-empty">
        {#if totalCount === 0}
          <Icon name="folder-fill" />
          <p class="k-title u-wrap">{EMPTY_STATE_COPY.noBuilds}</p>
          <p class="k-note">{EMPTY_STATE_COPY.noBuildsGuidance}</p>
        {:else}
          <Icon name="magnifying-glass" />
          <p class="k-title u-wrap">{EMPTY_STATE_COPY.noMatches}</p>
          <div class="k-actions"><button type="button" class="k-btn is-primary" data-action="clear-filter" onclick={onclearfilter}>{EMPTY_STATE_COPY.clearFilter}</button></div>
        {/if}
      </div>
    {/if}
  </div>
</section>
