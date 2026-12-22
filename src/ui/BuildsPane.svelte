<script lang="ts">
  import type { BuildInfo } from '../scanner.ts'
  import { EMPTY_STATE_COPY, formatBytes, rowIdForPath } from './format.ts'

  interface Props {
    builds: readonly BuildInfo[]
    selectedPath: string | null
  }

  let { builds, selectedPath }: Props = $props()

  const activeId = $derived(
    selectedPath !== null && builds.some((build) => build.path === selectedPath)
      ? rowIdForPath(selectedPath)
      : null,
  )
</script>

<section class="builds-pane" aria-label="Builds">
  <div class="pane-titlebar">Builds</div>
  <div class="pane-columns" aria-hidden="true"><span>Name</span><span>Compression</span><span class="col-size">Size</span></div>
  <div id="build-list" class="build-list" role="listbox" tabindex="0" aria-label="Unity WebGL builds" hidden={builds.length === 0} aria-activedescendant={activeId}>{#each builds as build (build.path)}<div id={rowIdForPath(build.path)} class={{ 'build-row': true, 'is-selected': build.path === selectedPath }} role="option" aria-selected={build.path === selectedPath} data-path={build.path}><a class="build-link" href={build.path} target="_blank" rel="noopener noreferrer" tabindex="-1" title="{build.name} ({build.path})"><span class="build-name">{build.name}</span></a><span class="build-compression">{build.compressionType}</span><span class="build-size">{formatBytes(build.size)}</span></div>{/each}</div>
  <div id="build-empty" class="empty-state" tabindex="-1" hidden={builds.length > 0}>{#if builds.length === 0}<p>{EMPTY_STATE_COPY.noBuilds}</p><p>{EMPTY_STATE_COPY.noBuildsGuidance}</p>{/if}</div>
</section>
