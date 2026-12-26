<!-- sync-kit sha256:49a2168a24e73edbcf24479bdd29dfdc2c20d24b049171efa418a145c8c1c006 from unity-farm/design/kit/svelte/Menu.svelte; edit there, then sync -->
<script lang="ts">
  import { tick } from "svelte";
  import Filter from "./Filter.svelte";
  import { placePopup } from "./geometry.ts";
  import { addTyped, isLetter, stepIndex, type Typed, typeAhead } from "./keys.ts";
  import type { MenuItem } from "./menu.ts";

  interface Props {
    open: boolean;
    /** The button that opened it: placement and the focus on closing. */
    anchor: HTMLElement | null | undefined;
    label: string;
    items: readonly MenuItem[];
    onpick: (value: string) => void;
    onclose: () => void;
    /** Placeholder of the filter a long menu starts with. */
    filter?: string;
  }

  let { open, anchor, label, items, onpick, onclose, filter }: Props = $props();

  let box: HTMLDivElement | undefined = $state();
  let query = $state("");
  let typed: Typed = { text: "", at: 0 };
  let shown = $derived(items.filter((item) => item.label.toLowerCase().includes(query.toLowerCase())));

  const buttons = (): HTMLButtonElement[] => [...(box?.querySelectorAll<HTMLButtonElement>(".k-menu-item") ?? [])];

  function close(): void {
    query = "";
    anchor?.focus();
    onclose();
  }

  function pick(value: string): void {
    close();
    onpick(value);
  }

  function place(): void {
    if (!box || !anchor) return;
    box.style.maxHeight = "";
    const at = placePopup(
      anchor.getBoundingClientRect(),
      { width: box.offsetWidth, height: box.offsetHeight },
      { width: document.documentElement.clientWidth, height: window.innerHeight },
    );
    box.style.left = `${at.left}px`;
    box.style.top = `${at.top}px`;
    box.style.maxHeight = `${at.maxHeight}px`;
  }

  function focusStart(): void {
    const field = box?.querySelector("input");
    if (field) return field.focus();
    const list = buttons();
    const current = list.find((button) => button.getAttribute("aria-checked") === "true" && !button.disabled);
    (current ?? list.find((button) => !button.disabled) ?? box)?.focus();
  }

  $effect(() => {
    if (!open || !box) return;
    // The top layer keeps it above a modal dialog and free of clipping ancestors.
    box.showPopover();
    void tick().then(() => {
      place();
      focusStart();
    });
    const outside = (e: PointerEvent): void => {
      const target = e.target as Node;
      if (box?.contains(target) || anchor?.contains(target)) return;
      query = "";
      onclose();
      // The click may land on something that takes the focus; if not, it goes back.
      setTimeout(() => {
        if (document.activeElement === document.body || document.activeElement === null) anchor?.focus();
      });
    };
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", close);
    };
  });

  // Filtering changes the height, which moves a menu that opened upwards.
  $effect(() => {
    if (open && shown.length >= 0) place();
  });

  function onkeydown(e: KeyboardEvent): void {
    if (e.key === "Escape" || e.key === "Tab") {
      // preventDefault also keeps an enclosing dialog open.
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    const list = buttons();
    const at = list.indexOf(e.target as HTMLButtonElement);
    const inField = (e.target as Element).tagName === "INPUT";
    if (inField && e.key === "Enter") {
      e.preventDefault();
      const first = shown.find((item) => !item.disabled);
      if (first) pick(first.value);
      return;
    }
    if (inField && (e.key === "Home" || e.key === "End")) return;
    const disabled = (index: number): boolean => list[index]?.disabled ?? true;
    let next = stepIndex(list.length, at, e.key, true, disabled);
    if (next === null && !inField && isLetter(e)) {
      typed = addTyped(typed, e.key, Date.now());
      next = typeAhead(shown.map((item) => item.label), at, typed.text, disabled);
    }
    if (next === null || next < 0) return;
    e.preventDefault();
    e.stopPropagation();
    list[next]?.focus();
  }
</script>

{#snippet entries()}
  {#each shown as item (item.value)}
    {#if item.separated}<div class="k-menu-sep" role="separator"></div>{/if}
    <button
      type="button"
      class="k-menu-item"
      role={item.checked === undefined ? "menuitem" : "menuitemradio"}
      aria-checked={item.checked}
      tabindex="-1"
      title={item.title}
      disabled={item.disabled}
      onclick={() => pick(item.value)}
      >{item.label}{#if item.meta}<span class="k-meta">{item.meta}</span>{/if}</button
    >
  {/each}
{/snippet}

{#if open}
  <!-- The empty title keeps the tooltip of the field around it from covering the entries. -->
  <!-- svelte-ignore a11y_no_static_element_interactions, a11y_no_noninteractive_tabindex -->
  <div
    bind:this={box}
    class="k-menu k-scroll"
    popover="manual"
    role={filter === undefined ? "menu" : undefined}
    aria-label={filter === undefined ? label : undefined}
    tabindex="-1"
    title=""
    style="inset: auto; margin: 0; color: inherit"
    {onkeydown}
  >
    {#if filter === undefined}
      {@render entries()}
    {:else}
      <Filter value={query} onchange={(value) => (query = value)} placeholder={filter} onleave={close} />
      <div role="menu" aria-label={label}>{@render entries()}</div>
    {/if}
  </div>
{/if}
