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
