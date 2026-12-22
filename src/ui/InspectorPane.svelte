<script lang="ts">
  import type { BuildInfo } from '../scanner.ts'
  import {
    encodingSummary,
    formatBytes,
    formatModifiedAt,
  } from './format.ts'
  import type { ServerInfoPayload } from './types.ts'

  interface Props {
    selected: BuildInfo | null
    server: ServerInfoPayload
  }

  let { selected, server }: Props = $props()
</script>

{#snippet fieldRow(label: string, value: string, tabular = false)}
<div class="field-row"><span class="field-label">{label}</span><span class={tabular ? 'field-value tabular' : 'field-value'}>{value}</span></div>
{/snippet}

<section id="inspector-pane" class="inspector-pane" aria-label="Build inspector">
  {#if selected === null}
    <div class="inspector-header"><div class="inspector-title-group"><h2 class="inspector-title">Inspector</h2></div></div>
    <div class="empty-state"><p>Select a build to inspect its artifacts and headers.</p></div>
  {:else}
    <div class="inspector-header"><div class="inspector-title-group"><h2 class="inspector-title">{selected.name}</h2></div></div>
    {#if selected.warnings.length > 0}
      <div class="helpbox-list">{#each selected.warnings as warning}<div class="helpbox" role="note"><span class="helpbox-icon is-{warning.severity}" aria-hidden="true">{warning.severity === 'warning' ? '!' : 'i'}</span><span>{warning.message}</span></div>{/each}</div>
    {/if}
    <details class="inspector-section" data-section="info" open><summary><span class="foldout-arrow" aria-hidden="true"><svg viewBox="0 0 8 8" width="8" height="8"><polygon points="2,1 7,4 2,7" fill="currentColor"/></svg></span>Build Info</summary><div class="section-body">{@render fieldRow('Name', selected.name)}{@render fieldRow('Path', selected.path)}{@render fieldRow('Compression', selected.compressionType)}{@render fieldRow('Total Size', formatBytes(selected.size), true)}{@render fieldRow('Modified', formatModifiedAt(selected.modifiedAt), true)}{@render fieldRow('Multithreaded', selected.multithreaded ? 'Yes (.mem detected)' : 'No')}</div></details>
    <details class="inspector-section" data-section="artifacts" open><summary><span class="foldout-arrow" aria-hidden="true"><svg viewBox="0 0 8 8" width="8" height="8"><polygon points="2,1 7,4 2,7" fill="currentColor"/></svg></span>Artifacts</summary>
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <div class="section-body" tabindex="0" role="region" aria-label="Artifacts">{#if selected.artifacts.length === 0}<p>No build artifacts found.</p>{:else}<table class="artifact-table"><thead><tr><th>File</th><th>Type</th><th>Encoding</th><th class="num">Size</th></tr></thead><tbody>{#each selected.artifacts as artifact}<tr><td>{artifact.name}</td><td>{artifact.kind}</td><td>{artifact.encoding ?? 'none'}</td><td class="num">{formatBytes(artifact.size)}</td></tr>{/each}</tbody></table>{/if}</div></details>
    <details class="inspector-section" data-section="headers" open><summary><span class="foldout-arrow" aria-hidden="true"><svg viewBox="0 0 8 8" width="8" height="8"><polygon points="2,1 7,4 2,7" fill="currentColor"/></svg></span>Server Headers</summary><div class="section-body">{@render fieldRow('COOP / COEP / CORP', server.enableWasmMultithreading ? 'Enabled (same-origin / require-corp)' : 'Disabled (--no-mt)')}{@render fieldRow('CORS', server.enableCORS ? 'Enabled (*)' : 'Disabled')}{@render fieldRow('Cache-Control', 'public, max-age=0, immutable')}{@render fieldRow('Content-Encoding', encodingSummary(selected))}</div></details>
    <details class="inspector-section" data-section="actions" open><summary><span class="foldout-arrow" aria-hidden="true"><svg viewBox="0 0 8 8" width="8" height="8"><polygon points="2,1 7,4 2,7" fill="currentColor"/></svg></span>Actions</summary><div class="section-body"><div class="action-bar"><a class="btn control btn-primary" href={selected.path} target="_blank" rel="noopener noreferrer" data-action="launch">Launch Build</a><button type="button" class="btn control" data-action="copy-url">Copy URL</button><span id="copy-feedback" class="action-feedback" aria-live="polite"></span></div></div></details>
  {/if}
</section>
