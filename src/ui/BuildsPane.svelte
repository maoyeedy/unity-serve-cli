<script lang="ts">
  import { tick } from 'svelte'
  import type { Attachment } from 'svelte/attachments'
  import type { BuildInfo } from '../scanner.ts'
  import {
    buildLabel,
    compressionShort,
    EMPTY_STATE_COPY,
    exampleCommand,
    formatBytes,
    formatModifiedAt,
    nextSelectionIndex,
    sortWords,
    structuralFocusTarget,
  } from './format.ts'
  import Icon from './Icon.svelte'
  import { cutText } from './kit/cutText.ts'
  import Filter from './kit/Filter.svelte'
  import List from './kit/List.svelte'
  import type { SortKey, SortState } from './types.ts'

  interface Props {
    builds: readonly BuildInfo[]
    totalCount: number
    selectedPath: string | null
    query: string
    sort: SortState
    totals: string
    targetDir: string
    version: string
    refreshing: boolean
    onquery: (query: string) => void
    onsort: (key: SortKey) => void
    onleave: () => void
    onselect: (path: string) => void
    onlaunch: (path: string) => void
    onclearfilter: () => void
    onrefresh: () => void
    oncopytext: (text: string) => Promise<boolean>
  }

  let {
    builds,
    totalCount,
    selectedPath,
    query,
    sort,
    totals,
    targetDir,
    version,
    refreshing,
    onquery,
    onsort,
    onleave,
    onselect,
    onlaunch,
    onclearfilter,
    onrefresh,
    oncopytext,
  }: Props = $props()

  // A name wraps to at most two lines by CSS alone; the script only shortens one
  // that needs more, inside the same two lines. A shorter name fits on one line
  // at any pane width; the others' rows are marked as varying in height.
  const ONE_LINE_NAME = 10

  // One attachment per name: a live update hands every row a new node, and a
  // new attachment would measure the unchanged name again.
  const cuts = new Map<string, Attachment<HTMLElement>>()

  function cutName(name: string): Attachment<HTMLElement> {
    let cut = cuts.get(name)
    if (cut === undefined) {
      cuts.set(name, (cut = cutText(name, 'middle', 2)))
    }
    return cut
  }

  const COPY_LABEL = 'Copy Example'
  let copyLabel = $state(COPY_LABEL)
  let copyTimer: ReturnType<typeof setTimeout> | null = null

  function copyExample(): void {
    void oncopytext(exampleCommand(version)).then((ok) => {
      copyLabel = ok ? 'Copied' : 'Copy failed'
      if (copyTimer !== null) clearTimeout(copyTimer)
      copyTimer = setTimeout(() => (copyLabel = COPY_LABEL), 2000)
    })
  }

  const ariaSort = (key: SortKey) => {
    if (sort.key !== key) return 'none'
    return sort.dir === 'asc' ? 'ascending' : 'descending'
  }

  let listEl = $state<HTMLDivElement | null>(null)
  let emptyEl = $state<HTMLDivElement | null>(null)

  const nodes = $derived(
    builds.map((build) => ({
      id: build.path,
      name: buildLabel(build),
      build,
    })),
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

{#snippet sortHead(key: SortKey, long: string, short = long)}
<span role="columnheader" class={['u-col', `u-col-${key}`]} aria-sort={ariaSort(key)}><button type="button" class="k-sort" aria-label={long} onclick={() => onsort(key)}>{#if key === 'size'}<span class="k-caret" aria-hidden="true"></span>{/if}{#if short === long}{long}{:else}<span class="k-wide">{long}</span><span class="k-narrow">{short}</span>{/if}{#if key !== 'size'}<span class="k-caret" aria-hidden="true"></span>{/if}</button></span>
{/snippet}

<section class="k-pane u-pane-left" aria-label="Builds">
  <div class="k-panebar"><h2 class="k-title">Builds</h2><span class="k-note u-sorted u-by-{sort.key}">{sortWords(sort)}</span><span class="k-meta k-narrow u-total" title="Builds on disk and total size">{totals}</span></div>
  <div class="k-toolbar">
    <Filter value={query} onchange={onquery} placeholder="Filter builds (Ctrl+F)" main {onleave} ondown={onleave} />
  </div>
  <div class="k-colhead u-cols" role="row">
    {@render sortHead('name', 'Name')}
    {@render sortHead('compression', 'Compression', 'Format')}
    {@render sortHead('modified', 'Modified')}
    {@render sortHead('size', 'Size')}
    <span></span>
  </div>
  <div id="build-list" class="k-scroll" hidden={builds.length === 0} bind:this={listEl}>
    <List label="Unity WebGL builds" {nodes} selected={selectedPath === null ? [] : [selectedPath]} onselect={(_, cursor) => onselect(cursor)} onactivate={onlaunch} rowClass={(node) => (node.name.length > ONE_LINE_NAME ? 'u-cols is-tall' : 'u-cols')} onkeydown={handleListKeydown}>
      {#snippet row({ build, name })}
        <span class="u-build-name"><Icon name="cube" tone="u-cube" /><a class="k-row-name u-link u-name-text" href={build.path} target="_blank" rel="noopener noreferrer" tabindex="-1" onclick={handleLinkClick} ondblclick={() => onlaunch(build.path)}><span title={name} class="build-name" {@attach cutName(name)}>{name}</span></a><span class={['k-tag', !build.multithreaded && 'u-no-tag']} title="Multithreaded build (its worker file or loader shows it uses threads)"><span class="u-mt-long">Multithreaded</span><span class="u-mt-short">MT</span></span>{@render fault(build)}</span>
        <span class="k-note u-cell u-build-compression" title={build.compressionType}><span class="k-wide">{build.compressionType}</span><span class="k-narrow">{compressionShort(build.compressionType)}</span></span>
        <span class="k-note k-num u-cell u-build-modified">{formatModifiedAt(build.modifiedAt)}</span>
        <span class="k-row-meta">{formatBytes(build.size)}</span>
        <a class="k-btn is-ghost is-icon u-row-launch" href={build.path} target="_blank" rel="noopener noreferrer" tabindex="-1" aria-label="Launch {name}" title="Launch {name}"><Icon name="play" /></a>
      {/snippet}
    </List>
  </div>
  <div id="build-empty" class="k-scroll" tabindex="-1" hidden={builds.length > 0} bind:this={emptyEl}>
    {#if builds.length === 0}
      <div class="k-empty">
        {#if totalCount === 0}
          <Icon name="folder-fill" />
          <p class="k-title u-wrap">{EMPTY_STATE_COPY.noBuilds(targetDir)}</p>
          <p class="k-note">{EMPTY_STATE_COPY.noBuildsGuidance}</p>
          <div class="k-actions"><button type="button" class="k-btn is-primary" data-action="refresh" aria-disabled={refreshing ? 'true' : undefined} onclick={onrefresh}>Refresh</button></div>
          <p class="k-note">{EMPTY_STATE_COPY.elsewhere}</p>
          <div class="u-command"><code class="k-well u-command-text">{exampleCommand(version)}</code><button type="button" class="k-btn u-steady" data-action="copy-example" data-widest={COPY_LABEL} onclick={copyExample}>{copyLabel}</button></div>
        {:else}
          <Icon name="magnifying-glass" />
          <p class="k-title u-wrap">{EMPTY_STATE_COPY.noMatches(query.trim())}</p>
          <div class="k-actions"><button type="button" class="k-btn is-primary" data-action="clear-filter" onclick={onclearfilter}>{EMPTY_STATE_COPY.clearFilter}</button></div>
        {/if}
      </div>
    {/if}
  </div>
</section>

{#snippet fault(build: BuildInfo)}
{const off = $derived(build.warnings.find((warning) => warning.code === 'mt-disabled'))}
<span class="k-icon is-err u-row-fault" title={off?.message} role={off ? 'img' : undefined} aria-label={off?.message}>{#if off}<Icon name="x-circle" />{/if}</span>
{/snippet}
