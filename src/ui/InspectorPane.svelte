<script lang="ts">
  import type { BuildInfo } from '../scanner.ts'
  import {
    encodingSummary,
    foldoutKeyAction,
    formatBytes,
    formatModifiedAt,
  } from './format.ts'
  import type { ServerInfoPayload } from './types.ts'

  interface Props {
    selected: BuildInfo | null
    server: ServerInfoPayload
    openSections: Record<string, boolean>
    copyFeedback: { text: string; state: 'ok' | 'error' } | null
    oncopy: () => void
    ontoggle: (id: string, open: boolean) => void
  }

  let {
    selected,
    server,
    openSections,
    copyFeedback,
    oncopy,
    ontoggle,
  }: Props = $props()

  function handleFoldoutKey(event: KeyboardEvent): void {
    // ArrowRight opens a closed section and ArrowLeft closes an open one;
    // every other key (including native Enter/Space) is left untouched. The
    // details element owns its open state after creation (like the old
    // createSection); setting .open fires toggle, which syncs openSections.
    const summary = event.currentTarget as HTMLElement | null
    const details = summary?.parentElement
    if (!(details instanceof HTMLDetailsElement)) return
    const nextOpen = foldoutKeyAction(event.key, details.open)
    if (nextOpen === null) return
    event.preventDefault()
    details.open = nextOpen
  }

  function sectionOpen(id: string): boolean {
    return openSections[id] ?? true
  }

  function handleToggle(event: Event, id: string): void {
    ontoggle(id, (event.currentTarget as HTMLDetailsElement).open)
  }

  /**
   * One-time mount sync from openSections. After creation the details element
   * owns its open state, so re-renders never rewrite the attribute (a reactive
   * open={...} binding raced the browser's async toggle event and reopened
   * sections on unrelated updates). The static `open` attribute keeps the SSR
   * markup identical to the old string builder; this action corrects it from
   * state when a block is recreated.
   */
  function syncSectionOpen(node: Element): void {
    const details = node as HTMLDetailsElement
    details.open = sectionOpen(details.dataset.section ?? '')
  }
</script>

{#snippet fieldRow(label: string, value: string, tabular = false)}
<div class="field-row"><span class="field-label">{label}</span><span class={tabular ? 'field-value tabular' : 'field-value'}>{value}</span></div>
{/snippet}

{#snippet foldoutArrow()}
<span class="foldout-arrow" aria-hidden="true"><svg viewBox="0 0 8 8" width="8" height="8"><polygon points="2,1 7,4 2,7" fill="currentColor"/></svg></span>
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
    <details class="inspector-section" data-section="info" open {@attach syncSectionOpen} ontoggle={(event) => handleToggle(event, 'info')}><summary onkeydown={handleFoldoutKey}>{@render foldoutArrow()}Build Info</summary><div class="section-body">{@render fieldRow('Name', selected.name)}{@render fieldRow('Path', selected.path)}{@render fieldRow('Compression', selected.compressionType)}{@render fieldRow('Total Size', formatBytes(selected.size), true)}{@render fieldRow('Modified', formatModifiedAt(selected.modifiedAt), true)}{@render fieldRow('Multithreaded', selected.multithreaded ? 'Yes (.mem detected)' : 'No')}</div></details>
    <details class="inspector-section" data-section="artifacts" open {@attach syncSectionOpen} ontoggle={(event) => handleToggle(event, 'artifacts')}><summary onkeydown={handleFoldoutKey}>{@render foldoutArrow()}Artifacts</summary>
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <div class="section-body" tabindex="0" role="region" aria-label="Artifacts">{#if selected.artifacts.length === 0}<p>No build artifacts found.</p>{:else}<table class="artifact-table"><thead><tr><th>File</th><th>Type</th><th>Encoding</th><th class="num">Size</th></tr></thead><tbody>{#each selected.artifacts as artifact}<tr><td>{artifact.name}</td><td>{artifact.kind}</td><td>{artifact.encoding ?? 'none'}</td><td class="num">{formatBytes(artifact.size)}</td></tr>{/each}</tbody></table>{/if}</div></details>
    <details class="inspector-section" data-section="headers" open {@attach syncSectionOpen} ontoggle={(event) => handleToggle(event, 'headers')}><summary onkeydown={handleFoldoutKey}>{@render foldoutArrow()}Server Headers</summary><div class="section-body">{@render fieldRow('COOP / COEP / CORP', server.enableWasmMultithreading ? 'Enabled (same-origin / require-corp)' : 'Disabled (--no-mt)')}{@render fieldRow('CORS', server.enableCORS ? 'Enabled (*)' : 'Disabled')}{@render fieldRow('Cache-Control', 'public, max-age=0, immutable')}{@render fieldRow('Content-Encoding', encodingSummary(selected))}</div></details>
    <details class="inspector-section" data-section="actions" open {@attach syncSectionOpen} ontoggle={(event) => handleToggle(event, 'actions')}><summary onkeydown={handleFoldoutKey}>{@render foldoutArrow()}Actions</summary><div class="section-body"><div class="action-bar"><a class="btn control btn-primary" href={selected.path} target="_blank" rel="noopener noreferrer" data-action="launch">Launch Build</a><button type="button" class="btn control" data-action="copy-url" onclick={oncopy}>Copy URL</button><span id="copy-feedback" class="action-feedback" aria-live="polite" data-state={copyFeedback?.state}>{copyFeedback?.text ?? ''}</span></div></div></details>
  {/if}
</section>
