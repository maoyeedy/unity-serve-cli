<script lang="ts">
  import type { Snippet } from 'svelte'
  import type { BuildInfo } from '../scanner.ts'
  import {
    buildLabel,
    encodingSummary,
    foldoutKeyAction,
    formatBytes,
    formatModifiedAt,
  } from './format.ts'
  import Icon from './Icon.svelte'
  import { cutText } from './kit/cutText.ts'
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

  const title = $derived(selected === null ? '' : buildLabel(selected))
  const cutTitle = $derived(cutText(title))

  // ArrowRight opens a closed section and ArrowLeft closes an open one;
  // every other key (including native Enter/Space) is left untouched.
  function handleSectionKey(event: KeyboardEvent, id: string): void {
    const next = foldoutKeyAction(event.key, sectionOpen(id))
    if (next === null) return
    event.preventDefault()
    ontoggle(id, next)
  }

  function sectionOpen(id: string): boolean {
    return openSections[id] ?? true
  }

  const notes = $derived(selected?.warnings ?? [])
  const hasFault = $derived(notes.some((note) => note.severity === 'warning'))
  const noteLabel = $derived(
    notes.length === 0 ? '' : notes.length === 1 ? '1 note at the end of this pane' : `${notes.length} notes at the end of this pane`,
  )
</script>

{#snippet fieldRow(label: string, value: string, tabular = false)}
<div class="k-prop"><span class="k-prop-label">{label}</span><span class="k-prop-field"><span class={['k-prop-value', tabular && 'k-num']}>{value}</span></span></div>
{/snippet}

{#snippet section(id: string, title: string, body: Snippet<[BuildInfo]>, build: BuildInfo)}
<section class="k-section" data-section={id}>
  <div class="k-section-head"><button type="button" class="k-section-toggle" aria-expanded={sectionOpen(id)} aria-controls="section-{id}" onclick={() => ontoggle(id, !sectionOpen(id))} onkeydown={(event) => handleSectionKey(event, id)}><span class="k-caret" aria-hidden="true"></span>{title}</button></div>
  <div class="k-section-body" id="section-{id}">{@render body(build)}</div>
</section>
{/snippet}

{#snippet info(build: BuildInfo)}
{@render fieldRow('Name', build.name)}{@render fieldRow('Path', build.path)}{@render fieldRow('Compression', build.compressionType)}{@render fieldRow('Total Size', formatBytes(build.size), true)}{@render fieldRow('Modified', formatModifiedAt(build.modifiedAt), true)}{@render fieldRow('Multithreaded', build.multithreaded ? 'Yes' : 'Not detected')}
{/snippet}

{#snippet artifacts(build: BuildInfo)}
<div role="region" aria-label="Artifacts">
  {#if build.artifacts.length === 0}
    <p class="k-note">No build artifacts found.</p>
  {:else}
    <table class="k-table"><thead><tr><th>File</th><th class="u-art-type">Type</th><th class="u-art-enc">Encoding</th><th class="u-art-size is-num">Size</th></tr></thead><tbody>{#each build.artifacts as artifact}<tr><td class="u-art-file">{artifact.name}</td><td>{artifact.kind}</td><td>{artifact.encoding ?? 'none'}</td><td class="is-num">{formatBytes(artifact.size)}</td></tr>{/each}</tbody></table>
  {/if}
</div>
{/snippet}

{#snippet headers(build: BuildInfo)}
{@render fieldRow('COOP / COEP / CORP', server.enableWasmMultithreading ? 'Enabled (same-origin / require-corp)' : 'Disabled (--no-mt)')}{@render fieldRow('CORS', server.enableCORS ? 'Enabled (*)' : 'Disabled')}{@render fieldRow('Cache-Control', 'public, max-age=0, immutable')}{@render fieldRow('Content-Encoding', encodingSummary(build))}
{/snippet}

{#snippet actions(build: BuildInfo)}
<div class="u-actions"><a class="k-btn is-primary" href={build.path} target="_blank" rel="noopener noreferrer" data-action="launch">Launch Build</a><button type="button" class="k-btn" data-action="copy-url" onclick={oncopy}>Copy URL</button><span id="copy-feedback" class="k-note u-feedback" aria-live="polite" data-state={copyFeedback?.state}>{copyFeedback?.text ?? ''}</span></div>
{/snippet}

<section id="inspector-pane" class="k-pane u-pane-right" aria-label="Build inspector">
  <div class="k-panebar">
    <Icon name="package" />
    {#if selected === null}
      <h2 class="k-title">Inspector</h2>
    {:else}
      <h2 class="k-title u-grow u-cell" {@attach cutTitle}>{title}</h2>
      <!-- Always there, so that a warning coming or going moves nothing. The
           text is at the end of the pane, which can be out of sight. -->
      <span class={['k-icon', hasFault ? 'is-warn' : 'is-info']}>{#if noteLabel}<span class="k-icon" role="img" aria-label={noteLabel} title={noteLabel}><Icon name={hasFault ? 'warning' : 'info'} /></span>{/if}</span>
    {/if}
  </div>
  <div class="k-scroll">
    {#if selected === null}
      <div class="k-empty"><Icon name="package" /><p class="k-note">Select a build to inspect its artifacts and headers.</p></div>
    {:else}
      <!-- A rebuild can add a file row or a warning. Actions comes before the
           files and warnings come last, so neither moves Launch Build. -->
      <div class="k-stack">
        {@render section('info', 'Build Info', info, selected)}
        {@render section('actions', 'Actions', actions, selected)}
        {@render section('artifacts', 'Artifacts', artifacts, selected)}
        <div class="u-headers">{@render section('headers', 'Server Headers', headers, selected)}</div>
        {#each selected.warnings as warning}
          <div class={['k-callout', warning.severity === 'warning' ? 'is-warn' : 'is-info']} role="note"><Icon name={warning.severity === 'warning' ? 'warning' : 'info'} /><span>{warning.message}</span></div>
        {/each}
      </div>
    {/if}
  </div>
</section>
