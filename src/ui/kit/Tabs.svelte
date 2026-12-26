<!-- sync-kit sha256:8f9b36c82d6f11d85b25b667d6f393d9df9bce2f48d9e4e483baed1dc3fdc2e0 from unity-farm/design/kit/svelte/Tabs.svelte; edit there, then sync -->
<script lang="ts">
  import { stepIndex } from "./keys.ts";
  import { type Tab, tabId } from "./tabs.ts";

  interface Props {
    /** Prefix of the tab and panel ids; see panelProps. */
    name: string;
    label: string;
    tabs: readonly Tab[];
    selected: string;
    onselect: (id: string) => void;
  }

  let { name, label, tabs, selected, onselect }: Props = $props();

  let strip: HTMLDivElement | undefined = $state();
  // The selected tab is the one Tab stop; the first one when nothing matches.
  let stop = $derived(Math.max(0, tabs.findIndex((tab) => tab.id === selected)));

  function onkeydown(e: KeyboardEvent, index: number): void {
    // Tabs run left to right, so Left and Right are the previous and next step.
    const key = { ArrowLeft: "ArrowUp", ArrowRight: "ArrowDown", Home: "Home", End: "End" }[e.key];
    if (!key) return;
    e.preventDefault();
    const next = stepIndex(tabs.length, index, key, true);
    const tab = next === null ? undefined : tabs[next];
    if (!tab) return;
    strip?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next as number]?.focus();
    onselect(tab.id);
  }
</script>

<div bind:this={strip} class="k-tabs" role="tablist" aria-label={label}>
  {#each tabs as tab, index (tab.id)}
    <button
      type="button"
      class="k-tab"
      role="tab"
      id={tabId(name, tab.id)}
      aria-controls="{name}-panel-{tab.id}"
      aria-selected={tab.id === selected}
      tabindex={index === stop ? 0 : -1}
      onclick={() => onselect(tab.id)}
      onkeydown={(e) => onkeydown(e, index)}
      >{tab.label}{#if tab.count}<span class={["k-count", tab.severity && `is-${tab.severity}`]}>{tab.count}</span>{/if}</button
    >
  {/each}
</div>
