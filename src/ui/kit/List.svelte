<!-- sync-kit sha256:daeac8015ed78899dae80c730a8d67bf5ce9eed1e97cea1abb867dc2100f0c83 from unity-farm/design/kit/svelte/List.svelte; edit there, then sync -->
<script lang="ts" generics="T extends ListNode">
  import { flushSync, type Snippet, tick, untrack } from "svelte";
  import { addTyped, isLetter, stepIndex, type Typed, typeAhead } from "./keys.ts";
  import { type ListNode, type Row, sideways, visibleRows } from "./rows.ts";
  import { select, tickTargets } from "./selection.ts";

  interface Props {
    label: string;
    nodes: readonly T[];
    /** role="tree" with carets and depth; a flat listbox without it. */
    tree?: boolean;
    multi?: boolean;
    selected: readonly string[];
    onselect: (ids: string[], cursor: string) => void;
    /** Folders that are closed; all others are open. */
    closed?: ReadonlySet<string>;
    ontoggle?: (id: string) => void;
    /** Gives every row a checkbox. */
    ticked?: (node: T) => boolean | "mixed";
    ontick?: (ids: readonly string[]) => void;
    /** Enter and double click. A folder toggles without it. */
    onactivate?: (id: string) => void;
    /** is-off, is-tall, is-droptarget and the tool's own classes. */
    rowClass?: (node: T) => string | undefined;
    /** Icon, k-row-name, tags and k-row-meta. */
    row: Snippet<[T, Row<T>]>;
    /** Keys the list does not use, such as Delete. */
    onkeydown?: (e: KeyboardEvent) => void;
  }

  let {
    label,
    nodes,
    tree = false,
    multi = false,
    selected,
    onselect,
    closed = new Set<string>(),
    ontoggle,
    ticked,
    ontick,
    onactivate,
    rowClass,
    row,
    onkeydown,
  }: Props = $props();

  let list: HTMLDivElement | undefined = $state();
  let rows = $derived(visibleRows(nodes, tree ? closed : new Set<string>()));
  let order = $derived(rows.map((item) => item.node.id));
  let chosen = $derived(new Set(selected));
  // A long list appears a chunk per frame, so the first screen never waits for the last row.
  const chunk = 300;
  let limit = $state(chunk);
  let visible = $derived(rows.length > limit ? rows.slice(0, limit) : rows);
  // Far-off rows of a long list are not laid out or painted.
  let skip = $derived(rows.length > 200 ? "content-visibility: auto; contain-intrinsic-size: auto 17px" : "");

  const uid = $props.id();
  // Encoded: an id reference cannot hold the spaces a path may have.
  const rowId = (id: string): string => `${uid}-${encodeURIComponent(id)}`;

  let cursor: string | null = $state(null);
  let anchor: string | null = null;
  // What the list itself last selected, to tell it from a selection the app made.
  let emitted: readonly string[] | null = null;
  // The focus stays on the list, so this names the cursor row to a screen reader, once the row exists.
  let active = $derived.by(() => {
    const index = cursor === null ? -1 : order.indexOf(cursor);
    return cursor !== null && index >= 0 && index < limit ? rowId(cursor) : undefined;
  });
  let typed: Typed = { text: "", at: 0 };

  // A selection made by the app takes the cursor with it and scrolls to it.
  $effect.pre(() => {
    const ids = [...selected];
    untrack(() => {
      if (emitted && emitted.length === ids.length && emitted.every((id, i) => id === ids[i])) return;
      emitted = null;
      if (cursor === null || !chosen.has(cursor)) {
        const first = ids[0];
        if (first === undefined) return;
        cursor = anchor = first;
      }
      follow(cursor);
    });
  });

  // The row may not be filled in yet.
  function follow(id: string): void {
    const index = order.indexOf(id);
    if (index < 0) return;
    if (index >= limit) limit = index + chunk;
    void tick().then(() => reveal(index));
  }

  $effect(() => {
    // A shorter list, after a filter, grows chunk by chunk again when the filter goes.
    if (limit > rows.length) limit = Math.max(chunk, rows.length);
    if (limit >= rows.length) return;
    const frame = requestAnimationFrame(() => (limit += chunk));
    return () => cancelAnimationFrame(frame);
  });

  export function focus(): void {
    list?.focus();
  }

  function reveal(index: number): void {
    list?.children[index]?.scrollIntoView({ block: "nearest" });
  }

  function go(index: number, mods: { toggle: boolean; range: boolean }): void {
    const id = order[index];
    if (id === undefined) return;
    const next = select(order, { ids: selected, anchor }, id, mods, multi);
    anchor = next.anchor;
    cursor = id;
    if (index >= limit) limit = index + chunk;
    emitted = next.ids;
    onselect([...next.ids], id);
    flushSync();
    reveal(index);
  }

  function at(e: Event): number {
    const element = (e.target as Element).closest<HTMLElement>("[data-row]");
    return element ? Number(element.dataset["row"]) : -1;
  }

  function onclick(e: MouseEvent): void {
    const index = at(e);
    const item = rows[index];
    const target = e.target as Element;
    if (!item || target.closest(".k-check")) return;
    if (tree && item.folder && target.closest(".k-caret")) ontoggle?.(item.node.id);
    else go(index, { toggle: e.ctrlKey || e.metaKey, range: e.shiftKey });
  }

  function activate(index: number): void {
    const item = rows[index];
    if (!item) return;
    if (onactivate) onactivate(item.node.id);
    else if (item.folder) ontoggle?.(item.node.id);
  }

  function ondblclick(e: MouseEvent): void {
    if (!(e.target as Element).closest(".k-check, .k-caret, button, a")) activate(at(e));
  }

  // A tick includes and never selects. The box shows what the app says, not what the click did.
  function onticked(e: Event, node: T): void {
    const box = e.currentTarget as HTMLInputElement;
    ontick?.([node.id]);
    flushSync();
    const state = ticked?.(node) ?? false;
    box.checked = state === true;
    box.indeterminate = state === "mixed";
    list?.focus();
  }

  function onkey(e: KeyboardEvent): void {
    if (e.target !== list) return;
    const here = cursor === null ? -1 : order.indexOf(cursor);
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      if (cursor === null || here < 0) return;
      if (e.key === "Enter") activate(here);
      else if (ticked) ontick?.(tickTargets(selected, cursor));
      return;
    }
    let next = stepIndex(rows.length, here, e.key, false);
    if (next !== null) {
      e.preventDefault();
      go(next, { toggle: false, range: e.shiftKey });
      return;
    }
    // At either end the key still belongs to the list, not to the scroller.
    if (["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) return e.preventDefault();
    if (tree && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      e.preventDefault();
      const move = sideways(rows, here, e.key);
      if (move && "go" in move) go(move.go, { toggle: false, range: false });
      else if (move) ontoggle?.(move.toggle);
      return;
    }
    if (isLetter(e)) {
      typed = addTyped(typed, e.key, Date.now());
      next = typeAhead(rows.map((item) => item.node.name), here, typed.text);
      if (next >= 0) {
        e.preventDefault();
        go(next, { toggle: false, range: false });
        return;
      }
    }
    onkeydown?.(e);
  }

  // Tabbing in puts the cursor on the selection, else on the first row.
  function onfocus(): void {
    if (cursor === null || !order.includes(cursor)) cursor = order.find((id) => chosen.has(id)) ?? order[0] ?? null;
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_tabindex -->
<div
  bind:this={list}
  class="k-list"
  role={tree ? "tree" : "listbox"}
  aria-label={label}
  aria-multiselectable={multi || undefined}
  aria-activedescendant={active}
  tabindex="0"
  {onclick}
  {ondblclick}
  onkeydown={onkey}
  {onfocus}
>
  {#each visible as item, index (item.node.id)}
    {const id = $derived(item.node.id)}
    {const state = $derived(ticked?.(item.node))}
    <div
      id={rowId(id)}
      class={["k-row", chosen.has(id) && "is-selected", cursor === id && "is-cursor", rowClass?.(item.node)]}
      role={tree ? "treeitem" : "option"}
      aria-selected={chosen.has(id)}
      aria-expanded={tree && item.folder ? item.expanded : undefined}
      aria-level={tree ? item.depth + 1 : undefined}
      aria-setsize={tree ? item.size : undefined}
      aria-posinset={tree ? item.pos : undefined}
      style="{tree ? `--depth:${item.depth};` : ''}{skip}"
      data-row={index}
    >
      {#if tree}<span class={["k-caret", !item.folder && "is-leaf"]} aria-hidden="true"></span>{/if}
      {#if state !== undefined}<input
          type="checkbox"
          class="k-check"
          tabindex="-1"
          aria-label="Include {item.node.name}"
          checked={state === true}
          indeterminate={state === "mixed"}
          onchange={(e) => onticked(e, item.node)}
        />{/if}
      {@render row(item.node, item)}
    </div>
  {/each}
</div>
