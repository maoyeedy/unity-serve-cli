<!-- sync-kit sha256:73a0933a24908b56e8b83e402128997c1438664cf12e6e175ee031c65181edec from unity-farm/design/kit/svelte/Select.svelte; edit there, then sync -->
<script lang="ts">
  import type { Snippet } from "svelte";
  import Menu from "./Menu.svelte";
  import type { MenuItem } from "./menu.ts";

  interface Props {
    label: string;
    /** `checked` is filled in from `value`. */
    options: readonly MenuItem[];
    value: string;
    onchange: (value: string) => void;
    disabled?: boolean;
    /** Why it is disabled, or the whole current text by default. */
    title?: string;
    filter?: string;
    icon?: Snippet;
  }

  let { label, options, value, onchange, disabled = false, title, filter, icon }: Props = $props();

  let button: HTMLButtonElement | undefined = $state();
  let open = $state(false);
  let current = $derived(options.find((option) => option.value === value)?.label ?? "");
  let items = $derived(options.map((option) => ({ ...option, checked: option.value === value })));

  function onkeydown(e: KeyboardEvent): void {
    // Enter and Space click the button themselves.
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    open = true;
  }
</script>

<button
  bind:this={button}
  type="button"
  class="k-select"
  aria-label="{label}: {current}"
  aria-haspopup="menu"
  aria-expanded={open}
  title={title ?? current}
  {disabled}
  onclick={() => (open = !open)}
  {onkeydown}
  >{#if icon}<span class="k-icon" aria-hidden="true">{@render icon()}</span>{/if}<span class="k-select-value">{current}</span><span
    class="k-caret"
    aria-hidden="true"
  ></span></button
>
<Menu
  {open}
  anchor={button}
  {label}
  {items}
  {filter}
  onclose={() => (open = false)}
  onpick={(picked) => {
    if (picked !== value) onchange(picked);
  }}
/>
