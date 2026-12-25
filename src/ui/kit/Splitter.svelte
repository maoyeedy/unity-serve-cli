<!-- sync-kit sha256:c1a1aebc8b0ef73de7041f460acbf6447e1cc841f1d152c0873f4dafd5704704 from unity-farm/design/kit/svelte/Splitter.svelte; edit there, then sync -->
<script lang="ts">
  import { untrack } from "svelte";
  import { clampSize, dragSize, keyMove, type Move, percent, refit, resize } from "./geometry.ts";

  interface Props {
    label: string;
    /** Width in px of the pane this splitter sizes. */
    value: number;
    /**
     * `by` is "fit" when only the limits moved the size. `asked` is the size the user wants, which
     * the row may have no room for: an app keeps that one, and only on "user".
     */
    onchange: (size: number, by: "user" | "fit", asked: number) => void;
    /** Which side that pane is on. */
    side: "left" | "right";
    min: number;
    max?: number;
    /** What the other side of the row keeps. */
    rest?: number;
    /** Arrow key step in px; three times that with Shift. */
    step?: number;
    /** localStorage key; the value is the plain number of pixels. */
    storageKey?: string;
    /** The size a double click goes back to. */
    initial?: number;
    /** Replaces the reset on double click and Enter, for a splitter that closes its pane. */
    ondouble?: () => void;
  }

  let { label, value, onchange, side, min, max = Infinity, rest = 0, step = 16, storageKey, initial, ondouble }: Props = $props();

  let bar: HTMLDivElement | undefined = $state();
  let available = $state(0);
  let drag: { x: number; size: number; asked: number | null } | null = $state(null);

  const rules = () => ({ min, max, rest, bar: bar?.offsetWidth ?? 0 });
  const clamp = (size: number): number => clampSize(size, available, rules());

  function store(size: number): void {
    if (storageKey) localStorage.setItem(storageKey, String(size));
  }

  /** A move by the user; returns the size asked for. */
  function change(move: Move, save = true): number | null {
    const next = resize(value, move, available, rules());
    if (!next) return null;
    onchange(next.size, "user", next.asked);
    if (save) store(next.asked);
    return next.asked;
  }

  // Measure the row, restore the saved size once, and keep the limits when the row changes.
  $effect(() => {
    const row = bar?.parentElement;
    if (!row) return;
    let first = true;
    const measure = (): void => {
      const style = getComputedStyle(row);
      available = row.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      // A hidden row measures 0 and must not shrink the pane to its minimum.
      if (available <= 0) return;
      const saved = first && storageKey ? Number(localStorage.getItem(storageKey) ?? Number.NaN) : Number.NaN;
      first = false;
      // The window shrinking does not overwrite what the user chose.
      const size = refit(value, saved, available, rules());
      if (size !== null) onchange(size, "fit", size);
    };
    // The observer reports after a frame may have been painted, at a size the row has no room for.
    untrack(measure);
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  });

  function reset(): void {
    if (ondouble) ondouble();
    else if (initial !== undefined) change({ to: initial });
  }

  function onpointerdown(e: PointerEvent): void {
    if (e.button !== 0 || !bar) return;
    e.preventDefault();
    bar.focus();
    bar.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, size: value, asked: null };
  }

  function onpointermove(e: PointerEvent): void {
    // A click that does not move the pointer asks for nothing.
    if (!drag || (drag.asked === null && e.clientX === drag.x)) return;
    drag.asked = change({ to: dragSize(drag.size, e.clientX - drag.x, side) }, false);
  }

  function onpointerend(): void {
    if (!drag) return;
    const { asked } = drag;
    drag = null;
    if (asked !== null) store(asked);
  }

  function onkeydown(e: KeyboardEvent): void {
    if (e.key === "Enter") {
      e.preventDefault();
      reset();
      return;
    }
    const move = keyMove(e, side, step, { min, max }, available);
    if (!move) return;
    e.preventDefault();
    change(move);
  }
</script>

<!-- A focusable separator is a widget in ARIA; the checker treats it as static. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  bind:this={bar}
  class={["k-splitter", drag && "is-dragging"]}
  role="separator"
  aria-orientation="vertical"
  aria-label={label}
  aria-valuemin={available > 0 ? percent(clamp(min), available) : undefined}
  aria-valuenow={percent(value, available)}
  aria-valuemax={available > 0 ? percent(clamp(Math.min(max, available)), available) : undefined}
  tabindex="0"
  style="touch-action: none"
  {onpointerdown}
  {onpointermove}
  onpointerup={onpointerend}
  onlostpointercapture={onpointerend}
  ondblclick={reset}
  {onkeydown}
></div>
